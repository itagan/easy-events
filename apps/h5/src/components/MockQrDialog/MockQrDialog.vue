<script setup lang="ts">
import { computed } from "vue";
import { Button as VanButton, Popup as VanPopup } from "vant";
import { buildMockQrCells } from "../../utils/qr";
import type { MockQrDialogEmits, MockQrDialogProps } from "./type";

/** 组件外部传入属性 */
const props = withDefaults(defineProps<MockQrDialogProps>(), {
  note: "仅供演示，非真实入场凭证",
});

/** 组件对外派发事件 */
const emit = defineEmits<MockQrDialogEmits>();

/** 当前核销短码对应的 9×9 二维码矩形像素格 */
const qrCells = computed(() => buildMockQrCells(props.code));

/**
 * 关闭二维码弹窗。
 */
function handleClose() {
  emit("update:show", false);
}
</script>

<template>
  <van-popup
    :show="show"
    round
    position="center"
    class="mock-qr-popup"
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="mock-qr-card">
      <div class="mock-qr-title">{{ title }}</div>
      <div class="mock-qr-subtitle">{{ subtitle }}</div>
      <svg
        width="144"
        height="144"
        viewBox="0 0 90 90"
        class="mock-qr-svg"
        role="img"
        aria-label="模拟电子票二维码"
      >
        <rect
          v-for="cell in qrCells"
          :key="`${cell.x}-${cell.y}`"
          :x="cell.x"
          :y="cell.y"
          width="9"
          height="9"
          rx="1.5"
          fill="#111827"
        />
      </svg>
      <div class="mock-qr-code tnum">{{ code }}</div>
      <div class="mock-qr-note">{{ note }}</div>
      <van-button block round size="small" type="primary" @click="handleClose">
        关闭
      </van-button>
    </div>
  </van-popup>
</template>

<style scoped lang="less">
.mock-qr-popup {
  width: 300px;
  padding: 18px 16px;
}

.mock-qr-card {
  text-align: center;
}

.mock-qr-title {
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}

.mock-qr-subtitle {
  margin-top: 4px;
  font-size: 12px;
  color: #6b7280;
}

.mock-qr-svg {
  display: block;
  margin: 14px auto;
  padding: 8px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
}

.mock-qr-code {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #4f46e5;
}

.mock-qr-note {
  margin: 6px 0 12px;
  font-size: 11px;
  color: #9ca3af;
}
</style>
