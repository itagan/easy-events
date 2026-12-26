<script setup lang="ts">
import { Popup as VanPopup } from "vant";
import type { NotesDialogEmits, NotesDialogProps } from "./type";

/** 组件外部传入属性 */
defineProps<NotesDialogProps>();

/** 组件对外派发事件 */
const emit = defineEmits<NotesDialogEmits>();
</script>

<template>
  <van-popup
    :show="show"
    position="bottom"
    round
    closeable
    safe-area-inset-bottom
    :style="{ maxHeight: '72%' }"
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="notes-sheet">
      <div class="notes-head">
        <span>购票须知与服务协议</span>
      </div>
      <div class="notes-body">
        <div class="note-item">
          <strong>1. 退换政策</strong>
          <p>本演出为本地模拟演示。商业票务通常支持开演前 48 小时按阶梯手续费退票，开演前 24 小时内不支持退换。</p>
        </div>
        <div class="note-item">
          <strong>2. 儿童及优待票政策</strong>
          <p>1.2 米以上儿童凭票入场，1.2 米以下儿童谢绝入场（亲子/儿童专场除外）。学生优待票需核验本人有效学生证。</p>
        </div>
        <div class="note-item">
          <strong>3. 实名制与限购</strong>
          <p>每笔订单限购 {{ limit }} 张，一证一票。轮椅无障碍席位需与陪同席位 1:1 配对购买。</p>
        </div>
        <div class="note-item">
          <strong>4. 入场凭证</strong>
          <p>开演前凭观演人身份证原件及模拟电子票二维码核验入场。</p>
        </div>
      </div>
    </div>
  </van-popup>
</template>

<style scoped lang="less">
.notes-sheet {
  padding-bottom: 16px;
}

.notes-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 44px 10px 16px;
  border-bottom: 1px solid #f1f5f9;
  font-size: 15px;
  font-weight: 700;
}

.notes-body {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.note-item strong {
  font-size: 13px;
  color: #111827;
}

.note-item p {
  margin: 4px 0 0;
  font-size: 12px;
  color: #4b5563;
  line-height: 1.5;
}
</style>
