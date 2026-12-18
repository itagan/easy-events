<script setup lang="ts">
import { computed, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Button as VanButton,
  Loading as VanLoading,
  Tag as VanTag,
} from "vant";
import { useBuyerStore } from "../session/useBuyer";
import { formatCents } from "../domain/pricing";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

const showIdParam = computed(() => String(route.params.showId || "demo-a"));

watch(
  showIdParam,
  (id) => {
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
  const min = Math.min(...allPrices);
  const max = Math.max(...allPrices);
  return min === max
    ? formatCents(min)
    : `${formatCents(min)} - ${formatCents(max)}`;
});

function switchDemoVenue(targetShowId: string) {
  void router.replace(`/shows/${targetShowId}`);
}

function goSeats() {
  void router.push(`/shows/${showIdParam.value}/seats`);
}
</script>

<template>
  <div class="h5-page">
    <header class="detail-nav">
      <div class="nav-left">
        <div class="nav-title">演出详情</div>
        <div class="nav-sub">EasyEvents 观众购票端</div>
      </div>
      <div class="nav-switch">
        <button
          type="button"
          class="mode-pill"
          :class="{ 'is-active': showIdParam.startsWith('demo-a') }"
          data-testid="switch-demo-a"
          @click="switchDemoVenue('demo-a')"
        >
          小剧院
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
      </div>
    </header>

    <div v-if="store.loading && !store.show" class="center-loading">
      <van-loading size="28" vertical>正在加载演出信息...</van-loading>
    </div>

    <div v-else-if="store.errorMessage" class="center-loading">
      <p>{{ store.errorMessage }}</p>
      <van-button type="primary" round size="small" @click="store.loadShow(showIdParam)">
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
              {{ store.show.mode === "direct" ? "小剧院直选" : "体育场看台" }}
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

      <section class="card">
        <div class="card-head">
          <span>选择场次</span>
          <span class="card-tip">{{ store.show.name }}</span>
        </div>
        <div class="session-list">
          <button
            v-for="s in store.shows"
            :key="s.id"
            type="button"
            class="session-btn"
            :class="{ 'is-active': s.id === store.showId }"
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
      </section>
      <div style="height: 16px" />
    </div>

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

<style scoped>
.detail-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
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
  gap: 4px;
  background: #f0f2f5;
  padding: 3px;
  border-radius: 999px;
}

.mode-pill {
  border: none;
  background: transparent;
  padding: 5px 11px;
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
</style>
