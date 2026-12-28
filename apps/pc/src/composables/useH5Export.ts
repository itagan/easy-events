import { ref } from "vue";
import { readPlan, type Plan } from "@itagan/venue-engine";
import { isVenueError } from "@itagan/venue-engine/scene";
import {
  analyzePlanForH5,
  buildH5PreviewUrl,
  DEFAULT_H5_ORIGIN,
  type BundleStats,
  type PcH5Bundle,
} from "../tickets/h5-bundle";
import { inspectShow, type Finding } from "../tickets/preflight";
import { newShow, type Show } from "../tickets/sales";
import type { DataApi } from "../data/types";
import type { Binding } from "../tickets/stock";
import { H5_DEV_PORT } from "../../../../config/h5-preview";
import {
  readStoredH5Origin,
  saveStoredH5Origin,
} from "../data/preferences";

/** Vite 开发态注入的局域网 H5 默认预览地址（生产构建为空字符串） */
declare const __EP_DEV_H5_ORIGIN__: string;

/** 判断 URL 是否为仅本机可达的回环地址 */
function isLoopbackOrigin(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * 解析默认 H5 预览源地址：优先环境变量 → 当前非回环主机名 → 开发机局域网 IP → 兜底默认。
 */
function resolveDefaultH5Origin(): string {
  const fromEnv = (import.meta.env.VITE_H5_ORIGIN as string | undefined)?.trim();
  if (fromEnv) return fromEnv;
  if (typeof window !== "undefined" && !isLoopbackOrigin(window.location.origin)) {
    return `${window.location.protocol}//${window.location.hostname}:${H5_DEV_PORT}`;
  }
  if (typeof __EP_DEV_H5_ORIGIN__ === "string" && __EP_DEV_H5_ORIGIN__) {
    return __EP_DEV_H5_ORIGIN__;
  }
  return DEFAULT_H5_ORIGIN;
}

/**
 * H5 导出组合式逻辑的依赖参数。
 */
export interface UseH5ExportOptions {
  /** 数据访问接口实例 */
  api: DataApi;
  /** 导出当前编辑器 Plan 快照 */
  exportPlan: () => Plan;
  /** 顶部提示消息回调 */
  notify: (message: string) => void;
  /** 定位预检问题到画布对象或票务面板 */
  onLocateFinding: (finding: Finding) => void;
}

/**
 * 管理 PC 端导出场馆快照至 H5 观众选座端的全部状态与动作。
 *
 * @param options 编辑器能力与数据接口依赖
 * @returns 导出弹窗状态、预览数据及操作方法
 */
export function useH5Export(options: UseH5ExportOptions) {
  /** 控制导出弹窗显隐 */
  const h5Modal = ref(false);
  /** 可选关联场次规则列表 */
  const h5Shows = ref<Show[]>([]);
  /** 与 h5Shows 一一对应的场次绑定，用于读取售控预留座位 */
  let h5Bindings: Binding[] = [];
  /** 当前选中的场次索引 */
  const h5ShowIndex = ref(0);
  /** 智能解析的默认 H5 预览源地址（优先局域网可达地址，避免 127.0.0.1） */
  const defaultH5Origin = resolveDefaultH5Origin();
  const storedH5Origin = readStoredH5Origin(defaultH5Origin);
  /** 若本地缓存仍是仅本机可达的回环地址，而当前已有真实局域网地址，则自动升级 */
  const initialH5Origin =
    isLoopbackOrigin(storedH5Origin) && !isLoopbackOrigin(defaultH5Origin)
      ? defaultH5Origin
      : storedH5Origin;
  /** 当前 H5 预览源地址 */
  const h5Origin = ref(initialH5Origin);
  /** 预览链接跳转目标页面 */
  const h5Target = ref<"seats" | "detail">("seats");
  /** 导出的完整 JSON 字符串 */
  const h5Json = ref("");
  /** 生成的 H5 直达试选链接 */
  const h5Url = ref("");
  /** 预检发现的问题清单 */
  const findings = ref<Finding[]>([]);
  /** 非阻塞性的兼容提示信息 */
  const h5Warnings = ref<string[]>([]);
  /** 场馆规模与推荐模式统计 */
  const h5Stats = ref<BundleStats | null>(null);
  /** 导出体积摘要文案 */
  const h5SizeText = ref("");
  /** 最近一次复制或下载操作的反馈提示 */
  const h5Copied = ref("");

  /** 自增请求序号，用于丢弃过期异步构建结果 */
  let exportRequest = 0;

  /**
   * 关闭导出弹窗并将画布焦点定位到指定的预检问题。
   *
   * @param item 预检问题条目
   */
  function locateFinding(item: Finding): void {
    h5Modal.value = false;
    options.onLocateFinding(item);
  }

  /**
   * 根据当前场馆草稿和选定场次规则重新构建 H5 导出快照与试选链接。
   */
  async function rebuildH5Bundle(): Promise<void> {
    const request = ++exportRequest;
    h5Url.value = "";
    h5Json.value = "";
    h5SizeText.value = "";
    h5Copied.value = "";
    const draft = options.exportPlan();
    const selectedShow = h5Shows.value[h5ShowIndex.value];
    const selectedBinding = h5Bindings[h5ShowIndex.value];
    const stats = analyzePlanForH5(draft, selectedShow);
    h5Stats.value = stats;
    findings.value = inspectShow(draft, selectedShow, {
      minClearanceMeters: 0.6,
    });
    h5Warnings.value = stats.warnings.filter(
      (w) => !findings.value.some((i) => w.startsWith(i.message)),
    );
    let holds: Record<string, { reason?: string }> | undefined;
    if (selectedBinding) {
      try {
        const stock = await options.api
          .forShow(selectedBinding, "CONTROL")
          .getStock();
        if (request !== exportRequest) return;
        const entries = Object.entries(stock.holds ?? {});
        if (entries.length > 0) {
          holds = Object.fromEntries(
            entries.map(([seatId, hold]) => [
              seatId,
              hold.reason ? { reason: hold.reason } : {},
            ]),
          );
        }
      } catch {
        // 售控库存读取失败不阻断几何导出
      }
    }
    const bundle: PcH5Bundle = {
      schema: "ep-pc-h5-v1",
      plan: draft,
      show: selectedShow,
      ...(holds ? { holds } : {}),
    };
    if (findings.value.some((f) => f.blocking)) return;
    const origin = h5Origin.value.trim() || defaultH5Origin;
    const url = await buildH5PreviewUrl(bundle, origin, h5Target.value);
    if (request !== exportRequest) return;
    saveStoredH5Origin(origin === defaultH5Origin ? "" : origin);
    h5Json.value = JSON.stringify(bundle, null, 2);
    h5Url.value = url;
    const rawKb = (new TextEncoder().encode(h5Json.value).length / 1024).toFixed(1);
    const urlKb = (h5Url.value.length / 1024).toFixed(1);
    h5SizeText.value = `JSON ${rawKb} KB · 压缩链接 ${urlKb} KB`;
    if (h5Url.value.length > 32 * 1024) {
      h5Warnings.value = [
        ...h5Warnings.value,
        "压缩链接超过 32 KB，超大场馆建议下载 JSON 文件或通过后端 HTTP 同步",
      ];
    }
  }

  /**
   * 将当前生成的 H5 快照 JSON 触发为浏览器文件下载。
   */
  function downloadH5Json(): void {
    if (!h5Json.value) return;
    const blob = new Blob([h5Json.value], {
      type: "application/json;charset=utf-8",
    });
    const a = document.createElement("a");
    const slug = (options.exportPlan().name || "venue").replace(
      /[^\w\u4e00-\u9fa5-]+/g,
      "-",
    );
    a.href = URL.createObjectURL(blob);
    a.download = `${slug}-h5-bundle.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    h5Copied.value = `已下载 ${a.download}`;
  }

  /**
   * 校验当前场馆草稿、读取关联场次并打开 H5 导出弹窗。
   */
  async function openH5Export(): Promise<void> {
    h5Copied.value = "";
    let draft: Plan;
    try {
      draft = readPlan(options.exportPlan()).plan;
    } catch (error) {
      if (isVenueError(error)) {
        options.notify(`[${error.code}] ${error.message}`);
      } else {
        options.notify(error instanceof Error ? error.message : "座位图无法导出");
      }
      return;
    }
    try {
      const ws = await options.api.getWorkspace(draft);
      h5Bindings = ws.bindings;
      h5Shows.value = ws.bindings.length
        ? ws.bindings.map((b) => b.show)
        : [newShow(draft, 0)];
    } catch (error) {
      options.notify(error instanceof Error ? error.message : "读取场次失败，请重试");
      return;
    }
    h5ShowIndex.value = 0;
    await rebuildH5Bundle();
    h5Modal.value = true;
  }

  /**
   * 复制指定文本到系统剪贴板并更新提示状态。
   *
   * @param text 待复制文本
   * @param label 提示文案中的内容名称
   */
  async function copyH5Text(text: string, label: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      h5Copied.value = `${label}已复制到剪贴板`;
    } catch {
      h5Copied.value = "请手动全选文本框复制";
    }
  }

  return {
    h5Modal,
    h5Shows,
    h5ShowIndex,
    h5Origin,
    h5Target,
    h5Json,
    h5Url,
    findings,
    h5Warnings,
    h5Stats,
    h5SizeText,
    h5Copied,
    locateFinding,
    rebuildH5Bundle,
    downloadH5Json,
    openH5Export,
    copyH5Text,
  };
}
