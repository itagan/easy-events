<script setup lang="ts">
import { computed, ref, watch } from "vue";
import QRCode from "qrcode";
import {
  ElAlert,
  ElButton,
  ElDialog,
  ElInput,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { DEFAULT_H5_ORIGIN } from "../../tickets/h5-bundle";
import PreflightList from "../../tickets/PreflightList/PreflightList.vue";
import type { H5ExportDialogEmits, H5ExportDialogProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<H5ExportDialogProps>();
/** 组件对外派发事件 */
const emit = defineEmits<H5ExportDialogEmits>();

const qrDataUrl = ref("");
const qrShortUrl = ref("");
const qrError = ref("");
const isLoopbackOrigin = computed(() =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(props.origin.trim()),
);

/**
 * 将过长的 H5 预览链接压缩为适合二维码扫码的短码 URL（后端不可用时回退完整 URL）。
 *
 * @param fullUrl 完整带 `bundle` 参数的 H5 预览地址
 * @returns 用于生成二维码的目标 URL
 */
async function resolveQrTargetUrl(fullUrl: string): Promise<string> {
  const hashIdx = fullUrl.indexOf("#");
  const queryMatch = fullUrl.match(/[?&]bundle=([^&]+)/);
  if (hashIdx > 0 && queryMatch) {
    const baseOrigin = fullUrl.slice(0, hashIdx).replace(/\/$/, "");
    const routePath = fullUrl.slice(hashIdx).split("?")[0];
    try {
      const resp = await fetch(`${baseOrigin}/__bundle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: decodeURIComponent(queryMatch[1]) }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { id?: string };
        if (data.id) {
          return `${baseOrigin}/${routePath}?b=${encodeURIComponent(data.id)}`;
        }
      }
    } catch {
      // Fallback to full URL when dev relay is unavailable
    }
  }
  return fullUrl;
}

watch(
  () => props.url,
  async (url) => {
    qrDataUrl.value = "";
    qrShortUrl.value = "";
    qrError.value = "";
    if (!url) return;
    const qrTarget = await resolveQrTargetUrl(url);
    if (qrTarget !== url) qrShortUrl.value = qrTarget;
    try {
      qrDataUrl.value = await QRCode.toDataURL(qrTarget, {
        errorCorrectionLevel: qrTarget.length < 200 ? "M" : "L",
        margin: 3,
        width: 360,
      });
    } catch {
      qrError.value = `链接体积超出二维码容量上限（${(url.length / 1024).toFixed(1)} KB > 2.9 KB），请复制链接或下载 JSON 导入 H5`;
    }
  },
  { immediate: true },
);

/**
 * 切换关联场次后同步索引并触发重新构建。
 *
 * @param value 选中的场次索引
 */
function handleShowChange(value: number): void {
  emit("update:showIndex", value);
  emit("rebuild");
}

/**
 * 修改 H5 预览目标页面后重新生成直达链接。
 *
 * @param value 目标页面标识
 */
function handleTargetChange(value: "seats" | "detail"): void {
  emit("update:target", value);
  emit("rebuild");
}
</script>

<template>
  <ElDialog
    :model-value="modelValue"
    class="editor-dialog"
    align-center
    title="导出到 H5 观众选座端"
    width="600px"
    append-to-body
    @update:model-value="(v) => emit('update:modelValue', v)"
  >
    <div class="export-body">
      <div v-if="stats" class="stats-grid">
        <div>
          <div class="stat-label">楼层 / 区域</div>
          <div class="stat-value">{{ stats.floors }}</div>
        </div>
        <div>
          <div class="stat-label">固定座席</div>
          <div class="stat-value">{{ stats.seatCount.toLocaleString() }}</div>
        </div>
        <div>
          <div class="stat-label">站立区容量</div>
          <div class="stat-value">
            {{ stats.standingCapacity.toLocaleString() }}
            <span v-if="stats.standingZones" class="stat-sub">
              ({{ stats.standingZones }}区)
            </span>
          </div>
        </div>
        <div>
          <div class="stat-label">推荐 H5 模式</div>
          <div class="stat-mode">
            {{ stats.recommendedMode === "zone-first" ? "看台导览优先" : "直选座位" }}
          </div>
        </div>
      </div>

      <PreflightList :findings="findings" @locate="(f) => emit('locate', f)" />

      <ElAlert
        v-for="(w, idx) in warnings"
        :key="idx"
        type="warning"
        :closable="false"
        :title="w"
      />

      <div class="field-row">
        <span class="field-label">关联场次规则</span>
        <ElSelect
          aria-label="关联场次规则"
          data-testid="h5-show-select"
          :model-value="showIndex"
          style="flex: 1"
          @change="handleShowChange"
        >
          <ElOption
            v-for="(s, idx) in shows"
            :key="s.id"
            :value="idx"
            :label="`${s.name}（${s.tickets.map((t) => t.name).join(' / ')}）`"
          />
        </ElSelect>
      </div>

      <div class="field-row">
        <span class="field-label">H5 预览地址</span>
        <ElInput
          :model-value="origin"
          :placeholder="DEFAULT_H5_ORIGIN"
          style="flex: 1"
          @update:model-value="(v) => emit('update:origin', v)"
          @change="() => emit('rebuild')"
        />
        <ElSelect
          :model-value="target"
          style="width: 120px"
          @change="handleTargetChange"
        >
          <ElOption value="seats" label="直达选座页" />
          <ElOption value="detail" label="演出详情页" />
        </ElSelect>
      </div>

      <template v-if="url">
        <div>
          <div class="section-head">
            <span>H5 直达试选链接（含压缩后的完整 Plan + Show 快照）：</span>
            <span v-if="sizeText" class="size-text">{{ sizeText }}</span>
          </div>
          <div class="field-row">
            <ElInput
              :model-value="url"
              readonly
              data-testid="h5-export-url"
              style="flex: 1"
            />
            <ElButton size="small" @click="emit('copy', qrShortUrl || url, '试选链接')">
              复制链接
            </ElButton>
            <a
              :href="url"
              target="_blank"
              rel="noopener"
              class="el-button el-button--primary el-button--small open-link"
            >
              在 H5 打开
            </a>
          </div>
          <div class="qr-card" data-testid="h5-export-qr">
            <img
              v-if="qrDataUrl"
              :src="qrDataUrl"
              alt="H5 试选二维码"
              class="qr-img"
            />
            <div class="qr-info">
              <div class="qr-title">手机扫码实机验证</div>
              <p v-if="qrError" class="qr-warn">{{ qrError }}</p>
              <template v-else>
                <p class="qr-desc">
                  使用手机相机或微信扫描左侧二维码，即可直接打开当前场馆的 H5 选座页面。
                </p>
                <p v-if="qrShortUrl" class="qr-short">
                  已启用局域网短码（{{ qrShortUrl }}）
                </p>
                <p v-if="isLoopbackOrigin" class="qr-warn">
                  当前「H5 预览地址」为本机回环地址，手机扫码前请先改为本机局域网 IP（例如 http://&lt;局域网IP&gt;:5181）。
                </p>
              </template>
            </div>
          </div>
        </div>

        <div>
          <div class="section-head">
            <span>完整快照 JSON（可粘贴到 H5 导入弹窗或下载存档）：</span>
            <div class="btn-group">
              <ElButton size="small" @click="emit('download')">
                下载 JSON
              </ElButton>
              <ElButton size="small" @click="emit('copy', json, 'JSON 快照')">
                复制 JSON
              </ElButton>
            </div>
          </div>
          <ElInput
            type="textarea"
            :model-value="json"
            readonly
            :rows="6"
            data-testid="h5-export-json"
            class="json-area"
          />
        </div>
      </template>

      <div v-if="copiedText" class="copied-tip">{{ copiedText }}</div>
    </div>
  </ElDialog>
</template>

<style scoped lang="less">
.export-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  font-size: 12px;
}

.stat-label {
  color: #64748b;
}

.stat-value {
  font-size: 16px;
  font-weight: 700;
  color: #0f172a;
}

.stat-sub {
  font-size: 11px;
  font-weight: 400;
  color: #64748b;
}

.stat-mode {
  font-size: 13px;
  font-weight: 700;
  color: #4f46e5;
  margin-top: 2px;
}

.field-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.field-label {
  font-size: 13px;
  color: #4b5563;
  width: 88px;
  flex-shrink: 0;
}

.section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: #6b7280;
  margin-bottom: 4px;
}

.size-text {
  color: #475569;
  font-variant-numeric: tabular-nums;
}

.btn-group {
  display: flex;
  gap: 6px;
}

.open-link {
  text-decoration: none;
}

.json-area {
  font-family: monospace;
  font-size: 11px;
}

.copied-tip {
  font-size: 12px;
  color: #10b981;
}

.qr-card {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
}

.qr-img {
  width: 176px;
  height: 176px;
  flex-shrink: 0;
  border-radius: 6px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  image-rendering: pixelated;
}

.qr-short {
  margin: 0;
  color: #059669;
  font-size: 11px;
  word-break: break-all;
}

.qr-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.qr-title {
  font-weight: 600;
  color: #0f172a;
}

.qr-desc {
  margin: 0;
  color: #475569;
  line-height: 1.5;
}

.qr-warn {
  margin: 0;
  color: #b45309;
  line-height: 1.5;
}
</style>
