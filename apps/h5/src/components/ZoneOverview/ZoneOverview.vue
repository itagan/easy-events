<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { VenueDocument } from "@itagan/venue-engine";
import type { ZoneSummary } from "../../domain/places";
import type { PlaceInventory } from "../../domain/cart";
import { formatCents, minBandCents, type ShowConfig } from "../../domain/pricing";
import { projectOverviewShapes } from "./projection";

const props = defineProps<{
  document?: VenueDocument | null;
  zones: readonly ZoneSummary[];
  bands: readonly { id: string; color: string; name?: string }[];
  show: ShowConfig;
  inventoryMap: ReadonlyMap<string, PlaceInventory>;
  priceFilter: string;
  seatsByEntity: ReadonlyMap<string, readonly { id: string }[]>;
  floorId?: string;
  hideFloorPills?: boolean;
}>();

const emit = defineEmits<{
  selectZone: [zone: ZoneSummary];
}>();

const bandMap = computed(() => new Map(props.bands.map((b) => [b.id, b])));
const zoneById = computed(() => new Map(props.zones.map((z) => [z.entityId, z])));

const activeFloorId = ref<string>(props.floorId || "all");
watch(
  () => [props.document?.id, props.floorId],
  ([, floorId]) => {
    activeFloorId.value = floorId || "all";
  },
  { immediate: true },
);

const floors = computed(() => props.document?.floors ?? []);

const svgFloorId = computed(() => {
  if (activeFloorId.value !== "all") return activeFloorId.value;
  return floors.value[0]?.id ?? "all";
});

const visibleZones = computed(() => {
  if (activeFloorId.value === "all") return props.zones;
  return props.zones.filter((z) => z.floorId === activeFloorId.value);
});

/**
 * 统计指定看台或站区的当前可售剩余数量。
 *
 * @param zone 看台摘要数据
 * @returns 可售剩余数
 */
function zoneAvailableCount(zone: ZoneSummary): number {
  if (zone.kind === "standing") {
    return props.inventoryMap.get(zone.entityId)?.remaining ?? 0;
  }
  const seats = props.seatsByEntity.get(zone.entityId) ?? [];
  let count = 0;
  for (const s of seats) {
    if (props.inventoryMap.get(s.id)?.status === "AVAILABLE") count++;
  }
  return count;
}

/**
 * 计算看台对应的最低起步价展示文案。
 *
 * @param zone 看台摘要数据
 * @returns 起步价文本
 */
function zonePriceLabel(zone: ZoneSummary): string {
  const min = minBandCents(props.show, zone.styleId);
  return min !== null ? `${formatCents(min)} 起` : "未定价";
}

/**
 * 判断看台在当前价位筛选条件下是否需要置灰弱化。
 *
 * @param zone 看台摘要数据
 * @returns 需要弱化时返回 true
 */
function isDimmed(zone: ZoneSummary): boolean {
  return props.priceFilter !== "all" && props.priceFilter !== zone.styleId;
}

/**
 * 计算看台区域在总览图中的填充颜色。
 *
 * @param zone 看台摘要数据
 * @returns 十六进制颜色值
 */
function zoneColor(zone: ZoneSummary): string {
  if (zoneAvailableCount(zone) === 0) return "#d1d5db";
  return bandMap.value.get(zone.styleId)?.color || "#10b981";
}

const entityById = computed(
  () => new Map((props.document?.entities ?? []).map((e) => [e.id, e])),
);

/**
 * 读取实体 extension.fields 中结构化的视角提示（若为非空字符串）。
 */
function extensionViewHint(entityId: string): string | undefined {
  const fields = entityById.value.get(entityId)?.extension?.fields;
  if (!fields || typeof fields !== "object") return undefined;
  const raw = (fields as Record<string, unknown>).viewHint;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  const level = (fields as Record<string, unknown>).viewLevel;
  if (typeof level === "string" && level.trim()) return level.trim();
  return undefined;
}

/**
 * 返回看台的观演视角简短提示文案。
 * 优先读取实体 `extension.fields` 的视角元数据，缺省时回退到名称启发式判断。
 *
 * @param zone 看台摘要数据
 * @returns 视角提示文案
 */
function zoneViewHint(zone: ZoneSummary): string {
  const explicit = extensionViewHint(zone.entityId);
  if (explicit) return explicit;
  if (zone.kind === "standing") return "近距摇滚";
  const name = zone.name || "";
  if (name.includes("SVIP") || name.includes("VIP") || name.includes("内场")) {
    return "内场正对";
  }
  if (name.includes("正面") || name.includes("正中") || name.includes("南看台")) {
    return "正对中心";
  }
  if (name.includes("左") || name.includes("东")) return "左侧视角";
  if (name.includes("右") || name.includes("西")) return "右侧视角";
  return "视野良好";
}

/**
 * 截断过长的看台名称以适配总览图标签宽度。
 *
 * @param name 原始看台名称
 * @returns 简短标签文本
 */
function shortLabel(name: string): string {
  if (!name) return "";
  if (name.includes("主舞台") || name.includes("STAGE")) return "主舞台";
  if (name.includes("摇滚") || name.includes("站区")) return "站区";
  const numMatch = name.match(/^(\d{3})/);
  if (numMatch) return numMatch[1];
  return name.replace(/^内场\s*/, "").replace(/\s*区$/, "").slice(0, 6);
}

const dynamicMap = computed(() =>
  projectOverviewShapes(
    props.document,
    svgFloorId.value,
    zoneById.value,
    shortLabel,
  ),
);
</script>

<template>
  <div class="zone-overview" data-testid="zone-overview">
    <div class="bowl-card">
      <div class="bowl-head">
        <span>全场看台分布图</span>
        <span class="bowl-sub">点击看台或站区进入选座</span>
      </div>

      <div v-if="!hideFloorPills && floors.length > 1" class="floor-pills">
        <span class="floor-pills-label">图面：</span>
        <button
          type="button"
          class="floor-pill"
          :class="{ 'is-active': activeFloorId === 'all' }"
          @click="activeFloorId = 'all'"
        >
          全部楼层
        </button>
        <button
          v-for="f in floors"
          :key="f.id"
          type="button"
          class="floor-pill"
          :class="{ 'is-active': activeFloorId === f.id }"
          @click="activeFloorId = f.id"
        >
          {{ f.name }}
        </button>
      </div>

      <p v-if="!hideFloorPills && floors.length > 1 && activeFloorId === 'all'" class="floor-hint">
        下方卡片汇总全部 {{ floors.length }} 层看台；上方示意图默认预览「{{ floors[0]?.name }}」，可切换楼层查看。
      </p>

      <svg
        class="bowl-svg"
        :viewBox="dynamicMap.viewBox"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="场馆看台分布图"
      >
        <g
          v-for="shape in dynamicMap.shapes"
          :key="shape.entity.id"
          :transform="
            shape.pathD
              ? undefined
              : `translate(${shape.x}, ${shape.y}) rotate(${shape.rotation})`
          "
          :class="{ 'bowl-zone': !shape.isStage && !!shape.zone }"
          :opacity="shape.zone && isDimmed(shape.zone) ? 0.25 : 1"
          :role="shape.zone ? 'button' : undefined"
          :tabindex="shape.zone ? 0 : undefined"
          :aria-label="
            shape.zone
              ? `${shape.zone.name}，${zonePriceLabel(shape.zone)}，${
                  zoneAvailableCount(shape.zone) > 0
                    ? `余 ${zoneAvailableCount(shape.zone)}`
                    : '已售罄'
                }`
              : undefined
          "
          @click="shape.zone && emit('selectZone', shape.zone)"
          @keydown.enter.prevent="shape.zone && emit('selectZone', shape.zone)"
          @keydown.space.prevent="shape.zone && emit('selectZone', shape.zone)"
        >
          <path
            v-if="shape.pathD"
            :d="shape.pathD"
            fill-rule="evenodd"
            :fill="shape.isStage ? '#1f2937' : shape.zone ? zoneColor(shape.zone) : '#e5e7eb'"
            stroke="#ffffff"
            :stroke-width="shape.strokeWidth"
          />
          <rect
            v-else
            :x="-shape.w / 2"
            :y="-shape.h / 2"
            :width="shape.w"
            :height="shape.h"
            :rx="Math.min(shape.w, shape.h) * 0.14"
            :fill="shape.isStage ? '#1f2937' : shape.zone ? zoneColor(shape.zone) : '#e5e7eb'"
            stroke="#ffffff"
            :stroke-width="shape.strokeWidth"
          />
          <text
            v-if="shape.label"
            :x="shape.pathD ? shape.x : 0"
            :y="
              (shape.pathD ? shape.y : 0) +
              Math.min(dynamicMap.fontSize, shape.w * 0.24, shape.h * 0.42) * 0.35
            "
            text-anchor="middle"
            :fill="shape.zone && zoneAvailableCount(shape.zone) === 0 ? '#4b5563' : '#ffffff'"
            :font-size="Math.min(dynamicMap.fontSize, shape.w * 0.24, shape.h * 0.42)"
            font-weight="700"
          >
            {{ shape.label }}
          </text>
        </g>
      </svg>
    </div>

    <div class="zone-grid">
      <button
        v-for="zone in visibleZones"
        :key="zone.entityId"
        type="button"
        class="zone-card"
        :class="{
          'is-soldout': zoneAvailableCount(zone) === 0,
          'is-dimmed': isDimmed(zone),
        }"
        :data-testid="`zone-card-${zone.entityId}`"
        @click="emit('selectZone', zone)"
      >
        <div class="zone-card-top">
          <span
            class="zone-dot"
            :style="{ background: bandMap.get(zone.styleId)?.color || '#10b981' }"
          />
          <span class="zone-floor">{{ zone.floorName }}</span>
          <span v-if="zone.kind === 'standing'" class="zone-kind-tag">站区 · {{ zoneViewHint(zone) }}</span>
          <span v-else class="zone-view-tag">{{ zoneViewHint(zone) }}</span>
        </div>
        <div class="zone-name">{{ zone.name }}</div>
        <div class="zone-meta">
          <span class="tnum zone-price">{{ zonePriceLabel(zone) }}</span>
          <span class="tnum zone-rem">
            {{
              zoneAvailableCount(zone) > 0
                ? `余 ${zoneAvailableCount(zone)}`
                : "已售罄"
            }}
          </span>
        </div>
      </button>
    </div>
  </div>
</template>

<style scoped lang="less">
.zone-overview {
  height: 100%;
  overflow-y: auto;
  padding: 10px 12px 20px;
  background: #eef1f6;
}

.bowl-card {
  background: #ffffff;
  border-radius: 14px;
  padding: 10px 12px 8px;
  margin-bottom: 10px;
  border: 1px solid #e5e7eb;
}

.bowl-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 6px;
}

.bowl-sub {
  font-size: 11px;
  font-weight: 400;
  color: #6b7280;
}

.floor-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.floor-pills-label {
  flex-shrink: 0;
  font-size: 11px;
  color: #6b7280;
}

.floor-pills::-webkit-scrollbar {
  display: none;
}

.floor-hint {
  margin: 0 0 6px;
  font-size: 11px;
  line-height: 1.4;
  color: #64748b;
  text-align: center;
}

.floor-pill {
  flex-shrink: 0;
  border: 1px solid #e5e7eb;
  background: #f8fafc;
  color: #475569;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
}

.floor-pill.is-active {
  background: #111827;
  color: #ffffff;
  border-color: #111827;
}

.bowl-svg {
  width: 100%;
  max-height: 220px;
  display: block;
}

.bowl-zone {
  cursor: pointer;
  outline: none;
}

.bowl-zone:focus {
  outline: none;
}

.bowl-zone:focus-visible rect {
  stroke: #111827;
  stroke-width: 0.55;
}

.zone-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.zone-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 10px 11px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-height: 84px;
  transition: opacity 0.15s ease, transform 0.1s ease;
}

.zone-card:active {
  transform: scale(0.98);
}

.zone-card.is-soldout {
  opacity: 0.52;
  background: #f3f4f6;
}

.zone-card.is-dimmed {
  opacity: 0.28;
}

.zone-card-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 5px;
  font-size: 10px;
  color: #6b7280;
}

.zone-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.zone-floor {
  min-width: 0;
  white-space: nowrap;
}

.zone-kind-tag {
  margin-left: auto;
  flex-shrink: 0;
  white-space: nowrap;
  padding: 1px 6px;
  border-radius: 4px;
  background: #fffbeb;
  color: #b45309;
  font-weight: 600;
}

.zone-view-tag {
  margin-left: auto;
  flex-shrink: 0;
  white-space: nowrap;
  color: #6b7280;
}

.zone-name {
  font-weight: 700;
  font-size: 13px;
  color: #111827;
}

.zone-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: auto;
  font-size: 12px;
}

.zone-price {
  font-weight: 700;
  color: #ff3b5c;
}

.zone-rem {
  color: #4b5563;
}
</style>
