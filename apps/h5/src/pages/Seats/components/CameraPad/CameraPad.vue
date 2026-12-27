<script setup lang="ts">
import type { CameraPadEmits, CameraPadProps } from "./type";

/** 组件外部传入属性 */
defineProps<CameraPadProps>();
/** 组件对外派发事件 */
const emit = defineEmits<CameraPadEmits>();
</script>

<template>
  <div class="camera-pad">
    <button
      type="button"
      class="cam-btn"
      :disabled="!ready"
      aria-label="放大"
      @click="emit('zoom', 1.3)"
    >
      ＋
    </button>
    <button
      type="button"
      class="cam-btn"
      :disabled="!ready"
      aria-label="缩小"
      @click="emit('zoom', 0.75)"
    >
      －
    </button>
    <button
      type="button"
      class="cam-btn is-txt"
      :disabled="!ready"
      @click="emit('fit')"
    >
      全图
    </button>
    <div
      v-if="ready"
      class="zoom-badge tnum"
      data-testid="map-zoom-badge"
    >
      {{ zoomPct }}%
    </div>
  </div>
</template>

<style scoped lang="less">
.camera-pad {
  position: absolute;
  right: 10px;
  bottom: 12px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cam-btn {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  border: 1px solid #e5e7eb;
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(6px);
  font-size: 17px;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
  cursor: pointer;
}

.cam-btn.is-txt {
  font-size: 11px;
}

.zoom-badge {
  font-size: 10px;
  font-weight: 600;
  color: #475569;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  padding: 1px 6px;
  text-align: center;
}
</style>
