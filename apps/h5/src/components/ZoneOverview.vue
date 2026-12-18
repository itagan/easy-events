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
</script>

<template>
  <div class="zone-overview" data-testid="zone-overview">
    <div class="stage-banner">
      <div class="stage-pill">主舞台 STAGE</div>
      <div class="stage-hint">先选择看台或站区，再放大选取具体座位</div>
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
  padding: 14px 12px 20px;
  background: #eef1f6;
}

.stage-banner {
  background: linear-gradient(135deg, #1f2937, #312e81);
  color: #ffffff;
  border-radius: 14px;
  padding: 14px 12px;
  text-align: center;
  margin-bottom: 12px;
}

.stage-pill {
  font-weight: 700;
  font-size: 14px;
  letter-spacing: 0.5px;
}

.stage-hint {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.78);
  margin-top: 4px;
}

.zone-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.zone-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 12px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 92px;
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
  gap: 6px;
  font-size: 11px;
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

.zone-name {
  font-weight: 700;
  font-size: 14px;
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
