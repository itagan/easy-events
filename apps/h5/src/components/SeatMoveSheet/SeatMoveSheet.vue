<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  Button as VanButton,
  Empty as VanEmpty,
  Loading as VanLoading,
  Popup as VanPopup,
  showToast,
} from "vant";
import { orphanChecker, wholeSeatIds } from "@ep/scenarios/performance";
import { buildPlaceIndex, type PlaceIndex, type PlaceRecord } from "../../domain/places";
import type { PlaceInventory } from "../../domain/cart";
import type { ShowConfig } from "../../domain/pricing";
import { useBuyerStore } from "../../session/useBuyer";
import type { SeatMoveSheetEmits, SeatMoveSheetProps } from "./type";

/** 组件外部输入属性 */
const props = defineProps<SeatMoveSheetProps>();
/** 组件对外派发事件 */
const emit = defineEmits<SeatMoveSheetEmits>();

const store = useBuyerStore();

/** 正在读取场次目录与库存 */
const loading = ref(false);
/** 正在提交原子换座请求 */
const submitting = ref(false);
/** 加载或规则不允许换座的原因说明 */
const blockMessage = ref("");
/** 当前场次的位置索引快照 */
const placeIndex = ref<PlaceIndex | null>(null);
/** 当前场次规则配置 */
const showCfg = ref<ShowConfig | null>(null);
/** 当前场次最新库存映射 */
const invMap = ref<ReadonlyMap<string, PlaceInventory>>(new Map());
/** 当前选定要换出的原座位 ID */
const fromPlaceId = ref("");
/** 当前选定要换入的目标空座位 ID */
const toPlaceId = ref("");

/** 订单中可参与单座更换的全部指定座条目 */
const movableOrderSeats = computed<PlaceRecord[]>(() => {
  const idx = placeIndex.value;
  const ord = props.order;
  if (!idx || !ord) return [];
  const whole = wholeSeatIds(showCfg.value?.saleGroups);
  const list: PlaceRecord[] = [];
  for (const item of ord.items) {
    const p = idx.byId.get(item.placeId);
    if (p && p.kind === "seat" && !whole.has(p.placeId)) {
      list.push(p);
    }
  }
  return list;
});

/** 当前选中的原座位记录 */
const fromSeat = computed(() =>
  placeIndex.value?.byId.get(fromPlaceId.value) ?? null,
);

/** 满足同价位区、同无障碍类型、非套票且不产生孤座的可换入空闲座位列表 */
const candidateSeats = computed<PlaceRecord[]>(() => {
  const idx = placeIndex.value;
  const cfg = showCfg.value;
  const origin = fromSeat.value;
  if (!idx || !cfg || !origin) return [];
  const whole = wholeSeatIds(cfg.saleGroups);
  const inv = invMap.value;

  let wouldOrphan: ((ids: readonly string[]) => boolean) | undefined;
  if (cfg.preventSingles) {
    const pool = [...idx.byId.values()]
      .filter((p) => {
        if (
          p.kind !== "seat" ||
          whole.has(p.placeId) ||
          p.accessible ||
          p.companion
        ) {
          return false;
        }
        if (p.placeId === origin.placeId) return true;
        return inv.get(p.placeId)?.status === "AVAILABLE";
      })
      .map((p) => ({
        id: p.placeId,
        index: p.floorId,
        block: p.entityId,
        row: p.rowIndex ?? p.rowLabel,
        col: p.columnIndex ?? NaN,
        band: p.styleId,
        aisle: p.aisleBefore,
      }));
    wouldOrphan = orphanChecker(pool);
  }

  const out: PlaceRecord[] = [];
  for (const p of idx.byId.values()) {
    if (
      p.kind !== "seat" ||
      p.placeId === origin.placeId ||
      whole.has(p.placeId) ||
      p.styleId !== origin.styleId ||
      p.accessible !== origin.accessible ||
      p.companion !== origin.companion
    ) {
      continue;
    }
    if (inv.get(p.placeId)?.status !== "AVAILABLE") continue;
    if (wouldOrphan?.([p.placeId])) continue;
    out.push(p);
  }
  return out;
});

/**
 * 格式化座位展示标签。
 *
 * @param p 座位记录
 * @returns 可读排座号文案
 */
function formatSeat(p: PlaceRecord): string {
  const floorPart =
    (placeIndex.value?.floors.length ?? 0) > 1 ? `${p.floorName} · ` : "";
  return `${floorPart}${p.sectionName} ${p.rowLabel}排${p.seatLabel}座`;
}

/**
 * 拉取订单对应场次的最新目录与库存，校验是否处于允许自助换座窗口。
 */
async function loadMoveContext() {
  const ord = props.order;
  if (!ord) return;
  loading.value = true;
  blockMessage.value = "";
  toPlaceId.value = "";
  try {
    const [cat, inv] = await Promise.all([
      store.api.getCatalog(ord.showId),
      store.api.getInventory(ord.showId),
    ]);
    showCfg.value = cat.show;
    placeIndex.value = buildPlaceIndex(cat.document);
    invMap.value = new Map(inv.places.map((p) => [p.placeId, p]));

    if (!cat.show.allowMove) {
      blockMessage.value = "该场次未开启开演前自助换座服务";
      return;
    }
    if (cat.show.startsAt) {
      const startMs = Date.parse(cat.show.startsAt);
      if (!Number.isNaN(startMs) && startMs <= Date.now()) {
        blockMessage.value = "该场次已开演，自助换座通道已关闭";
        return;
      }
    }
    const seats = movableOrderSeats.value;
    if (!seats.length) {
      blockMessage.value = "订单内仅含站区或整组情侣/套票席位，暂不支持单座更换";
      return;
    }
    const preferredFrom =
      props.initialFromPlaceId &&
      seats.some((s) => s.placeId === props.initialFromPlaceId)
        ? props.initialFromPlaceId
        : seats[0].placeId;
    fromPlaceId.value = preferredFrom;
  } catch (err) {
    blockMessage.value =
      err instanceof Error ? err.message : "读取场次座位状态失败";
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.show, props.order?.orderId, props.initialFromPlaceId] as const,
  ([visible]) => {
    if (visible && props.order) {
      void loadMoveContext();
    }
  },
  { immediate: true },
);

watch(fromPlaceId, () => {
  toPlaceId.value = "";
});

/**
 * 提交原子同区换座请求，成功后刷新订单并关闭弹层。
 */
async function confirmMove() {
  const ord = props.order;
  if (!ord || !fromPlaceId.value || !toPlaceId.value || submitting.value) return;
  submitting.value = true;
  try {
    const updated = await store.relocateOrderSeat(
      ord.showId,
      ord.orderId,
      ord.version,
      fromPlaceId.value,
      toPlaceId.value,
    );
    showToast("换座成功，电子票座号已同步更新");
    emit("moved", updated);
    emit("update:show", false);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "换座失败，请重试");
    void loadMoveContext();
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <van-popup
    :show="show"
    position="bottom"
    round
    closeable
    teleport="body"
    safe-area-inset-bottom
    :style="{
      height: '72vh',
      maxHeight: '78vh',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    }"
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="move-sheet" data-testid="seat-move-sheet">
      <div class="sheet-head">
        <div class="sheet-title">开演前免费同价位换座</div>
        <div class="sheet-sub">仅支持更换至同一价位区且不产生孤座的空闲座位</div>
      </div>

      <div v-if="loading" class="sheet-center">
        <van-loading size="24" vertical>正在查询同价位空闲座位...</van-loading>
      </div>

      <div v-else-if="blockMessage" class="sheet-center">
        <van-empty :description="blockMessage" />
      </div>

      <template v-else>
        <div class="sheet-body">
          <div v-if="movableOrderSeats.length > 1" class="group-block">
            <div class="group-label">1. 选择要换出的原座位</div>
            <div class="chip-grid">
              <button
                v-for="s in movableOrderSeats"
                :key="s.placeId"
                type="button"
                class="seat-option"
                :class="{ 'is-active': fromPlaceId === s.placeId }"
                @click="fromPlaceId = s.placeId"
              >
                {{ formatSeat(s) }}
              </button>
            </div>
          </div>
          <div v-else-if="fromSeat" class="origin-banner">
            当前座位：<strong>{{ formatSeat(fromSeat) }}</strong>
            <span class="band-tag">{{
              showCfg?.bandNames?.[fromSeat.styleId] || fromSeat.styleId
            }}</span>
          </div>

          <div class="group-block">
            <div class="group-label">
              {{ movableOrderSeats.length > 1 ? "2. " : "" }}选择目标空闲座位（共
              {{ candidateSeats.length }} 个可选）
            </div>
            <van-empty
              v-if="!candidateSeats.length"
              description="当前同价位区暂无符合防孤座规则的空闲座位"
            />
            <div v-else class="chip-grid" data-testid="move-target-list">
              <button
                v-for="target in candidateSeats.slice(0, 60)"
                :key="target.placeId"
                type="button"
                class="seat-option"
                :class="{ 'is-active': toPlaceId === target.placeId }"
                data-testid="move-target-option"
                @click="toPlaceId = target.placeId"
              >
                {{ formatSeat(target) }}
              </button>
            </div>
          </div>
        </div>

        <div class="sheet-foot">
          <van-button
            type="primary"
            round
            block
            :disabled="!toPlaceId"
            :loading="submitting"
            data-testid="btn-confirm-move-seat"
            @click="confirmMove"
          >
            确认免费换座
          </van-button>
        </div>
      </template>
    </div>
  </van-popup>
</template>

<style scoped lang="less">
.move-sheet {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.sheet-head {
  padding: 14px 44px 10px 16px;
  border-bottom: 1px solid #f1f5f9;
}
.sheet-title {
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}
.sheet-sub {
  margin-top: 2px;
  font-size: 12px;
  color: #6b7280;
}
.sheet-center {
  padding: 32px 16px;
}
.sheet-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.origin-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 13px;
  color: #334155;
}
.band-tag {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: #eef2ff;
  color: #4f46e5;
  font-size: 11px;
  font-weight: 600;
}
.group-label {
  font-size: 12px;
  font-weight: 600;
  color: #4b5563;
  margin-bottom: 8px;
}
.chip-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.seat-option {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #1f2937;
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}
.seat-option.is-active {
  border-color: #ff3b5c;
  background: #fff1f2;
  color: #be123c;
  font-weight: 700;
}
.sheet-foot {
  padding: 10px 16px 14px;
  border-top: 1px solid #f1f5f9;
}
</style>
