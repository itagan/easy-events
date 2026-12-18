<script setup lang="ts">
import { computed } from "vue";
import type { ZoneSummary } from "../domain/places";
import type { PlaceInventory } from "../domain/cart";
import { formatCents, minBandCents, type ShowConfig } from "../domain/pricing";

const props = defineProps<{
  zones: readonly ZoneSummary[];
  bands: readonly { id: string; color: string; name?: string }[];
  show: ShowConfig;
  inventoryMap: ReadonlyMap<string, PlaceInventory>;
  priceFilter: string;
  seatsByEntity: ReadonlyMap<string, readonly { id: string }[]>;
}>();

const emit = defineEmits<{
  selectZone: [zone: ZoneSummary];
}>();

const bandMap = computed(() => new Map(props.bands.map((b) => [b.id, b])));
const zoneById = computed(() => new Map(props.zones.map((z) => [z.entityId, z])));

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

function zonePriceLabel(zone: ZoneSummary): string {
  const min = minBandCents(props.show, zone.styleId);
  return min !== null ? `${formatCents(min)} 起` : "未定价";
}

function isDimmed(zone: ZoneSummary): boolean {
  return props.priceFilter !== "all" && props.priceFilter !== zone.styleId;
}

function zoneColor(zone: ZoneSummary): string {
  if (zoneAvailableCount(zone) === 0) return "#d1d5db";
  return bandMap.value.get(zone.styleId)?.color || "#10b981";
}

function zoneViewHint(zone: ZoneSummary): string {
  if (zone.kind === "standing") return "近距站立摇滚区";
  const name = zone.name || "";
  if (name.includes("SVIP") || name.includes("VIP") || name.includes("内场")) {
    return "内场正对舞台";
  }
  if (name.includes("正面") || name.includes("正中") || name.includes("南看台")) {
    return "正对舞台中心";
  }
  if (name.includes("左") || name.includes("东")) return "左侧视角";
  if (name.includes("右") || name.includes("西")) return "右侧视角";
  return "看台视野良好";
}

const bowlShapes = [
  { id: "pit-stand", x: 112, y: 76, w: 136, h: 42, label: "内场站区" },
  { id: "infield-a", x: 86, y: 126, w: 88, h: 58, label: "内场 A" },
  { id: "infield-b", x: 186, y: 126, w: 88, h: 58, label: "内场 B" },
  { id: "stand-101", x: 24, y: 84, w: 52, h: 98, label: "101" },
  { id: "stand-102", x: 284, y: 84, w: 52, h: 98, label: "102" },
  { id: "stand-105", x: 86, y: 194, w: 188, h: 44, label: "105 看台" },
  { id: "stand-201", x: 24, y: 192, w: 52, h: 88, label: "201" },
  { id: "stand-205", x: 86, y: 246, w: 188, h: 42, label: "205 二层" },
  { id: "stand-202", x: 284, y: 192, w: 52, h: 88, label: "202" },
];
</script>

<template>
  <div class="zone-overview" data-testid="zone-overview">
    <div class="bowl-card">
      <div class="bowl-head">
        <span>全场看台分布图</span>
        <span class="bowl-sub">点击看台或站区进入选座</span>
      </div>

      <svg
        class="bowl-svg"
        viewBox="0 0 360 302"
        role="img"
        aria-label="体育场看台分布图"
      >
        <!-- Main Stage & Thrust -->
        <rect x="95" y="10" width="170" height="32" rx="8" fill="#1f2937" />
        <rect x="155" y="42" width="50" height="24" rx="5" fill="#374151" />
        <text x="180" y="30" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">
          主舞台 STAGE
        </text>
        <text x="180" y="57" text-anchor="middle" fill="#d1d5db" font-size="9">
          延伸台
        </text>

        <g
          v-for="shape in bowlShapes"
          :key="shape.id"
          class="bowl-zone"
          :opacity="zoneById.get(shape.id) && isDimmed(zoneById.get(shape.id)!) ? 0.25 : 1"
          @click="zoneById.get(shape.id) && emit('selectZone', zoneById.get(shape.id)!)"
        >
          <rect
            :x="shape.x"
            :y="shape.y"
            :width="shape.w"
            :height="shape.h"
            rx="8"
            :fill="zoneById.get(shape.id) ? zoneColor(zoneById.get(shape.id)!) : '#e5e7eb'"
            stroke="#ffffff"
            stroke-width="2"
          />
          <text
            :x="shape.x + shape.w / 2"
            :y="shape.y + shape.h / 2 + 4"
            text-anchor="middle"
            :fill="zoneById.get(shape.id) && zoneAvailableCount(zoneById.get(shape.id)!) === 0 ? '#6b7280' : '#ffffff'"
            font-size="11"
            font-weight="700"
          >
            {{ shape.label }}
          </text>
        </g>
      </svg>
    </div>

    <div class="zone-grid">
      <button
        v-for="zone in zones"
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
          <span v-if="zone.kind === 'standing'" class="zone-kind-tag">站区</span>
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

<style scoped>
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

.bowl-svg {
  width: 100%;
  max-height: 220px;
  display: block;
}

.bowl-zone {
  cursor: pointer;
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
  align-items: center;
  gap: 5px;
  font-size: 10px;
  color: #6b7280;
}

.zone-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.zone-kind-tag {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 4px;
  background: #fffbeb;
  color: #b45309;
  font-weight: 600;
}

.zone-view-tag {
  margin-left: auto;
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
