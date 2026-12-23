<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

export interface ContextMenuItem {
  id: string;
  label?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
}

const props = defineProps<{
  visible: boolean;
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  items: ContextMenuItem[];
}>();

const emit = defineEmits<{
  select: [id: string];
  close: [];
}>();

const menuEl = ref<HTMLElement | null>(null);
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

const posStyle = computed(() => {
  const pad = 8;
  const maxX = Math.max(pad, props.containerWidth - menuSize.value.w - pad);
  const maxY = Math.max(pad, props.containerHeight - menuSize.value.h - pad);
  const left = Math.min(Math.max(pad, props.x), maxX);
  const top = Math.min(Math.max(pad, props.y), maxY);
  return { left: `${left}px`, top: `${top}px` };
});

function handlePointerDown(e: PointerEvent) {
  if (!props.visible) return;
  if (menuEl.value && menuEl.value.contains(e.target as Node)) return;
  emit("close");
}

function handleWheel() {
  if (props.visible) emit("close");
}

function handleBlur() {
  if (props.visible) emit("close");
}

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
