<script setup lang="ts">
import { Keyboard, Orbit, Scan, ScanLine, Settings } from "@lucide/vue";
import type { EditorToolbarEmits, EditorToolbarProps } from "./type";

/** 组件外部传入属性 */
defineProps<EditorToolbarProps>();
/** 组件对外派发事件 */
const emit = defineEmits<EditorToolbarEmits>();
</script>

<template>
  <div key="tools" class="tools">
    <template v-for="(item, i) in items" :key="item.tool">
      <hr v-if="i === 4" />
      <button
        :title="item.tip"
        :aria-label="item.tip"
        :class="{ primary: item.tool === (spacePressed ? 'pan' : activeTool) }"
        @click="emit('choose', item.tool)"
      >
        <component :is="item.icon" />{{ item.label }}
      </button>
      <button
        v-if="i === 4"
        title="创建环形看台"
        aria-label="体育场看台"
        @click="emit('openRing')"
      >
        <Orbit />体育场
      </button>
    </template>
    <button
      aria-label="绘制分区边界"
      title="分区边界（框选 / 改价 / 智能填充座位）"
      :class="{ primary: activeTool === 'boundary' && !guideMode }"
      @click="emit('choose', 'boundary')"
    >
      <Scan />边界
    </button>
    <button
      aria-label="绘制引导参考区"
      title="引导区（黄金观影区 / 视觉参考 / 遮挡提示，不生成座位）"
      data-testid="btn-tool-guide"
      :class="{ primary: activeTool === 'boundary' && guideMode }"
      @click="emit('chooseGuide')"
    >
      <ScanLine />引导区
    </button>
    <div class="space" />
    <button
      title="全局设置"
      aria-label="全局设置"
      data-testid="btn-global-settings"
      @click="emit('openSettings')"
    >
      <Settings />
    </button>
    <button title="快捷键" @click="emit('openHelp')"><Keyboard /></button>
  </div>
</template>
