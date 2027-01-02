import { computed, ref, type Ref } from "vue";
import { seats } from "@itagan/venue-engine/layout";
import { local } from "@itagan/venue-engine/geometry";
import type { ContextMenuItem } from "../components/CanvasContextMenu/CanvasContextMenu.vue";
import { BLOCK_KIND_NAMES } from "../components/EditorToolbarLayout/constant";
import type { Editor } from "../editor";

/**
 * 画布右键上下文菜单组合式逻辑的依赖参数。
 */
export interface UseCanvasContextMenuOptions {
  /** PC 编辑器实例 */
  ed: Editor;
  /** 画布容器 DOM 引用 */
  host: Ref<HTMLElement | undefined>;
  /** 相机视图偏移与缩放状态 */
  camera: Ref<{ x: number; y: number; scale: number }>;
  /** 命中单个座位的回调（由渲染场景提供） */
  pickSeat: (e: {
    pointerId: number;
    clientX: number;
    clientY: number;
    button: number;
    shiftKey: boolean;
    altKey: boolean;
  }) => string | undefined;
  /** 聚焦当前选区 */
  focusSelection: () => void;
  /** 全画布适应窗口 */
  fit: () => void;
  /** 判断当前是否允许打开右键菜单（非预览、非弹层、非拖拽态） */
  canOpen: () => boolean;
}

/**
 * 管理 PC 设计器画布的右键菜单定位、命中选中、删除选区（含自动清理空排块）与动作分发。
 *
 * @param options 编辑器与渲染场景回调依赖
 * @returns 右键菜单状态及操作方法
 */
export function useCanvasContextMenu(options: UseCanvasContextMenuOptions) {
  const { ed, host, camera, pickSeat, focusSelection, fit, canOpen } = options;
  const { area, ids, tool, picks, past, future, edit, notify, history } = ed;

  /** 是否为 macOS 平台（用于快捷键文案展示） */
  const isMac =
    typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
  /** 当前平台主修饰键文案 */
  const modKey = isMac ? "⌘" : "Ctrl+";

  /** 画布右键上下文菜单位置与显隐状态 */
  const ctxMenu = ref({
    visible: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });

  /**
   * 关闭画布右键上下文菜单。
   */
  function closeCanvasMenu(): void {
    if (ctxMenu.value.visible) ctxMenu.value.visible = false;
  }

  /**
   * 命中测试指定世界坐标下最上层的画布对象块 ID。
   *
   * @param wx 世界坐标 X
   * @param wy 世界坐标 Y
   * @returns 命中的块 ID；未命中则返回 `undefined`
   */
  function hitBlockAt(wx: number, wy: number): string | undefined {
    const list = ed.shapes.value;
    for (let i = list.length - 1; i >= 0; i--) {
      const { b, w, h, cy, list: seatList } = list[i];
      const lp = local(b, { x: wx, y: wy });
      const halfW = (w || 0) / 2;
      const halfH = (h || 0) / 2;
      if (
        Math.abs(lp.x) <= halfW + 8 &&
        Math.abs(lp.y - (cy || 0)) <= halfH + 8
      ) {
        return b.id;
      }
      if (seatList.some((s) => Math.hypot(s.x - wx, s.y - wy) <= 13)) {
        return b.id;
      }
    }
    return undefined;
  }

  /**
   * 在画布右键事件发生位置打开上下文菜单，必要时自动选中命中对象。
   *
   * @param e 鼠标右键事件
   */
  function openCanvasMenu(e: MouseEvent): void {
    if (!canOpen()) return;
    const el = host.value;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const wx = (sx - camera.value.x) / camera.value.scale;
    const wy = (sy - camera.value.y) / camera.value.scale;

    if (tool.value === "seat") {
      const seatId = pickSeat({
        pointerId: 0,
        clientX: e.clientX,
        clientY: e.clientY,
        button: e.button,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
      });
      if (seatId && !ids.value.includes(seatId)) {
        ed.select([seatId]);
      } else if (!seatId) {
        ed.select([]);
      }
    } else {
      const blockId = hitBlockAt(wx, wy);
      if (blockId) {
        if (!ids.value.includes(blockId)) {
          ed.select([blockId]);
        }
      } else {
        ed.select([]);
      }
    }

    ctxMenu.value = {
      visible: true,
      x: sx,
      y: sy,
      width: rect.width,
      height: rect.height,
    };
  }

  /** 当前上下文菜单展示的条目列表 */
  const ctxMenuItems = computed<ContextMenuItem[]>(() => {
    const hasSelection = ids.value.length > 0;
    if (hasSelection) {
      return [
        { id: "duplicate", label: "复制", shortcut: `${modKey}D` },
        { id: "focus", label: "聚焦到选区", shortcut: "F" },
        { id: "sep-1", separator: true },
        { id: "delete", label: "删除", shortcut: "Delete", danger: true },
      ];
    }
    return [
      { id: "fit", label: "适应屏幕" },
      {
        id: "selectAll",
        label: tool.value === "seat" ? "全选座位" : "全选当前楼层",
        shortcut: `${modKey}A`,
      },
      { id: "sep-1", separator: true },
      {
        id: "undo",
        label: "撤销",
        shortcut: `${modKey}Z`,
        disabled: past.value.length === 0,
      },
      {
        id: "redo",
        label: "重做",
        shortcut: isMac ? "⇧⌘Z" : "Ctrl+Shift+Z",
        disabled: future.value.length === 0,
      },
    ];
  });

  /**
   * 移除当前选中的物体或座位；选座模式下若某排块被删至 0 座，则在同一撤销记录中自动移除空排块。
   */
  function removeSelection(): void {
    if (!ids.value.length) return;
    if (tool.value !== "seat") {
      ed.remove();
      return;
    }
    const removedNames: string[] = [];
    edit(() => {
      const affectedBlockIds = new Set(picks.value.map((p) => p.b.id));
      ed.patchSeats({ removed: true });
      if (affectedBlockIds.size) {
        const emptyIds = new Set<string>();
        for (const b of area.value.blocks) {
          if (b.kind !== "rows" || !affectedBlockIds.has(b.id)) continue;
          if (seats(b).length === 0) {
            emptyIds.add(b.id);
            removedNames.push(b.name || BLOCK_KIND_NAMES[b.kind] || "座位排");
          }
        }
        if (emptyIds.size) {
          area.value.blocks = area.value.blocks.filter(
            (b) => !emptyIds.has(b.id),
          );
        }
      }
      ed.select([]);
    });
    if (removedNames.length) {
      const label =
        removedNames.length === 1
          ? `「${removedNames[0]}」`
          : `${removedNames.length} 个排块`;
      notify(`${label}已无座位，已自动移除（可撤销）`);
    }
  }

  /**
   * 执行画布右键菜单选中的操作命令。
   *
   * @param id 菜单动作 ID
   */
  function runCanvasMenuAction(id: string): void {
    if (id === "duplicate") ed.duplicate();
    else if (id === "focus") focusSelection();
    else if (id === "delete") removeSelection();
    else if (id === "fit") fit();
    else if (id === "selectAll") {
      ed.select(
        tool.value === "seat"
          ? ed.shapes.value.flatMap(({ list }) => list.map((s) => s.id))
          : area.value.blocks.map((b) => b.id),
      );
    } else if (id === "undo") history(false);
    else if (id === "redo") history(true);
  }

  return {
    ctxMenu,
    ctxMenuItems,
    closeCanvasMenu,
    openCanvasMenu,
    removeSelection,
    runCanvasMenuAction,
  };
}
