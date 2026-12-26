<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Button as VanButton,
  Loading as VanLoading,
  Popup as VanPopup,
  Tag as VanTag,
  showToast,
} from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import { formatCents, minBandCents } from "../../domain/pricing";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();
const notesOpen = ref(false);
const importOpen = ref(false);
const importJsonText = ref("");

/**
 * 解析粘贴的 PC 导出快照 JSON 并导入为当前预览场次。
 */
async function handleImportPlan() {
  try {
    const res = await store.importCustomPlan(importJsonText.value);
    importOpen.value = false;
    importJsonText.value = "";
    showToast(`已导入 ${res.title}（${res.seatCount} 席）`);
    await router.replace(`/shows/${res.showId}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "导入失败");
  }
}

/**
 * 读取用户选择的本地 JSON 快照文件并填充到导入框。
 *
 * @param event 文件选择框 change 事件
 */
async function handleImportFile(event: Event) {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (!file) return;
  try {
    importJsonText.value = await file.text();
    await handleImportPlan();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "文件读取失败");
  } finally {
    if (input) input.value = "";
  }
}

const bandPreviews = computed(() => {
  const doc = store.document;
  const s = store.show;
  if (!doc || !s) return [];
  const palette = doc.presentation?.palette ?? [];
  return palette
    .map((b) => {
      const min = minBandCents(s, b.id);
      if (min === null) return null;
      return {
        id: b.id,
        name: s.bandNames?.[b.id] || b.id,
        color: b.color,
        minCents: min,
      };
    })
    .filter((x): x is { id: string; name: string; color: string; minCents: number } => !!x);
});

const seriesIdParam = computed(() =>
  typeof route.params.seriesId === "string" && route.params.seriesId
    ? route.params.seriesId
    : "",
);
const showIdParam = computed(() => String(route.params.showId || "demo-a"));

watch(
  [seriesIdParam, showIdParam, () => route.query.bundle, () => route.query.b] as const,
  async ([seriesId, id, bundle, shortId]) => {
    if (seriesId) {
      try {
        const entryShowId = await store.resolveSeriesEntry(seriesId);
        await router.replace(`/shows/${entryShowId}`);
      } catch {
        // Error state is surfaced via store.errorMessage
      }
      return;
    }
    let resolvedBundle = typeof bundle === "string" ? bundle : "";
    if (!resolvedBundle && typeof shortId === "string" && shortId.length > 0) {
      try {
        const resp = await fetch(`/__bundle?id=${encodeURIComponent(shortId)}`);
        if (resp.ok) {
          const data = (await resp.json()) as { bundle?: string };
          if (data.bundle) resolvedBundle = data.bundle;
        }
      } catch {
        // Fall through to default loadShow or toast
      }
    }
    if (resolvedBundle.length > 0) {
      try {
        const res = await store.importBundleFromParam(resolvedBundle);
        if (res?.overlapWarnings.length) {
          showToast(res.overlapWarnings[0]);
        }
        return;
      } catch (err) {
        showToast(err instanceof Error ? err.message : "快照链接解析失败");
      }
    }
    if (store.showId !== id || !store.show) {
      void store.loadShow(id);
    }
  },
  { immediate: true },
);

const priceRangeText = computed(() => {
  const s = store.show;
  if (!s) return "—";
  const allPrices: number[] = [];
  for (const bandLinks of Object.values(s.linksCents)) {
    for (const [tId, override] of Object.entries(bandLinks)) {
      const base = s.tickets.find((t) => t.id === tId)?.priceCents ?? 0;
      allPrices.push(override === null ? base : override);
    }
  }
  if (!allPrices.length) return "—";
  const positive = allPrices.filter((p) => p > 0);
  const pool = positive.length ? positive : allPrices;
  const min = Math.min(...pool);
  const max = Math.max(...pool);
  return min === max
    ? formatCents(min)
    : `${formatCents(min)} - ${formatCents(max)}`;
});

const selectedCity = ref<string>("");

watch(
  () => store.show,
  (s) => {
    if (s?.city) {
      selectedCity.value = s.city;
    } else if (!store.seriesCities.length) {
      selectedCity.value = "";
    }
  },
  { immediate: true },
);

const visibleShows = computed(() => {
  if (store.seriesCities.length > 1 && selectedCity.value) {
    return store.showsByCity.get(selectedCity.value) ?? store.shows;
  }
  return store.shows;
});

/**
 * 切换巡演城市，并自动切换到该城市的第一个场次。
 *
 * @param city 目标城市名称
 */
function selectCity(city: string) {
  selectedCity.value = city;
  const cityShows = store.showsByCity.get(city);
  if (cityShows?.length && !cityShows.some((s) => s.id === store.showId)) {
    switchDemoVenue(cityShows[0].id);
  }
}

/**
 * 切换演示场馆样本路由。
 *
 * @param targetShowId 目标演示场次 ID
 */
function switchDemoVenue(targetShowId: string) {
  void router.replace(`/shows/${targetShowId}`);
}

/**
 * 跳转到当前场次的选座购票页。
 */
function goSeats() {
  void router.push(`/shows/${showIdParam.value}/seats`);
}
</script>

<template>
  <div class="h5-page">
    <header class="detail-nav">
      <div class="nav-top">
        <div class="nav-left">
          <div class="nav-title">演出详情</div>
          <div class="nav-sub">EasyEvents 观众购票端</div>
        </div>
        <button
          type="button"
          class="orders-btn"
          data-testid="btn-nav-orders"
          @click="router.push('/orders')"
        >
          票夹
        </button>
      </div>
      <div class="nav-switch">
        <button
          type="button"
          class="mode-pill"
          :class="{ 'is-active': showIdParam.startsWith('demo-a') && showIdParam !== 'demo-arena' }"
          data-testid="switch-demo-a"
          @click="switchDemoVenue('demo-a')"
        >
          小剧院
        </button>
        <button
          type="button"
          class="mode-pill"
          :class="{ 'is-active': showIdParam === 'demo-live' }"
          data-testid="switch-demo-live"
          @click="switchDemoVenue('demo-live')"
        >
          Livehouse
        </button>
        <button
          type="button"
          class="mode-pill"
          :class="{ 'is-active': showIdParam.startsWith('demo-b') }"
          data-testid="switch-demo-b"
          @click="switchDemoVenue('demo-b')"
        >
          体育场
        </button>
        <button
          type="button"
          class="mode-pill"
          :class="{ 'is-active': showIdParam === 'demo-arena' }"
          data-testid="switch-demo-arena"
          @click="switchDemoVenue('demo-arena')"
        >
          万人馆
        </button>
        <button
          type="button"
          class="mode-pill"
          :class="{ 'is-active': showIdParam === 'pc-custom' }"
          data-testid="switch-pc-custom"
          @click="switchDemoVenue('pc-custom')"
        >
          PC设计图
        </button>
      </div>
    </header>

    <div v-if="store.loading && !store.show" class="center-loading">
      <van-loading size="28" vertical>正在加载演出信息...</van-loading>
    </div>

    <div v-else-if="store.errorMessage" class="center-loading">
      <p>{{ store.errorMessage }}</p>
      <van-button
        type="primary"
        round
        size="small"
        @click="seriesIdParam ? store.resolveSeriesEntry(seriesIdParam).then((id) => router.replace(`/shows/${id}`)) : store.loadShow(showIdParam)"
      >
        重试
      </van-button>
    </div>

    <div v-else-if="store.show" class="h5-scroll">
      <section
        class="hero"
        :class="{ 'is-stadium': store.show.mode === 'zone-first' }"
      >
        <div class="hero-row">
          <div class="poster">
            <span class="poster-badge">
              {{
                showIdParam === "demo-live"
                  ? "Livehouse"
                  : showIdParam === "demo-arena"
                    ? "万人体育馆"
                    : showIdParam === "pc-custom"
                      ? "PC 设计同步"
                      : store.show.mode === "direct"
                        ? "小剧院直选"
                        : "体育场看台"
              }}
            </span>
            <div class="poster-name">{{ store.show.title }}</div>
          </div>
          <div class="hero-meta">
            <h1 class="show-title">{{ store.show.title }}</h1>
            <div class="tag-row">
              <van-tag color="rgba(255,255,255,0.18)" text-color="#fff">
                {{ store.show.mode === "direct" ? "直接选座" : "先看台后选座" }}
              </van-tag>
              <van-tag color="rgba(255,255,255,0.18)" text-color="#fff">
                实名电子票
              </van-tag>
            </div>
            <div class="price-range tnum">{{ priceRangeText }}</div>
          </div>
        </div>
      </section>

      <div class="service-strip">
        <span>✓ 支持在线选座</span>
        <span>✓ 实名电子票</span>
        <span>✓ 演出前48h条件退</span>
      </div>

      <section v-if="bandPreviews.length" class="card">
        <div class="card-head">
          <span>票档价格一览</span>
          <span class="card-tip">含优待/公益联动价</span>
        </div>
        <div class="band-grid">
          <div v-for="b in bandPreviews" :key="b.id" class="band-pill">
            <span class="band-dot" :style="{ background: b.color }" />
            <span class="band-name">{{ b.name }}</span>
            <span class="band-price tnum">{{ formatCents(b.minCents) }} 起</span>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <span>{{ store.seriesCities.length > 1 ? "选择城市与场次" : "选择场次" }}</span>
          <span class="card-tip">{{ store.show.city ? `${store.show.city} · ` : "" }}{{ store.show.name }}</span>
        </div>
        <div
          v-if="store.seriesCities.length > 1"
          class="city-tabs"
          data-testid="series-city-tabs"
        >
          <button
            v-for="city in store.seriesCities"
            :key="city"
            type="button"
            class="city-tab"
            :class="{ 'is-active': city === selectedCity }"
            :data-testid="`city-tab-${city}`"
            @click="selectCity(city)"
          >
            {{ city }}站
          </button>
        </div>
        <div class="session-list">
          <button
            v-for="s in visibleShows"
            :key="s.id"
            type="button"
            class="session-btn"
            :class="{ 'is-active': s.id === store.showId }"
            :data-testid="`session-btn-${s.id}`"
            @click="switchDemoVenue(s.id)"
          >
            <div>
              <div class="s-name">{{ s.name }}</div>
              <div class="s-venue">{{ s.venueName }}</div>
            </div>
            <span class="s-status">{{ s.statusLabel }}</span>
          </button>
        </div>
      </section>

      <section class="card">
        <div class="card-head">场馆与购票须知</div>
        <div class="info-row">
          <span class="info-k">场馆</span>
          <span class="info-v">{{ store.show.venueName }}</span>
        </div>
        <div class="info-row">
          <span class="info-k">地址</span>
          <span class="info-v">{{ store.show.address }}</span>
        </div>
        <div class="info-row">
          <span class="info-k">限购</span>
          <span class="info-v">
            每单最多 {{ store.show.limit ?? 6 }} 张；支持跨楼层选座与模拟锁座倒计时。
          </span>
        </div>
        <button
          type="button"
          class="notes-trigger"
          data-testid="btn-open-notes"
          @click="notesOpen = true"
        >
          <span>查看完整《购票须知与退改规则》</span>
          <span>›</span>
        </button>
        <button
          v-if="store.api.mode === 'mock'"
          type="button"
          class="notes-trigger"
          style="color: #4f46e5"
          data-testid="btn-open-import"
          @click="importOpen = true"
        >
          <span>导入自定义 PC 场馆 Plan JSON</span>
          <span>›</span>
        </button>
      </section>
      <div style="height: 88px" />
    </div>

    <van-popup
      v-model:show="notesOpen"
      position="bottom"
      round
      safe-area-inset-bottom
      :style="{ maxHeight: '72%' }"
    >
      <div class="notes-sheet">
        <div class="notes-head">
          <span>购票须知与服务协议</span>
          <button type="button" class="notes-close" @click="notesOpen = false">✕</button>
        </div>
        <div class="notes-body">
          <div class="note-item">
            <strong>1. 退换政策</strong>
            <p>本演出为本地模拟演示。商业票务通常支持开演前 48 小时按阶梯手续费退票，开演前 24 小时内不支持退换。</p>
          </div>
          <div class="note-item">
            <strong>2. 儿童及优待票政策</strong>
            <p>1.2 米以上儿童凭票入场，1.2 米以下儿童谢绝入场（亲子/儿童专场除外）。学生优待票需核验本人有效学生证。</p>
          </div>
          <div class="note-item">
            <strong>3. 实名制与限购</strong>
            <p>每笔订单限购 {{ store.show?.limit ?? 6 }} 张，一证一票。轮椅无障碍席位需与陪同席位 1:1 配对购买。</p>
          </div>
          <div class="note-item">
            <strong>4. 入场凭证</strong>
            <p>开演前凭观演人身份证原件及模拟电子票二维码核验入场。</p>
          </div>
        </div>
      </div>
    </van-popup>

    <van-popup
      v-model:show="importOpen"
      position="bottom"
      round
      safe-area-inset-bottom
    >
      <div class="notes-sheet">
        <div class="notes-head">
          <span>导入 PC 场馆 Plan JSON</span>
          <button type="button" class="notes-close" @click="importOpen = false">✕</button>
        </div>
        <div class="notes-body">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; gap: 8px">
            <span style="font-size: 12px; color: #64748b">支持粘贴 JSON 或直接上传 PC 导出的 .json 文件</span>
            <label
              style="font-size: 12px; color: #4f46e5; font-weight: 600; padding: 4px 10px; border: 1px solid #c7d2fe; background: #eef2ff; border-radius: 999px; cursor: pointer; flex-shrink: 0"
            >
              选择文件
              <input
                type="file"
                accept=".json,application/json"
                style="display: none"
                @change="handleImportFile"
              />
            </label>
          </div>
          <textarea
            v-model="importJsonText"
            class="import-textarea"
            rows="6"
            placeholder="在此粘贴 PC 座位设计器导出的 Plan v1 JSON..."
            data-testid="import-json-input"
          />
          <van-button
            type="primary"
            round
            block
            data-testid="btn-confirm-import"
            @click="handleImportPlan"
          >
            校验并载入 H5 选座
          </van-button>
        </div>
      </div>
    </van-popup>

    <footer class="bottom-cta safe-bottom">
      <div class="cta-wrap">
        <van-button
          type="primary"
          round
          block
          size="large"
          data-testid="btn-enter-seats"
          @click="goSeats"
        >
          立即选座购票
        </van-button>
      </div>
    </footer>
  </div>
</template>

<style scoped lang="less">
.detail-nav {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 14px 8px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.nav-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.orders-btn {
  border: 1px solid #e5e7eb;
  background: #f8fafc;
  color: #334155;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.nav-title {
  font-size: 16px;
  font-weight: 700;
}

.nav-sub {
  font-size: 11px;
  color: #6b7280;
}

.nav-switch {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 2px;
}

.nav-switch::-webkit-scrollbar {
  display: none;
}

.mode-pill {
  flex-shrink: 0;
  white-space: nowrap;
  border: 1px solid #e5e7eb;
  background: #f8fafc;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  color: #4b5563;
  cursor: pointer;
}

.mode-pill.is-active {
  background: #ffffff;
  color: #111827;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.center-loading {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
}

.hero {
  padding: 18px 16px 20px;
  background: linear-gradient(135deg, #1f1c3b 0%, #312e81 55%, #831843 100%);
  color: #ffffff;
}

.hero.is-stadium {
  background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 55%, #be123c 100%);
}

.hero-row {
  display: flex;
  gap: 14px;
}

.poster {
  width: 92px;
  height: 122px;
  border-radius: 10px;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.24);
  padding: 9px 8px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.poster-badge {
  align-self: flex-start;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #ff3b5c;
  font-weight: 600;
}

.poster-name {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.25;
}

.hero-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.show-title {
  margin: 0 0 6px;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
}

.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.price-range {
  font-size: 18px;
  font-weight: 700;
  color: #ffd1dc;
}

.card {
  margin: 10px 12px 0;
  padding: 14px;
  background: #ffffff;
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(17, 24, 39, 0.05);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 10px;
}

.card-tip {
  font-size: 12px;
  font-weight: 400;
  color: #6b7280;
}

.city-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.city-tab {
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid #e5e7eb;
  background: #f8fafc;
  color: #374151;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.city-tab.is-active {
  border-color: #ff3b5c;
  background: #ff3b5c;
  color: #ffffff;
}

.session-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.session-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 12px;
  border-radius: 10px;
  border: 1.5px solid #e5e7eb;
  background: #ffffff;
  text-align: left;
  cursor: pointer;
}

.session-btn.is-active {
  border-color: #ff3b5c;
  background: #fff0f3;
}

.s-name {
  font-weight: 600;
  font-size: 13px;
}

.s-venue {
  font-size: 11px;
  color: #6b7280;
  margin-top: 2px;
}

.s-status {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #047857;
  font-weight: 600;
}

.info-row {
  display: flex;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid #f1f5f9;
  font-size: 13px;
}

.info-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.info-k {
  width: 48px;
  flex-shrink: 0;
  color: #9ca3af;
}

.info-v {
  flex: 1;
}

.bottom-cta {
  flex-shrink: 0;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
}

.cta-wrap {
  padding: 10px 14px;
}

.service-strip {
  display: flex;
  align-items: center;
  justify-content: space-around;
  padding: 9px 12px;
  background: #ffffff;
  border-bottom: 1px solid #f1f5f9;
  font-size: 11px;
  color: #4b5563;
}

.band-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.band-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 12px;
}

.band-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.band-price {
  font-weight: 600;
}

.notes-trigger {
  width: 100%;
  margin-top: 8px;
  padding: 10px 0 2px;
  border: none;
  border-top: 1px solid #f1f5f9;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: #ff3b5c;
  cursor: pointer;
}

.notes-sheet {
  padding-bottom: 16px;
}

.notes-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px;
  border-bottom: 1px solid #f1f5f9;
  font-size: 15px;
  font-weight: 700;
}

.notes-close {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: none;
  background: #f0f2f5;
  cursor: pointer;
}

.notes-body {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.note-item strong {
  font-size: 13px;
  color: #111827;
}

.note-item p {
  margin: 4px 0 0;
  font-size: 12px;
  color: #4b5563;
  line-height: 1.5;
}

.import-textarea {
  width: 100%;
  border: 1px solid #d1d5db;
  border-radius: 10px;
  padding: 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  resize: vertical;
}
</style>
