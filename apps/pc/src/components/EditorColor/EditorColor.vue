<script setup lang="ts">
import { ElColorPicker } from "element-plus";
import "element-plus/es/components/tooltip/style/css";
import "element-plus/es/components/color-picker/style/css";

defineProps<{ color: string; label: string }>();
const emit = defineEmits<{ change: [color: string] }>();
const swatches = [
  "#e98549",
  "#248d86",
  "#778bd1",
  "#b45c93",
  "#bc8a32",
  "#5073cc",
  "#688e49",
  "#cb5363",
  "#875cbe",
  "#193c40",
  "#879b99",
  "#ffffff",
];
/**
 * 确认并将用户选定的颜色值向外派发。
 *
 * @param value 选择器返回的颜色值
 */
function commit(value: string | null) {
  if (value) emit("change", value.toLowerCase());
}
</script>
<template>
  <ElColorPicker
    :aria-label="label"
    :model-value="color"
    color-format="hex"
    popper-class="editor-color-panel"
    :clearable="false"
    :predefine="swatches"
    size="small"
    @change="commit"
  />
</template>
