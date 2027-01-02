<script setup lang="ts">
import { ElInputNumber } from "element-plus";
import "element-plus/es/components/input-number/style/css";
import { MoveHorizontal, Paintbrush, Scan, X } from "@lucide/vue";
import type { BrushRangeOption, DrawToolPanelProps } from "./type";

/** 绘图与辅助工具检查器属性 */
defineProps<DrawToolPanelProps>();

/** 绘图与辅助工具检查器事件 */
const emit = defineEmits<{
  /** 取消多点曲线编辑 */
  "cancel-path": [];
  /** 完成多点曲线提交 */
  "finish-path": [];
  /** 更新多点曲线目标座距 */
  "update:pathGap": [gap: number];
  /** 退出测距工具 */
  "exit-measure": [];
  /** 一键按银幕生成黄金观影区多边形 */
  "generate-sweet-spot": [];
  /** 切换连续刷区范围 */
  "update:brush": [range: BrushRangeOption["value"]];
}>();
</script>
<template>
  <section v-if="part === 'path' && pathDraft">
    <h3>
      多点曲线<span class="space" />{{ pathDraft.points.length }} 点 ·
      {{ pathDotCount ?? 0 }} 座
    </h3>
    <p>单击加点，拖动白点调形，右键删除点。回车完成，Esc 取消。</p>
    <p v-if="pathDraft.block">编辑时保留座数和编号，沿新曲线均分座距。</p>
    <label v-else
      >目标座距<ElInputNumber
        :model-value="pathDraft.gap"
        :min="16"
        :max="200"
        :precision="0"
        :value-on-clear="pathDraft.gap"
        controls-position="right"
        aria-label="目标座距"
        @update:model-value="
          (v) => typeof v === 'number' && emit('update:pathGap', v)
        "
    /></label>
    <p v-if="pathError">{{ pathError }}</p>
    <div class="actions">
      <button class="outline" @click="emit('cancel-path')">取消绘制</button
      ><button
        class="primary"
        :disabled="!!pathError"
        @click="emit('finish-path')"
      >
        完成曲线
      </button>
    </div>
  </section>
  <section v-else-if="part === 'measure'" class="measure-panel">
    <h3>
      <MoveHorizontal />两点测距<span class="space" /><button
        title="退出测距"
        @click="emit('exit-measure')"
      >
        <X />
      </button>
    </h3>
    <strong>{{
      measurement ? measurement.meters.toFixed(3) + " m" : "请选择起点"
    }}</strong>
    <p v-if="measurement">
      横向
      {{
        (
          Math.abs(measurement.to.x - measurement.from.x) * metersPerUnit
        ).toFixed(3)
      }}
      m　纵向
      {{
        (
          Math.abs(measurement.to.y - measurement.from.y) * metersPerUnit
        ).toFixed(3)
      }}
      m
    </p>
    <p>
      {{
        measurement?.done
          ? "点击画布开始下一次测量。"
          : "点击两点或拖动鼠标，按住 Shift 可水平或垂直测量。"
      }}
    </p>
    <p>按图纸比例换算，仅供布局参考，不计入保存和撤销。</p>
  </section>
  <section
    v-else-if="part === 'boundary' && guideZoneMode"
    data-testid="guide-tool-panel"
  >
    <h3><Scan />引导参考区</h3>
    <p>
      单击添加角点，点首点或回车闭合，也可拖出矩形。用于绘制黄金观影区、VIP 体验区、遮挡提示等纯视觉引导轮廓，不生成或修改座位。
    </p>
    <button
      v-if="hasCinemaScreen"
      type="button"
      class="outline wide"
      data-testid="btn-generate-sweet-spot"
      @click="emit('generate-sweet-spot')"
    >
      按银幕生成黄金观影区
    </button>
  </section>
  <section v-else-if="part === 'boundary'">
    <h3><Scan />分区边界</h3>
    <p>
      单击添加角点，点首点或回车闭合，也可拖出矩形。用于框选内部座位、统一改价位、智能填充与联动排座。
    </p>
  </section>
  <section v-else-if="part === 'brush'">
    <h3><Paintbrush />连续刷区</h3>
    <div class="segments">
      <button
        v-for="r in ranges"
        :key="r.value"
        :class="{ active: brush === r.value }"
        @click="emit('update:brush', r.value)"
      >
        {{ r.label }}
      </button>
    </div>
    <p>悬停预览范围，按住拖动上色。Alt 点击取色，每笔可撤销。</p>
  </section>
</template>
