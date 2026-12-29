<script setup lang="ts">
import {
  ArrowLeft,
  Eye,
  LayoutGrid,
  Redo2,
  Save,
  Ticket,
  Undo2,
} from "@lucide/vue";
import type { EditorTopbarEmits, EditorTopbarProps } from "./type";

/** 组件外部传入属性 */
defineProps<EditorTopbarProps>();
/** 组件对外派发事件 */
const emit = defineEmits<EditorTopbarEmits>();
</script>

<template>
  <header>
    <svg class="brand" viewBox="0 0 36 36" aria-label="场绘">
      <rect width="36" height="36" rx="10" fill="#096860" />
      <path
        d="M7 10Q18 17 29 10M7 17Q18 24 29 17M10 25Q18 30 26 25"
        fill="none"
        stroke="#fff"
        stroke-width="2.8"
        stroke-linecap="round"
      />
    </svg>
    <strong class="wordmark">场绘</strong>
    <i />
    <button
      v-if="isSnapshot"
      title="返回场次"
      @click="emit('back')"
    >
      <ArrowLeft />
    </button>
    <input
      class="name"
      aria-label="座位图名称"
      :value="planName"
      :readonly="preview"
      @change="(e) => emit('rename', e)"
      maxlength="48"
    />
    <span class="total">{{ dirty ? "未保存" : "座位图编辑器" }}</span>
    <div class="space" />
    <button
      v-if="!preview"
      title="撤销"
      :disabled="!canUndo"
      @click="emit('history', false)"
    >
      <Undo2 />
    </button>
    <button
      v-if="!preview"
      title="重做"
      :disabled="!canRedo"
      @click="emit('history', true)"
    >
      <Redo2 />
    </button>
    <i v-if="!preview" />
    <button
      v-if="!isSnapshot"
      class="outline"
      title="座位图库"
      @click="emit('back')"
    >
      <LayoutGrid />座位图库
    </button>
    <button
      v-if="!preview && !isSnapshot"
      class="outline"
      @click="emit('openTickets')"
    >
      <Ticket />关联票务
    </button>
    <button
      v-if="!preview && !isSnapshot"
      class="outline"
      data-testid="btn-export-h5"
      @click="emit('openH5Export')"
    >
      导出给 H5
    </button>
    <button class="outline" @click="emit('togglePreview')">
      <Eye />{{ preview ? "退出预览" : "预览" }}
    </button>
    <button
      v-if="conflict && !preview"
      class="primary"
      title="仅另存当前布局，不复制场次、订单或库存"
      @click="emit('saveCopy')"
    >
      另存为新图
    </button>
    <button v-else-if="!preview" class="primary" @click="emit('save')">
      <Save />{{ isSnapshot ? "应用到本场" : "保存" }}
    </button>
  </header>
</template>
