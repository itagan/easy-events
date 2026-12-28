<script lang="ts">
import type { FloorSightlineReport } from "@ep/scenarios/sightlines";

/** 模块级缓存检测报告（按 `${planId}:${floorIndex}` 索引），确保侧边栏在区域属性与选座面板间切换挂载时不丢失首次检测结果 */
const cachedSightlineReports = new Map<string, FloorSightlineReport>();
</script>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElButton, ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { EyeOff } from "@lucide/vue";
import { analyzeFloorSightlines } from "@ep/scenarios/sightlines";
import type { SightlinePanelEmits, SightlinePanelProps } from "./type";

/** 组件输入属性 */
const props = defineProps<SightlinePanelProps>();
/** 组件输出事件 */
const emit = defineEmits<SightlinePanelEmits>();

/** 最近一次执行的楼层视线检测报告 */
const report = ref<FloorSightlineReport | null>(null);
/** 选中的目标特惠/遮挡价位区 ID */
const targetBandId = ref("");

/** 当前楼层是否存在焦点（舞台/延伸台/银幕）与潜在遮挡物（控台/柱子/墙） */
const canAnalyze = computed(() => {
  const area = props.plan.areas[props.floorIndex];
  if (!area) return false;
  const hasFocal = area.blocks.some(
    (b) =>
      b.kind === "stage" &&
      (["舞台", "延伸台", "银幕"].includes(b.objectType || "") ||
        (!b.objectType && /舞台|银幕|荧幕|巨幕/.test(b.name))),
  );
  const hasBlocker = area.blocks.some(
    (b) =>
      b.kind === "stage" &&
      (["控台", "柱子", "墙"].includes(b.objectType || "") ||
        (!b.objectType && /控台|柱|墙/.test(b.name))),
  );
  return hasFocal && hasBlocker;
});

/** 切换楼层或切换图时清空旧检测快照，默认选中末位（通常为经济/特惠）价位区 */
watch(
  () => [props.plan.id, props.floorIndex, props.plan.bands.length] as const,
  ([planId, floorIdx]) => {
    report.value = cachedSightlineReports.get(`${planId}:${floorIdx}`) ?? null;
    targetBandId.value = props.plan.bands.at(-1)?.id ?? "";
  },
  { immediate: true },
);

/** 按遮挡物聚合受遮挡座位统计摘要 */
const blockerSummary = computed(() => {
  if (!report.value) return [];
  const counts = new Map<string, { total: number; severe: number }>();
  for (const item of report.value.occludedSeats) {
    const prev = counts.get(item.blockerName) ?? { total: 0, severe: 0 };
    prev.total += 1;
    if (item.severity === "severe") prev.severe += 1;
    counts.set(item.blockerName, prev);
  }
  return [...counts.entries()].map(([name, stat]) => ({ name, ...stat }));
});

/**
 * 执行本层 2.5D 视线遮挡射线分析，并如检出受遮挡座位则自动在画布高亮。
 */
function runCheck() {
  const res = analyzeFloorSightlines(props.plan, props.floorIndex);
  cachedSightlineReports.set(`${props.plan.id}:${props.floorIndex}`, res);
  report.value = res;
  if (res.occludedSeats.length > 0) {
    emit(
      "selectOccluded",
      res.occludedSeats.map((s) => s.seatId),
    );
  }
}

/**
 * 触发在画布中重新选中全部受遮挡座位。
 */
function selectAllOccluded() {
  if (!report.value?.occludedSeats.length) return;
  emit(
    "selectOccluded",
    report.value.occludedSeats.map((s) => s.seatId),
  );
}

/**
 * 触发为全部受遮挡座位批量写入「视线受限」说明备注。
 */
function applyNotes() {
  if (!report.value?.occludedSeats.length) return;
  emit("markRestrictedNotes", report.value.occludedSeats);
}

/**
 * 将受遮挡座位一键划入所选特惠价位区。
 */
function applyDiscountBand() {
  if (!report.value?.occludedSeats.length || !targetBandId.value) return;
  emit(
    "assignBand",
    report.value.occludedSeats.map((s) => s.seatId),
    targetBandId.value,
  );
}
</script>

<template>
  <section v-if="canAnalyze" class="sightline-panel" data-testid="sightline-panel">
    <h3>
      <EyeOff />视线遮挡检测
      <span class="space" />
      <ElButton
        size="small"
        data-testid="btn-run-sightline"
        @click="runCheck"
      >
        {{ report ? "重新检测" : "2.5D 检测" }}
      </ElButton>
    </h3>
    <p class="desc">
      结合楼层标高、逐排升高与控台/立柱高度，自动定位视线受阻座位。
    </p>

    <template v-if="report">
      <div
        v-if="!report.occludedSeats.length"
        class="result-box ok"
        data-testid="sightline-clean"
      >
        本层未检出被「{{ report.blockerNames.join("、") }}」遮挡的座位。
      </div>
      <div v-else class="result-box warn" data-testid="sightline-findings">
        <strong>检出 {{ report.occludedSeats.length }} 个视线受限座</strong>
        <ul class="summary-list">
          <li v-for="b in blockerSummary" :key="b.name">
            被「{{ b.name }}」遮挡 {{ b.total }} 座（重度 {{ b.severe }} 座）
          </li>
        </ul>
        <div class="btn-row">
          <button
            type="button"
            class="outline"
            data-testid="btn-select-occluded"
            @click="selectAllOccluded"
          >
            画布定位 ({{ report.occludedSeats.length }})
          </button>
          <button
            type="button"
            class="outline"
            data-testid="btn-mark-occluded-note"
            @click="applyNotes"
          >
            批量标为视线受限
          </button>
        </div>
        <div class="band-row">
          <ElSelect
            v-model="targetBandId"
            aria-label="遮挡座目标价位区"
            style="flex: 1"
          >
            <ElOption
              v-for="band in plan.bands"
              :key="band.id"
              :value="band.id"
              :label="band.name"
            />
          </ElSelect>
          <button
            type="button"
            class="outline"
            data-testid="btn-assign-occluded-band"
            @click="applyDiscountBand"
          >
            划入该价区
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped lang="less">
.sightline-panel {
  .desc {
    margin: -4px 0 0;
    font-size: 12px;
    line-height: 1.5;
    color: #647371;
  }
  .result-box {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 7px;
    font-size: 12.5px;
    line-height: 1.5;
  }
  .result-box.ok {
    background: #eef8f5;
    border: 1px solid #c6e6dc;
    color: #0b645a;
  }
  .result-box.warn {
    background: #fff9ed;
    border: 1px solid #f4dcb1;
    color: #78480f;
    display: grid;
    gap: 8px;
  }
  .result-box.warn strong {
    font-size: 13.5px;
    color: #6e3e08;
  }
  .summary-list {
    margin: 0;
    padding-left: 16px;
    font-size: 12px;
  }
  .btn-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .btn-row button,
  .band-row button {
    height: 32px;
    font-size: 12px;
    padding: 0 8px;
  }
  .band-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
}
</style>
