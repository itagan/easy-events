<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

/**
 * 画布右键上下文菜单的单条菜单项描述。
 */
export interface ContextMenuItem {
  /** 菜单项唯一标识 */
  id: string;
  /** 显示文案 */
  label?: string;
  /** 右侧快捷键提示文本 */
  shortcut?: string;
  /** 是否以危险操作样式高亮 */
  danger?: boolean;
  /** 是否禁用点击 */
  disabled?: boolean;
  /** 是否为分隔线 */
  separator?: boolean;
}

/** 组件外部传入属性 */
const props = defineProps<{
  /** 菜单是否可见 */
  visible: boolean;
  /** 触发点的容器相对 X 坐标 */
  x: number;
  /** 触发点的容器相对 Y 坐标 */
  y: number;
  /** 画布容器宽度（用于边界钳位） */
  containerWidth: number;
  /** 画布容器高度（用于边界钳位） */
  containerHeight: number;
  /** 菜单项列表 */
  items: ContextMenuItem[];
}>();

/** 组件对外派发事件 */
const emit = defineEmits<{
  select: [id: string];
  close: [];
}>();

/** 菜单 DOM 引用，用于测量尺寸及外部点击判定 */
const menuEl = ref<HTMLElement | null>(null);
/** 菜单实测宽高（像素），用于防止弹出位置超出容器边界 */
const menuSize = ref({ w: 188, h: 160 });

watch(
  () => [props.visible, props.items.length] as const,
  async ([open]) => {
    if (!open) return;
    await nextTick();
    if (!menuEl.value) return;
    const rect = menuEl.value.getBoundingClientRect();
    menuSize.value = { w: rect.width || 188, h: rect.height || 160 };
  },
);

/** 经过容器边界钳位后的菜单绝对定位样式 */
const posStyle = computed(() => {
  const pad = 8;
  const maxX = Math.max(pad, props.containerWidth - menuSize.value.w - pad);
  const maxY = Math.max(pad, props.containerHeight - menuSize.value.h - pad);
  const left = Math.min(Math.max(pad, props.x), maxX);
  const top = Math.min(Math.max(pad, props.y), maxY);
  return { left: `${left}px`, top: `${top}px` };
});

/**
 * 监听全局指针按下事件，点击菜单外部时自动收起。
 *
 * @param e 指针事件对象
 */
function handlePointerDown(e: PointerEvent) {
  if (!props.visible) return;
  if (menuEl.value && menuEl.value.contains(e.target as Node)) return;
  emit("close");
}

/**
 * 画布发生滚轮缩放/平移时自动收起菜单。
 */
function handleWheel() {
  if (props.visible) emit("close");
}

/**
 * 窗口失焦时自动收起菜单，避免悬浮残留。
 */
function handleBlur() {
  if (props.visible) emit("close");
}

/**
 * 处理菜单项点击：派发 `select` 并关闭菜单。
 *
 * @param item 被点击的菜单项
 */
function handleItemClick(item: ContextMenuItem) {
  if (item.disabled || item.separator) return;
  emit("select", item.id);
  emit("close");
}

onMounted(() => {
  window.addEventListener("pointerdown", handlePointerDown, true);
  window.addEventListener("wheel", handleWheel, { passive: true, capture: true });
  window.addEventListener("blur", handleBlur);
});

onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", handlePointerDown, true);
  window.removeEventListener("wheel", handleWheel, true);
  window.removeEventListener("blur", handleBlur);
});
</script>

<template>
  <div
    v-if="visible && items.length"
    ref="menuEl"
    class="canvas-context-menu"
    role="menu"
    data-testid="canvas-context-menu"
    :style="posStyle"
    @contextmenu.prevent
  >
    <template v-for="item in items" :key="item.id">
      <div v-if="item.separator" class="ctx-sep" role="separator" />
      <button
        v-else
        type="button"
        role="menuitem"
        class="ctx-item"
        :class="{ danger: item.danger }"
        :disabled="item.disabled"
        @click="handleItemClick(item)"
      >
        <span class="ctx-label">{{ item.label }}</span>
        <span v-if="item.shortcut" class="ctx-shortcut">{{ item.shortcut }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped lang="less">
.canvas-context-menu {
  position: absolute;
  z-index: 20;
  min-width: 176px;
  padding: 5px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.98);
  border: 1px solid #d9e2e2;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  display: flex;
  flex-direction: column;
  gap: 2px;
  user-select: none;
}

.ctx-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 7px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f3332;
  font-size: 13px;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
}

.ctx-item:hover:not(:disabled) {
  background: #eaf4f2;
  color: #065349;
}

.ctx-item.danger {
  color: #b42318;
}

.ctx-item.danger:hover:not(:disabled) {
  background: #fef3f2;
  color: #b42318;
}

.ctx-item:disabled {
  color: #98a8a7;
  cursor: not-allowed;
}

.ctx-shortcut {
  font-size: 11px;
  color: #7c908f;
  white-space: nowrap;
}

.ctx-sep {
  height: 1px;
  margin: 4px 6px;
  background: #e6eded;
}
</style>
