<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button as VanButton, Tag as VanTag } from "vant";
import type { PlaceIndex, PlaceRecord } from "../../domain/places";
import type { CartItem, PlaceInventory } from "../../domain/cart";
import { formatPlaceStatus } from "../../utils/format";
import { formatCents, minBandCents, type ShowConfig } from "../../domain/pricing";

const props = defineProps<{
  places: PlaceIndex;
  show: ShowConfig;
  floorId: string;
  priceFilter: string;
  inventoryMap: ReadonlyMap<string, PlaceInventory>;
  cart: readonly CartItem[];
  reason?: string;
}>();

const emit = defineEmits<{
  place: [placeId: string];
}>();

const PAGE_SIZE = 60;
const selectedSection = ref<string>("all");
const sortMode = ref<"default" | "price" | "row">("default");
const onlyAvailable = ref(true);
const onlyAccessible = ref(false);
const visibleLimit = ref(PAGE_SIZE);

watch(
  () => props.floorId,
  () => {
    onlyAccessible.value = false;
    selectedSection.value = "all";
  },
);

watch(
  () => [props.floorId, selectedSection.value, props.priceFilter, sortMode.value, onlyAvailable.value, onlyAccessible.value] as const,
  () => {
    visibleLimit.value = PAGE_SIZE;
  },
);

/**
 * 重置降级列表的分区、仅看可售与仅看无障碍筛选条件。
 */
function resetFilters() {
  selectedSection.value = "all";
  onlyAvailable.value = false;
  onlyAccessible.value = false;
}

const floorHasAccessible = computed(() => {
  for (const p of props.places.byId.values()) {
    if (props.floorId && p.floorId !== props.floorId) continue;
    if (p.accessible || p.companion) return true;
  }
  return false;
});

const floorSections = computed(() => {
  const seen = new Set<string>();
  for (const p of props.places.byId.values()) {
    if (props.floorId && p.floorId !== props.floorId) continue;
    seen.add(p.sectionName);
  }
  return Array.from(seen);
});

const matchedPlaces = computed<PlaceRecord[]>(() => {
  const list: PlaceRecord[] = [];
  for (const p of props.places.byId.values()) {
    if (props.floorId && p.floorId !== props.floorId) continue;
    if (selectedSection.value !== "all" && p.sectionName !== selectedSection.value) continue;
    if (props.priceFilter !== "all" && p.styleId !== props.priceFilter) continue;
    if (onlyAccessible.value && !p.accessible && !p.companion) continue;
    if (onlyAvailable.value) {
      const inv = props.inventoryMap.get(p.placeId);
      const isAvail =
        !p.disabled &&
        inv?.status === "AVAILABLE" &&
        (p.kind !== "standing" || (inv.remaining ?? 0) > 0);
      if (!isAvail && !selectedSet.value.has(p.placeId)) continue;
    }
    list.push(p);
  }
  if (sortMode.value === "price") {
    list.sort((a, b) => {
      const pa = minBandCents(props.show, a.styleId) ?? Number.MAX_SAFE_INTEGER;
      const pb = minBandCents(props.show, b.styleId) ?? Number.MAX_SAFE_INTEGER;
      return pa - pb;
    });
  } else if (sortMode.value === "row") {
    list.sort((a, b) => {
      const s = a.sectionName.localeCompare(b.sectionName, "zh-CN");
      if (s !== 0) return s;
      const r = a.rowLabel.localeCompare(b.rowLabel, "zh-CN", { numeric: true });
      if (r !== 0) return r;
      return a.seatLabel.localeCompare(b.seatLabel, "zh-CN", { numeric: true });
    });
  }
  return list;
});

const visiblePlaces = computed<PlaceRecord[]>(() =>
  matchedPlaces.value.slice(0, visibleLimit.value),
);
const hasMore = computed(() => visiblePlaces.value.length < matchedPlaces.value.length);

const selectedSet = computed(() => new Set(props.cart.map((c) => c.placeId)));

/**
 * 计算席位或站区在列表视图中的状态标签。
 *
 * @param p 席位或站区记录
 * @returns 中文状态文本
 */
function statusLabel(p: PlaceRecord): string {
  return formatPlaceStatus(
    p,
    props.inventoryMap.get(p.placeId),
    selectedSet.value.has(p.placeId),
  );
}

/**
 * 格式化指定席位或站区的最低起步价格文本。
 *
 * @param p 席位或站区记录
 * @returns 起步价文本或未关联提示
 */
function priceText(p: PlaceRecord): string {
  const min = minBandCents(props.show, p.styleId);
  const price = min !== null ? `${formatCents(min)}起` : "未关联";
  if (p.kind === "standing") {
    const rem = props.inventoryMap.get(p.placeId)?.remaining;
    return rem !== undefined ? `${price} · 余 ${rem} / ${p.capacity} 人` : `${price} · ${p.capacity} 人`;
  }
  return price;
}
</script>

<template>
  <div class="fallback-list" data-testid="fallback-list">
    <div v-if="reason" class="fallback-banner">
      {{ reason }}（已自动切换至列表选座模式，购物车状态保持同步）
    </div>

    <div class="entity-filter">
      <button
        type="button"
        class="ef-chip"
        :class="{ 'is-active': sortMode === 'price' }"
        data-testid="sort-price"
        @click="sortMode = sortMode === 'price' ? 'default' : 'price'"
      >
        价格↑
      </button>
      <button
        type="button"
        class="ef-chip"
        :class="{ 'is-active': sortMode === 'row' }"
        data-testid="sort-row"
        @click="sortMode = sortMode === 'row' ? 'default' : 'row'"
      >
        排座号
      </button>
      <button
        type="button"
        class="ef-chip"
        :class="{ 'is-active': onlyAvailable }"
        data-testid="filter-only-available"
        @click="onlyAvailable = !onlyAvailable"
      >
        只看可选
      </button>
      <button
        v-if="floorHasAccessible"
        type="button"
        class="ef-chip"
        :class="{ 'is-active': onlyAccessible }"
        data-testid="filter-only-accessible"
        @click="onlyAccessible = !onlyAccessible"
      >
        无障碍/陪同
      </button>
      <button
        type="button"
        class="ef-chip"
        :class="{ 'is-active': selectedSection === 'all' }"
        @click="selectedSection = 'all'"
      >
        全部区域
      </button>
      <button
        v-for="sec in floorSections"
        :key="sec"
        type="button"
        class="ef-chip"
        :class="{ 'is-active': selectedSection === sec }"
        @click="selectedSection = sec"
      >
        {{ sec }}
      </button>
    </div>

    <div class="list-rows">
      <button
        v-for="p in visiblePlaces"
        :key="p.placeId"
        type="button"
        class="place-row"
        :class="{
          'is-selected': selectedSet.has(p.placeId),
          'is-disabled': p.disabled || inventoryMap.get(p.placeId)?.status !== 'AVAILABLE',
        }"
        :data-testid="`list-place-${p.placeId}`"
        @click="emit('place', p.placeId)"
      >
        <div class="place-main">
          <div class="place-title">
            {{
              p.kind === "standing"
                ? `${p.sectionName} · 自由站区`
                : `${p.sectionName} · ${p.rowLabel}排${p.seatLabel}座`
            }}
            <van-tag v-if="p.accessible" type="primary" plain size="medium">轮椅</van-tag>
            <van-tag v-if="p.companion" type="primary" plain size="medium">陪同</van-tag>
          </div>
          <div class="place-sub tnum">{{ priceText(p) }}</div>
        </div>
        <span class="place-status">{{ statusLabel(p) }}</span>
      </button>
      <div v-if="matchedPlaces.length === 0" class="list-empty" data-testid="fallback-list-empty">
        <p>当前筛选条件下暂无座位</p>
        <van-button size="small" round plain @click="resetFilters">重置筛选</van-button>
      </div>
      <div v-if="hasMore" class="load-more-wrap">
        <van-button
          size="small"
          round
          plain
          data-testid="btn-load-more-seats"
          @click="visibleLimit += PAGE_SIZE"
        >
          加载更多（已显示 {{ visiblePlaces.length }} / {{ matchedPlaces.length }}）
        </van-button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
.fallback-list {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #f5f6f8;
}

.fallback-banner {
  padding: 8px 12px;
  background: #fffbeb;
  color: #92400e;
  font-size: 12px;
  border-bottom: 1px solid #fde68a;
}

.entity-filter {
  display: flex;
  gap: 6px;
  padding: 8px 12px;
  overflow-x: auto;
  scrollbar-width: none;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  flex-shrink: 0;
}

.entity-filter::-webkit-scrollbar {
  display: none;
}

.ef-chip {
  flex-shrink: 0;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  font-size: 12px;
  cursor: pointer;
}

.ef-chip.is-active {
  background: #111827;
  color: #ffffff;
  border-color: #111827;
}

.list-rows {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.place-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  text-align: left;
  cursor: pointer;
}

.place-row.is-selected {
  border-color: #ff3b5c;
  background: #fff0f3;
}

.place-row.is-disabled {
  opacity: 0.55;
}

.place-title {
  font-weight: 600;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.place-sub {
  font-size: 12px;
  color: #6b7280;
  margin-top: 2px;
}

.place-status {
  font-size: 12px;
  font-weight: 600;
  color: #374151;
}

.load-more-wrap {
  padding: 6px 0 12px;
  text-align: center;
}

.list-empty {
  padding: 40px 16px;
  text-align: center;
  color: #6b7280;
  font-size: 13px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.list-empty p {
  margin: 0;
}
</style>
