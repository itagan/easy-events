<script setup lang="ts">
import type { SeatsHeaderEmits, SeatsHeaderProps } from "./type";

/** 组件外部传入属性 */
defineProps<SeatsHeaderProps>();
/** 组件对外派发事件 */
const emit = defineEmits<SeatsHeaderEmits>();
</script>

<template>
  <header class="seats-nav">
    <button
      type="button"
      class="nav-icon-btn"
      aria-label="返回"
      @click="emit('back')"
    >
      ←
    </button>
    <div class="nav-center">
      <div class="nav-title">{{ title }}</div>
      <div class="nav-sub">
        <span class="nav-sub-name">{{ sessionName }}</span>
        <span
          class="live-badge"
          :class="{ 'is-live': sseConnected && !isOffline }"
          data-testid="live-sync-status"
        >
          <i class="live-dot" />
          {{ isOffline ? "离线" : sseConnected ? "实时" : "同步中" }}
        </span>
      </div>
    </div>
    <div class="nav-right">
      <button
        v-if="canSimClaim"
        type="button"
        class="pill-btn is-warn"
        data-testid="btn-sim-claim"
        @click="emit('simClaim')"
      >
        模拟被抢
      </button>
      <button
        type="button"
        class="pill-btn"
        data-testid="btn-switch-session"
        @click="emit('switchSession')"
      >
        切场
      </button>
      <button
        type="button"
        class="pill-btn"
        data-testid="btn-toggle-list"
        @click="emit('toggleListMode')"
      >
        {{ fallbackListMode ? "图面" : "列表" }}
      </button>
    </div>
  </header>
</template>

<style scoped lang="less">
.seats-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 50px;
  padding: 6px 8px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.nav-icon-btn {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 50%;
  border: none;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
}

.nav-center {
  flex: 1;
  min-width: 0;
}

.nav-title {
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-sub {
  font-size: 11px;
  color: #6b7280;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}

.nav-sub-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.live-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  color: #b45309;
  background: #fffbeb;
  border: 1px solid #fde68a;
  padding: 0 5px;
  border-radius: 999px;
  line-height: 15px;
  white-space: nowrap;
  flex-shrink: 0;
}

.live-badge.is-live {
  color: #047857;
  background: #ecfdf5;
  border-color: #a7f3d0;
}

.live-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.nav-right {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.pill-btn {
  min-height: 30px;
  padding: 0 8px;
  border-radius: 999px;
  border: none;
  background: #f0f2f5;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
}

.pill-btn.is-warn {
  background: #fffbeb;
  color: #b45309;
  border: 1px solid #fde68a;
}
</style>
