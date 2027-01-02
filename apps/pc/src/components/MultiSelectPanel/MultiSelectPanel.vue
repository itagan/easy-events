<script setup lang="ts">
import { ElButton, ElInputNumber, ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import BatchNumbering from "../BatchNumbering/BatchNumbering.vue";
import type { AlignmentPreset, MultiSelectPanelProps } from "./type";

/** 多选物体检查器属性 */
defineProps<MultiSelectPanelProps>();

/** 多选物体检查器事件 */
const emit = defineEmits<{
  /** 切换体育场楼座层级 */
  "jump-tier": [index: number];
  /** 修改当前楼层标高 */
  "set-elevation": [value: number | null | undefined];
  /** 修改整层排数或逐排升高 */
  "change-tier": [key: "rows" | "rise", value: number | null | undefined];
  /** 执行六向对齐 */
  align: [axis: AlignmentPreset[0], edge: AlignmentPreset[1]];
  /** 合并选中的两个排块 */
  "merge-rows": [reflow: boolean];
}>();
</script>
<template>
  <section>
    <h3>已选 {{ selected.length }} 个物体</h3>
    <div v-if="tierSelection" class="join-stand">
      <strong>整层设置</strong>
      <ElSelect
        aria-label="切换楼座"
        data-testid="tier-level-select"
        :model-value="areaIndex"
        style="width: 100%"
        @change="(v: number) => emit('jump-tier', v)"
      >
        <ElOption
          v-for="{ a, i } in tierLevels"
          :key="a.id"
          :value="i"
          :label="`${a.name} · ${a.elevation} m`"
        />
      </ElSelect>
      <label
        >本层标高 (m)<ElInputNumber
          controls-position="right"
          :step="0.1"
          :model-value="areaElevation"
          style="width: 100%"
          @change="(v) => emit('set-elevation', v)"
      /></label>
      <label
        >整层排数<ElInputNumber
          controls-position="right"
          :min="1"
          :max="100"
          placeholder="混合"
          :model-value="tierRows === '' ? undefined : Number(tierRows)"
          style="width: 100%"
          @change="(v) => emit('change-tier', 'rows', v)"
      /></label>
      <label
        >整层逐排升高 (m)<ElInputNumber
          controls-position="right"
          :step="0.01"
          :min="0"
          :max="10"
          placeholder="混合"
          :model-value="tierRise === '' ? undefined : Number(tierRise)"
          style="width: 100%"
          @change="(v) => emit('change-tier', 'rise', v)"
      /></label>
      <p>调整排数时固定首排。下方价位区可应用到本层整圈。</p>
    </div>
    <p v-if="ringSelection">
      拖动绿色控制点同步调整内径和排数，空心点旋转整组。点击空白处退出多选。
    </p>
    <div v-else-if="!tierSelection" class="align-grid">
      <ElButton
        v-for="[axis, edge, name] in alignment"
        :key="name"
        @click="emit('align', axis, edge)"
        >{{ name }}</ElButton
      >
    </div>
    <button
      v-if="selected.length === 2 && selected.every((b) => b.rowWidths)"
      class="outline wide restore"
      @click="emit('merge-rows', false)"
    >
      重新合并看台
    </button>
    <template v-if="selected.length === 2 && selected.every(canSplitGrid)">
      <div class="actions">
        <button class="outline" @click="emit('merge-rows', false)">
          合并排块
        </button>
        <button class="outline" @click="emit('merge-rows', true)">
          靠拢合并
        </button>
      </div>
      <p>
        合并要求座号相连、行列对齐。靠拢合并会移动后段，沿用前段分区和起始号，留一条过道。两种操作都会重建后段座位
        ID。
      </p>
    </template>
    <BatchNumbering
      v-if="selected.filter((b) => b.kind === 'rows').length > 1"
      :editor="ed"
    />
  </section>
</template>
