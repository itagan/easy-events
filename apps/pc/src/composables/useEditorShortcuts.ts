import { resolveEditorShortcut, nudgeDelta } from "@itagan/venue-engine/interaction";
import { onMounted, onUnmounted, type ComputedRef, type Ref } from "vue";
import type { Block } from "@itagan/venue-engine";

/**
 * 编辑器全局快捷键监听所需的状态与回调依赖。
 */
export interface UseEditorShortcutsOptions {
  /** 是否处于任意阻塞弹窗或保存/打开流程中 */
  isBlocked: () => boolean;
  /** 是否处于只读预览模式 */
  preview: Ref<boolean>;
  /** 当前激活工具名称 */
  tool: Ref<string>;
  /** 是否按住空格临时平移 */
  space: Ref<boolean>;
  /** 是否有未保存修改 */
  dirty: ComputedRef<boolean> | Ref<boolean>;
  /** 当前选中对象列表 */
  selected: Ref<unknown[]> | ComputedRef<unknown[]>;
  /** 当前编辑区域（楼层） */
  area: ComputedRef<{ blocks: Block[] }> | Ref<{ blocks: Block[] }>;
  /** 获取当前区域全部座位图形列表 */
  getAllSeatIds: () => string[];
  /** 判断画布交互是否忙（如拖拽进行中） */
  busy: () => boolean;
  /** 路径绘制工具键盘处理钩子 */
  onPathKey: (event: KeyboardEvent) => boolean;
  /** 多边形绘制工具键盘处理钩子 */
  onPolygonKey: (event: KeyboardEvent) => boolean;
  /** 实时输入编辑的 Escape 回滚钩子 */
  onRevertLive: (target: HTMLInputElement) => boolean;
  /** 存在活跃导览/引导模式时按 Escape 退出 */
  onEscapeGuide: () => boolean;
  /** 常规 Escape 关闭浮层并重置工具 */
  onEscapeAll: () => void;
  /** 设置 Alt 临时关闭吸附状态 */
  setAlt: (active: boolean) => void;
  /** 取消当前拖拽/手势 */
  cancel: () => void;
  /** 保存当前文档 */
  save: () => void;
  /** 执行全选 */
  select: (ids: string[]) => void;
  /** SDK 0.51.0 块级全选（自动跳过已锁定块） */
  selectAll?: () => void;
  /** 复制当前选中对象 */
  duplicate: () => void;
  /** 撤销或重做 */
  history: (redo: boolean) => void;
  /** 删除当前选中对象 */
  remove: () => void;
  /** 微调当前选中对象位置 */
  nudge: (dx: number, dy: number) => void;
  /** 切换激活工具 */
  choose: (tool?: string) => void;
  /** 聚焦当前选区 */
  focusSelection: () => void;
}

/**
 * 统一注册与注销 PC 编辑器全局键盘快捷键、失焦恢复及离开确认监听。
 *
 * @param options 快捷键所需的状态引用与操作回调
 */
export function useEditorShortcuts(options: UseEditorShortcutsOptions): void {
  /**
   * 处理全局 keydown 事件并分发编辑器快捷键。
   *
   * @param e 浏览器键盘事件
   */
  function handleKeyDown(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing) return;
    const command = resolveEditorShortcut(e);
    if (options.isBlocked()) {
      if (command === "save") {
        e.preventDefault();
      }
      return;
    }
    if (e.target instanceof Element && e.target.closest("textarea, [contenteditable]:not([contenteditable=false])")) return;
    if (options.onPathKey(e)) return;
    if (e.key === "Alt") options.setAlt(true);
    if (!(e.target instanceof HTMLInputElement) && options.onPolygonKey(e)) return;
    if (e.key === "Escape" && options.onEscapeGuide()) return;
    if (e.key === "Escape") {
      if (e.target instanceof HTMLInputElement && options.onRevertLive(e.target)) {
        return;
      }
      options.onEscapeAll();
      return;
    }
    if (options.busy()) {
      if (command === "undo" || command === "redo") {
        e.preventDefault();
        options.cancel();
      } else if (command === "save") e.preventDefault();
      return;
    }
    const cmd = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    ) {
      if (e.key === "Enter" || command === "save") e.target.blur();
      else return;
    }
    if (command === "save") {
      e.preventDefault();
      options.save();
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      options.space.value = true;
      return;
    }
    if (options.preview.value) return;
    if (command === "selectAll" && (options.tool.value === "select" || options.tool.value === "seat")) {
      e.preventDefault();
      if (options.tool.value === "seat") {
        options.select(options.getAllSeatIds());
      } else if (options.selectAll) {
        options.selectAll();
      } else {
        options.select(
          options.area.value.blocks.filter((b) => !b.locked).map((b) => b.id),
        );
      }
      return;
    }
    if (command === "undo" || command === "redo" || command === "duplicate") {
      e.preventDefault();
      if (command === "duplicate") options.duplicate();
      else options.history(command === "redo");
      return;
    }
    if (cmd) return;
    if (command === "delete") {
      e.preventDefault();
      options.remove();
    }
    /** 演出画布使用绘图单位，普通步长 1，Shift 加速到 10。 */
    const delta = !e.altKey && nudgeDelta(e.key, e.shiftKey, 1, 10);
    if (delta && options.selected.value.length) {
      e.preventDefault();
      options.nudge(delta.x, delta.y);
    }
    if (k === "m") options.choose("measure");
    if (k === "f") options.focusSelection();
    if (k === "b") options.choose("brush");
    if (k === "v") options.choose();
    if (k === "h") options.choose("pan");
    if (k === "r") options.choose("rows");
    if (k === "s") options.choose("seat");
  }

  /**
   * 处理全局 keyup 事件，释放 Alt / Space 临时状态。
   *
   * @param e 浏览器键盘事件
   */
  function handleKeyUp(e: KeyboardEvent): void {
    if (e.key === "Alt") options.setAlt(false);
    if (e.code === "Space") options.space.value = false;
  }

  /**
   * 窗口失焦时重置空格平移并取消未完成的拖拽操作。
   */
  function handleBlur(): void {
    options.space.value = false;
    options.cancel();
  }

  /**
   * 存在未保存修改时拦截页面关闭或刷新。
   *
   * @param e 页面卸载事件
   */
  function handleBeforeUnload(e: BeforeUnloadEvent): void {
    if (options.dirty.value) {
      e.preventDefault();
      e.returnValue = "";
    }
  }

  onMounted(() => {
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("beforeunload", handleBeforeUnload);
  });

  onUnmounted(() => {
    window.removeEventListener("keydown", handleKeyDown);
    window.removeEventListener("keyup", handleKeyUp);
    window.removeEventListener("blur", handleBlur);
    window.removeEventListener("beforeunload", handleBeforeUnload);
  });
}
