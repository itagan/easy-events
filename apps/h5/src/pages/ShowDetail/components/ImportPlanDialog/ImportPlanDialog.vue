<script setup lang="ts">
import { ref } from "vue";
import {
  Button as VanButton,
  Field as VanField,
  Popup as VanPopup,
  showToast,
} from "vant";
import type { ImportPlanDialogEmits, ImportPlanDialogProps } from "./type";

/** 组件外部传入属性 */
defineProps<ImportPlanDialogProps>();

/** 组件对外派发事件 */
const emit = defineEmits<ImportPlanDialogEmits>();

/** 文本域中待校验的 Plan v1 JSON 字符串 */
const jsonText = ref("");

/**
 * 触发导入事件，由父页面完成校验与场次切换。
 */
function handleConfirm(): void {
  emit("import", jsonText.value);
}

/**
 * 读取用户选择的本地 `.json` 文件并立即触发导入流程。
 *
 * @param event 文件选择框 change 事件
 */
async function handleSelectFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (!file) return;
  try {
    jsonText.value = await file.text();
    emit("import", jsonText.value);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "文件读取失败");
  } finally {
    if (input) input.value = "";
  }
}

/**
 * 清空当前输入缓存，供父页面在导入成功后重置。
 */
function reset(): void {
  jsonText.value = "";
}

defineExpose({ reset });
</script>

<template>
  <van-popup
    :show="show"
    position="bottom"
    round
    closeable
    safe-area-inset-bottom
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="import-sheet">
      <div class="import-head">
        <span>导入 PC 场馆 Plan JSON</span>
      </div>
      <div class="import-body">
        <div class="import-toolbar">
          <span class="import-hint">支持粘贴 JSON 或直接上传 PC 导出的 .json 文件</span>
          <label class="import-file-btn">
            选择文件
            <input
              type="file"
              accept=".json,application/json"
              class="import-file-input"
              @change="handleSelectFile"
            />
          </label>
        </div>
        <van-field
          v-model="jsonText"
          type="textarea"
          :rows="6"
          class="import-textarea"
          placeholder="在此粘贴 PC 座位设计器导出的 Plan v1 JSON..."
          data-testid="import-json-input"
        />
        <van-button
          type="primary"
          round
          block
          data-testid="btn-confirm-import"
          @click="handleConfirm"
        >
          校验并载入 H5 选座
        </van-button>
      </div>
    </div>
  </van-popup>
</template>

<style scoped lang="less">
.import-sheet {
  padding-bottom: 16px;
}

.import-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 44px 10px 16px;
  border-bottom: 1px solid #f1f5f9;
  font-size: 15px;
  font-weight: 700;
}

.import-body {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.import-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.import-hint {
  font-size: 12px;
  color: #64748b;
}

.import-file-btn {
  flex-shrink: 0;
  font-size: 12px;
  color: #4f46e5;
  font-weight: 600;
  padding: 4px 10px;
  border: 1px solid #c7d2fe;
  background: #eef2ff;
  border-radius: 999px;
  cursor: pointer;
}

.import-file-input {
  display: none;
}

.import-textarea {
  width: 100%;
  border: 1px solid #d1d5db;
  border-radius: 10px;
  padding: 8px 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
</style>
