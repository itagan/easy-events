<script setup lang="ts">
import type { PreflightCardEmits, PreflightCardProps } from "./type";

/** 组件外部传入属性 */
defineProps<PreflightCardProps>();

/** 组件对外派发事件 */
const emit = defineEmits<PreflightCardEmits>();
</script>

<template>
  <div class="preflight-card" data-testid="preflight-card">
    <div class="preflight-title">开票前体检</div>
    <div class="preflight-grid">
      <div><small>总容量</small><strong>{{ preflight.total }}</strong></div>
      <div><small>可售席位</small><strong>{{ preflight.sellable }}</strong></div>
      <div>
        <small>未关联票种</small>
        <strong :class="{ 'is-warn': preflight.unlinked > 0 }">{{ preflight.unlinked }}</strong>
      </div>
    </div>
    <div class="preflight-rev">
      <span>预估最高票房</span>
      <strong>¥{{ preflight.maxRevenue.toLocaleString("zh-CN") }}</strong>
    </div>
    <p v-if="preflight.disabled && preflight.disabled > 0" class="preflight-tip is-muted">
      含 {{ preflight.disabled }} 个物理禁用席位，已从可售席位与预估票房中扣除。
    </p>
    <p v-if="preflight.unlinked > 0" class="preflight-tip">
      有 {{ preflight.unlinked }} 个席位未关联票种，观众端将显示为不可选。
    </p>
    <div
      v-if="preflight.blockingCount || preflight.warningCount"
      class="preflight-findings"
      data-testid="preflight-findings-summary"
    >
      <span v-if="preflight.blockingCount" class="pf-badge is-error">
        阻塞 {{ preflight.blockingCount }}
      </span>
      <span v-if="preflight.warningCount" class="pf-badge is-warn">
        提示 {{ preflight.warningCount }}
      </span>
      <ul>
        <li
          v-for="(item, idx) in preflight.previewFindings"
          :key="idx"
          :class="{ 'is-error': item.blocking }"
        >
          {{ item.message }}
        </li>
      </ul>
      <button
        v-if="preflight.totalFindings > 3"
        type="button"
        class="pf-more-btn"
        @click="emit('update:showAllFindings', !showAllFindings)"
      >
        {{
          showAllFindings
            ? "收起部分提示"
            : `查看全部 ${preflight.totalFindings} 项`
        }}
      </button>
    </div>
  </div>
</template>

<style scoped lang="less">
.preflight-card {
  margin-bottom: 16px;
  padding: 12px;
  border-radius: 10px;
  background: #f5f9f8;
  border: 1px solid #d9e5e3;
}

.preflight-title {
  font-size: 13px;
  font-weight: 600;
  color: #193c40;
  margin-bottom: 8px;
}

.preflight-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 8px;

  > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  small {
    font-size: 11px;
    color: #536966;
  }

  strong {
    font-size: 16px;
    color: #193c40;

    &.is-warn {
      color: #b45309;
    }
  }
}

.preflight-rev {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 8px;
  border-top: 1px dashed #cfdddb;
  font-size: 12px;
  color: #536966;

  strong {
    font-size: 14px;
    color: #0f766e;
  }
}

.preflight-tip {
  margin: 6px 0 0;
  font-size: 12px;
  color: #b45309;

  &.is-muted {
    color: #536966;
  }
}

.preflight-findings {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #cfdddb;
  font-size: 12px;

  ul {
    margin: 6px 0 0;
    padding-left: 16px;
    color: #536966;
  }

  li.is-error {
    color: #b91c1c;
    font-weight: 500;
  }
}

.pf-badge {
  display: inline-block;
  margin-right: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;

  &.is-error {
    background: #fee2e2;
    color: #b91c1c;
  }

  &.is-warn {
    background: #fef3c7;
    color: #b45309;
  }
}
</style>
