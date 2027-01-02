<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { ElButton, ElDialog, ElInputNumber, ElSwitch } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from "@lucide/vue";
import {
  DEFAULT_FLOOR_ENVELOPE,
  resolveFloorEnvelopeConfig,
} from "@ep/scenarios/envelope";
import {
  DEFAULT_DISABLED_SEAT_COLOR,
  resolveDisabledSeatColor,
} from "../../../../../config/seat-status";
import TemplatePicker from "../TemplatePicker/TemplatePicker.vue";
import type { EditorModalEmits, EditorModalProps } from "./type";

/** 异步加载颜色选择器组件 */
const EditorColor = defineAsyncComponent(
  () => import("../EditorColor/EditorColor.vue"),
);

/** 组件外部传入属性 */
const props = defineProps<EditorModalProps>();
/** 组件对外派发事件 */
const emit = defineEmits<EditorModalEmits>();

/** 根据当前弹窗模式计算标题文本 */
const title = computed(() => {
  if (props.mode === "gallery") return "座位图库";
  if (props.mode === "manage") return "管理价位区";
  if (props.mode === "settings") return "全局设置";
  return "编辑器快捷键";
});
/** 当前生效的禁用座位显示颜色 */
const effectiveDisabledColor = computed(() =>
  resolveDisabledSeatColor(props.disabledSeatColor),
);
/** 当前生效的楼层矢量外轮廓配置 */
const effectiveEnvelope = computed(() =>
  resolveFloorEnvelopeConfig(props.floorEnvelope),
);
</script>

<template>
  <ElDialog
    v-if="mode"
    :model-value="true"
    :title="title"
    width="460px"
    align-center
    append-to-body
    class="editor-dialog"
    modal-class="editor-dialog-overlay"
    @close="emit('close')"
  >
    <template v-if="mode === 'gallery'">
      <div v-for="p in library" :key="p.id" class="entry">
        <button @click="emit('openPlan', p)">{{ p.name }}</button>
        <span class="space" />
        <small>{{ p.areas.length }} 个区域</small>
        <button title="复制座位图" @click="emit('createPlan', p)">
          <Copy />
        </button>
      </div>
      <ElButton type="primary" class="wide" @click="emit('createPlan')">
        <Plus />新建空白座位图
      </ElButton>
      <TemplatePicker @choose="(t) => emit('chooseTemplate', t)" />
    </template>

    <template v-else-if="mode === 'manage'">
      <p>拖动或用箭头调整价位区在编辑器与购票页的顺序。</p>
      <div
        v-for="(b, i) in bands"
        :key="b.id"
        class="entry band-sort"
        draggable="true"
        @dragstart="emit('startBandSort', i)"
        @dragover.prevent
        @drop.prevent="emit('dropBandAt', i)"
        @dragend="emit('endBandSort')"
      >
        <button
          :title="'上移' + b.name"
          :disabled="i === 0"
          @click="emit('reorderBand', i, i - 1)"
        >
          <ArrowUp />
        </button>
        <button
          :title="'下移' + b.name"
          :disabled="i === bands.length - 1"
          @click="emit('reorderBand', i, i + 1)"
        >
          <ArrowDown />
        </button>
        <EditorColor
          label="价位区颜色"
          :color="b.color"
          @change="(c) => emit('setBandColor', b, c)"
        />
        <input
          class="field"
          :value="b.name"
          aria-label="价位区名称"
          maxlength="16"
          @change="(e) => emit('editBandName', b, e)"
        />
        <small>{{ bandCounts[b.id] || 0 }} 座</small>
        <button
          title="删除价位区"
          :disabled="!canDropBand(b.id)"
          @click="emit('dropBand', b.id)"
        >
          <Trash2 />
        </button>
      </div>
      <p v-if="message">{{ message }}</p>
      <div class="actions">
        <ElButton @click="emit('addBand')"><Plus />添加价位区</ElButton>
        <ElButton type="primary" @click="emit('close')">完成</ElButton>
      </div>
    </template>

    <template v-else-if="mode === 'settings'">
      <p>配置当前座位图在编辑器、试选、售控与 H5 端共享的全局显示选项。</p>
      <div class="entry disabled-color-row">
        <EditorColor
          label="禁用座位颜色"
          :color="effectiveDisabledColor"
          @change="(c) => emit('setDisabledSeatColor', c)"
        />
        <span>禁用座位颜色</span>
        <span class="space" />
        <small>{{ effectiveDisabledColor }}</small>
        <button
          v-if="effectiveDisabledColor !== DEFAULT_DISABLED_SEAT_COLOR"
          type="button"
          class="outline"
          @click="emit('setDisabledSeatColor', DEFAULT_DISABLED_SEAT_COLOR)"
        >
          恢复默认
        </button>
      </div>
      <div class="entry disabled-color-row">
        <span>楼层矢量外轮廓（大麦风）</span>
        <span class="space" />
        <ElSwitch
          :model-value="effectiveEnvelope.enabled"
          size="small"
          data-testid="switch-floor-envelope"
          @change="(v) => emit('setFloorEnvelope', { enabled: Boolean(v) })"
        />
      </div>
      <template v-if="effectiveEnvelope.enabled">
        <div class="entry disabled-color-row">
          <span>外扩留白 (m)</span>
          <span class="space" />
          <ElInputNumber
            :model-value="effectiveEnvelope.paddingM"
            size="small"
            :min="0.2"
            :max="4"
            :step="0.1"
            controls-position="right"
            @change="(v) => typeof v === 'number' && emit('setFloorEnvelope', { paddingM: v })"
          />
        </div>
        <div class="entry disabled-color-row">
          <span>圆角半径 (m)</span>
          <span class="space" />
          <ElInputNumber
            :model-value="effectiveEnvelope.cornerRadiusM"
            size="small"
            :min="0"
            :max="3"
            :step="0.05"
            controls-position="right"
            @change="(v) => typeof v === 'number' && emit('setFloorEnvelope', { cornerRadiusM: v })"
          />
        </div>
        <div class="entry disabled-color-row">
          <EditorColor
            label="外轮廓底色"
            :color="effectiveEnvelope.fill"
            @change="(c) => emit('setFloorEnvelope', { fill: c })"
          />
          <span>底色 / 描边色</span>
          <span class="space" />
          <EditorColor
            label="外轮廓描边色"
            :color="effectiveEnvelope.stroke"
            @change="(c) => emit('setFloorEnvelope', { stroke: c })"
          />
          <button
            type="button"
            class="outline"
            @click="emit('setFloorEnvelope', { ...DEFAULT_FLOOR_ENVELOPE, enabled: true })"
          >
            恢复默认
          </button>
        </div>
      </template>
      <div class="actions">
        <ElButton type="primary" @click="emit('close')">完成</ElButton>
      </div>
    </template>

    <template v-else>
      <p>V 选择　S 选座　B 刷区　R 绘排　H 平移</p>
      <p>M 测距，Shift 锁定方向，F 聚焦所选物体或座位。</p>
      <p>空格拖动或鼠标中键平移，滚轮以指针为中心缩放。</p>
      <p>
        Alt 临时关闭移动吸附。Shift 追加选择，旋转时吸附
        15°。方向键微调，Shift 加速。
      </p>
      <p>Ctrl / ⌘ + Z 撤销，Shift + Ctrl / ⌘ + Z 重做。</p>
      <p>Ctrl / ⌘ + A 全选本区域物体，选座工具下全选本区域座位。</p>
      <p>Ctrl / ⌘ + D 复制，Delete 删除，Ctrl / ⌘ + S 保存。</p>
      <p>Esc 取消当前操作。</p>
    </template>
  </ElDialog>
</template>
