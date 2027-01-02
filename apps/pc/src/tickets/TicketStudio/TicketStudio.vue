<script setup lang="ts">
import {
  ElCheckbox,
  ElDatePicker,
  ElDialog,
  ElInput,
  ElInputNumber,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/date-picker/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { confirmAction } from "../../utils/confirm";
import {
  useData,
  type ApplyVersionReport,
  type PlanState,
  type PlanVersionInfo,
  type ShowRecord,
  type ShowWorkspace,
} from "../../data";
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { Plus, ArrowLeft, Armchair, Save, CalendarRange } from "@lucide/vue";
import { type Plan } from "@itagan/venue-engine";
import { uid } from "@itagan/venue-engine/layout";
import { clone, validate } from "@itagan/venue-engine/core";
import GroupSales from "../GroupSales/GroupSales.vue";
import Buyer from "../Buyer/Buyer.vue";
import PreflightCard from "./components/PreflightCard/PreflightCard.vue";
import BoxOfficeSettings from "./components/BoxOfficeSettings/BoxOfficeSettings.vue";
import TicketTypesSection from "./components/TicketTypesSection/TicketTypesSection.vue";
import BandMappingList from "./components/BandMappingList/BandMappingList.vue";
import BatchScheduleDialog from "./components/BatchScheduleDialog/BatchScheduleDialog.vue";
import type { BatchScheduleDraftItem } from "./components/BatchScheduleDialog/type";
import {
  officeShow,
  type Show,
  inventory,
  priceOptions,
  validateShow,
  money,
} from "../sales";
import Control from "../Control/Control.vue";
import { inspectShow } from "../preflight";

const api = useData();
const remote = api.mode === "http";

const props = defineProps<{
  plan: Plan;
  workspace: ShowWorkspace;
  publishVersion: (
    label?: string,
  ) => Promise<{ state: PlanState; version: PlanVersionInfo }>;
}>();
const emit = defineEmits<{ (e: "close"): void }>();

const counter = ref(false);
const control = ref(false),
  preferred = ref("");

const saving = ref(false);
const saveError = ref("");
const planState = ref<PlanState>(clone(props.workspace.planState));
const records = ref<ShowRecord[]>(clone(props.workspace.shows));
const savedRecords = ref<ShowRecord[]>(
  props.workspace.shows.some((s) => s.persisted)
    ? clone(props.workspace.shows)
    : [],
);
const dryRunReport = ref<ApplyVersionReport | null>(null);
const index = ref(0),
  preview = ref(false),
  batchOpen = ref(false),
  message = ref("");
const buyer = ref<InstanceType<typeof Buyer>>();

/**
 * 切换到指定索引的场次配置。
 */
function switchShow(next: number) {
  changeShow(next);
}

/**
 * 在切换场次前处理未保存试选确认。
 */
async function changeShow(next: number) {
  if (next === index.value) return;
  if (
    preview.value &&
    buyer.value?.total &&
    !(await confirmAction("切换场次会清空试选票座，确定切换？"))
  ) {
    return;
  }
  index.value = next;
  dryRunReport.value = null;
  message.value = "";
}

// 售控与现场售票操作已持久化的场次生效快照，不受未保存表单修改干扰。
const source = computed(() =>
  control.value || counter.value ? savedRecords.value : records.value,
);
const schedule = computed(() => {
  const dates = new Map<string, { index: number; time: string }[]>();
  source.value
    .map(({ show }, index) => ({ show, index }))
    .filter(({ show }) => show.startsAt && (!counter.value || show.office))
    .sort((a, b) => a.show.startsAt!.localeCompare(b.show.startsAt!))
    .forEach(({ show, index }) => {
      const [day, time] = show.startsAt!.split("T");
      if (!dates.has(day)) dates.set(day, []);
      dates.get(day)!.push({ index, time });
    });
  return dates;
});
const more = ref(false);
const day = computed(() => show.value.startsAt?.split("T")[0] ?? "");
const days = computed(() =>
  [...schedule.value.keys()].filter(
    (d, n) => more.value || n < 7 || d === day.value,
  ),
);
const binding = computed(() => source.value[index.value]);
const shared = computed(
  () =>
    !!savedRecords.value[index.value] &&
    JSON.stringify(savedRecords.value[index.value]) ===
      JSON.stringify(binding.value),
);
const show = computed(() => binding.value.show);
const map = computed(() => binding.value.map);

/**
 * 将场次列表序列化为稳定 JSON 字符串，用于脏数据检测。
 */
function serializeRecords(list: readonly ShowRecord[]): string {
  return JSON.stringify(
    list.map((b) => ({
      planVersion: b.planVersion,
      status: b.status,
      show: {
        ...b.show,
        preventSingles: !!b.show.preventSingles,
        requireRealName: !!b.show.requireRealName,
      },
    })),
  );
}
const saved = ref(serializeRecords(records.value));
const dirty = computed(() => saved.value !== serializeRecords(records.value));
const showAllFindings = ref(false);

/** 当前设计器草稿与本场生效座位图版本之间是否存在差异 */
const stale = computed(
  () => JSON.stringify(props.plan) !== JSON.stringify(map.value),
);

/**
 * 统计物理席位与站区容量（同时分离物理禁用席位数量，避免高估可售席位与预估票房）。
 */
const stats = computed(() => {
  const counts: Record<string, number> = {},
    standing: Record<string, number> = {},
    disabledCounts: Record<string, number> = {};
  let disabledTotal = 0;
  for (const p of inventory(map.value)) {
    const group = p.standing ? standing : counts;
    group[p.band] = (group[p.band] || 0) + p.capacity;
    if (p.disabled) {
      disabledCounts[p.band] = (disabledCounts[p.band] || 0) + p.capacity;
      disabledTotal += p.capacity;
    }
  }
  return { counts, standing, disabledCounts, disabledTotal };
});
const unlinked = computed(() =>
  map.value.bands.reduce(
    (sum, b) =>
      sum +
      (priceOptions(show.value, b.id).length
        ? 0
        : Math.max(
            0,
            (stats.value.counts[b.id] || 0) +
              (stats.value.standing[b.id] || 0) -
              (stats.value.disabledCounts[b.id] || 0),
          )),
    0,
  ),
);
const preflight = computed(() => {
  let total = 0;
  let maxRevenue = 0;
  for (const b of map.value.bands) {
    const cap =
      (stats.value.counts[b.id] || 0) + (stats.value.standing[b.id] || 0);
    const sellableCap = Math.max(
      0,
      cap - (stats.value.disabledCounts[b.id] || 0),
    );
    total += cap;
    const opts = priceOptions(show.value, b.id);
    if (opts.length) {
      const top = Math.max(...opts.map((o) => o.price));
      maxRevenue += sellableCap * top;
    }
  }
  const findings = inspectShow(map.value, show.value, {
    minClearanceMeters: 0.6,
  });
  const blockingFindings = findings.filter((f) => f.blocking);
  const warningFindings = findings.filter((f) => !f.blocking);
  const allFindings = [...blockingFindings, ...warningFindings];
  return {
    total,
    disabled: stats.value.disabledTotal,
    sellable: Math.max(0, total - stats.value.disabledTotal - unlinked.value),
    unlinked: unlinked.value,
    maxRevenue,
    blockingCount: blockingFindings.length,
    warningCount: warningFindings.length,
    totalFindings: allFindings.length,
    previewFindings: showAllFindings.value
      ? allFindings
      : allFindings.slice(0, 3),
  };
});
const mapError = computed(() => validate(map.value));
const issue = computed(
  () => validateShow(show.value, map.value) || mapError.value,
);

/** 记录本次工作台会话已定版的最新草稿快照，防止预检定版后再点同步重复跳号（如 v2 -> v3） */
const lastPublishedPlanJson = ref<string | null>(
  planState.value.latestVersionNo > 0 &&
    planState.value.latestVersionNo === binding.value.planVersion
    ? JSON.stringify(map.value)
    : null,
);

/**
 * 确保当前编辑器草稿已定版为不可变版本；若与最近一次定版内容完全一致则直接复用原版本号。
 */
async function ensureLatestVersion(label: string): Promise<number> {
  const currentDraftJson = JSON.stringify(props.plan);
  let targetVersionNo = planState.value.latestVersionNo;
  const needsPublish =
    targetVersionNo === 0 ||
    (stale.value && currentDraftJson !== lastPublishedPlanJson.value);
  if (needsPublish) {
    const published = await props.publishVersion(label);
    planState.value = published.state;
    targetVersionNo = published.version.versionNo;
    lastPublishedPlanJson.value = currentDraftJson;
  }
  return targetVersionNo;
}

/**
 * 将设计器当前草稿定版为新版本（若与最新版本不同）并应用到当前场次（含服务端/Mock 占用门禁校验）。
 */
async function sync() {
  if (saving.value) return;
  saving.value = true;
  saveError.value = "";
  dryRunReport.value = null;
  try {
    // 1. 若尚未定版或当前编辑器草稿有新改动，先在设计域生成不可变新版本（复用预检已定版版本）
    const targetVersionNo = await ensureLatestVersion("场次同步定版");

    const current = records.value[index.value];
    if (!current.persisted) {
      // 尚未落盘的新场次直接切换绑定指针与快照
      current.planVersion = targetVersionNo;
      current.map = clone(props.plan);
      const links = current.show.links;
      current.show.links = Object.fromEntries(
        props.plan.bands.map((b) => [b.id, links[b.id] || {}]),
      );
      message.value = `已绑定座位图版本 v${targetVersionNo}，请保存场次配置`;
      return;
    }

    // 2. 已发布场次在单场次事务内执行冲突门禁并原子切换交易席位快照（冲突时服务端/Mock 自动拦截且不污染草稿与版本）
    const applied = await api.applyVersionToShow(
      props.plan.id,
      current.show.id,
      {
        planVersion: targetVersionNo,
        expectedShowRevision: current.showRevision,
      },
    );
    dryRunReport.value = applied.report;
    if (applied.show) {
      records.value[index.value] = clone(applied.show);
      const savedIdx = savedRecords.value.findIndex(
        (s) => s.show.id === applied.show!.show.id,
      );
      if (savedIdx >= 0) savedRecords.value[savedIdx] = clone(applied.show);
      saved.value = serializeRecords(records.value);
    }
    message.value = `已将座位图版本 v${targetVersionNo} 应用到本场`;
  } catch (e) {
    saveError.value = (e as Error).message;
    message.value = saveError.value;
  } finally {
    saving.value = false;
  }
}

/**
 * 仅预检将最新已定版图纸应用到当前场次的影响与冲突，不实际修改场次快照。
 */
async function previewVersionImpact() {
  const current = records.value[index.value];
  if (!current.persisted || saving.value) return;
  saving.value = true;
  saveError.value = "";
  try {
    const targetVersionNo = await ensureLatestVersion("预检自动定版");
    const res = await api.applyVersionToShow(props.plan.id, current.show.id, {
      planVersion: targetVersionNo,
      expectedShowRevision: current.showRevision,
      dryRun: true,
    });
    dryRunReport.value = res.report;
    message.value = res.report.canApply
      ? `版本 v${targetVersionNo} 预检通过（新增 ${res.report.summary.added} / 移除 ${res.report.summary.removed} / 禁用 ${res.report.summary.disabled}）`
      : `版本 v${targetVersionNo} 存在 ${res.report.conflicts.length} 处占用冲突，本场保持 v${current.planVersion}`;
  } catch (e) {
    saveError.value = (e as Error).message;
    message.value = saveError.value;
  } finally {
    saving.value = false;
  }
}

/**
 * 复制当前场次配置为新场次（自动继承当前场次绑定的座位图版本）。
 */
function addShow() {
  const data = clone(binding.value);
  data.show.id = uid();
  data.show.name = "场次 " + (records.value.length + 1);
  data.persisted = false;
  data.showRevision = 0;
  if (data.show.city) {
    data.show.startsAt = undefined;
  }
  records.value.push(data);
  index.value = records.value.length - 1;
  message.value = data.show.city
    ? `已复制「${data.show.city}站」同城加场配置（绑定座位图 v${data.planVersion}）`
    : `已复制本场配置（绑定座位图 v${data.planVersion}），请填写新场次名称`;
}

/**
 * 基于当前场次模板批量克隆生成排片或连演场次。
 */
function applyBatchSchedule(drafts: BatchScheduleDraftItem[]) {
  if (!drafts.length) return;
  const firstIdx = records.value.length;
  for (const item of drafts) {
    const copy = clone(binding.value);
    copy.show.id = uid();
    copy.persisted = false;
    copy.showRevision = 0;
    copy.show.name = item.name;
    copy.show.startsAt = item.startsAt;
    copy.show.sceneMode = item.sceneMode;
    copy.show.formatTag = item.formatTag;
    copy.show.durationMinutes = item.durationMinutes ?? null;
    copy.show.preventSingles = !!item.preventSingles;
    copy.show.requireRealName = !!item.requireRealName;
    records.value.push(copy);
  }
  index.value = firstIdx;
  message.value = `已批量生成 ${drafts.length} 个场次，核对无误后请点击「保存场次票务」`;
}

/**
 * 为当前场次新增一条票种配置。
 */
function addTicket() {
  show.value.tickets.push({
    name: "票种 " + (show.value.tickets.length + 1),
    id: uid(),
    price: 100,
    quota: null,
  });
}

/**
 * 删除指定 ID 的票种（存在关联时进行确认提示）。
 */
async function drop(id: string) {
  if (
    Object.values(show.value.links).some((g) => Object.hasOwn(g, id)) &&
    !(await confirmAction("删除该票种并解除本场所有相关价位区的关联？"))
  )
    return;
  for (const group of Object.values(show.value.links)) delete group[id];
  show.value.tickets = show.value.tickets.filter((t) => t.id !== id);
}

/**
 * 将 Element Plus 输入框的可选数值归一化为 number 或 null。
 */
function nullableNumber(v: number | null | undefined) {
  return v == null || !Number.isFinite(v) ? null : Number(v);
}

/**
 * 保存场次与票务配置（仅操作场次发布域；若新母图尚无定版则首次自动定版 v1）。
 */
async function save() {
  if (saving.value) return;
  const names = new Set<string>();
  for (const [i, record] of records.value.entries()) {
    const issue = validateShow(record.show, record.map) || validate(record.map);
    if (issue || names.has(record.show.name.trim())) {
      index.value = i;
      message.value = issue || "场次名称重复";
      return;
    }
    names.add(record.show.name.trim());
  }
  saving.value = true;
  saveError.value = "";
  try {
    const next = await api.saveShows(props.plan, records.value);
    planState.value = clone(next.planState);
    records.value = clone(next.shows);
    savedRecords.value = clone(next.shows);
    saved.value = serializeRecords(next.shows);
    message.value = remote
      ? "场次票务配置已保存到服务器"
      : "场次票务配置已保存到本机";
  } catch (e) {
    saveError.value = (e as Error).message;
    message.value = saveError.value;
  } finally {
    saving.value = false;
  }
}

/**
 * 校验并进入当前场次的售控视图。
 */
function enterControl() {
  if (!savedRecords.value[index.value]) {
    message.value = "请先保存场次票务，再进入场次售控";
    return;
  }
  control.value = true;
}

/**
 * 关闭票务工作台前检查未保存修改并提示确认。
 */
async function back() {
  if (saving.value) return;
  if (control.value) {
    control.value = false;
    return;
  }
  if (preview.value) {
    counter.value = false;
    preview.value = false;
    return;
  }
  if (
    !dirty.value ||
    (await confirmAction("票务配置尚未保存，确定放弃修改？"))
  )
    emit("close");
}

function keydown(e: KeyboardEvent) {
  if (e.key === "Escape" && !buyer.value?.collapse()) back();
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (!preview.value && !control.value) save();
  }
}

function unload(e: BeforeUnloadEvent) {
  if (dirty.value) {
    e.preventDefault();
    e.returnValue = "";
  }
}
onMounted(() => {
  window.addEventListener("keydown", keydown);
  window.addEventListener("beforeunload", unload);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", keydown);
  window.removeEventListener("beforeunload", unload);
});
</script>
<template>
  <ElDialog
    :model-value="true"
    fullscreen
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    aria-label="场次票务"
    class="ticketsDialog"
  >
    <div :inert="saving" :aria-busy="saving" class="tickets">
      <div class="bar">
        <button
          @click="back"
          :title="preview || control ? '返回票务配置' : '关闭票务配置'"
        >
          <ArrowLeft />{{ preview || control ? "返回配置" : "返回编辑器" }}
        </button>
        <i />
        <strong>{{
          control
            ? "场次售控 · 生效快照"
            : counter
              ? remote
                ? "现场售票 · 服务器库存"
                : "现场售票 · 本机模拟"
              : preview
                ? "观众试选"
                : "场次与发布"
        }}</strong>
        <small>{{ plan.name }} · 座位图 v{{ binding.planVersion }}</small>
        <span class="space" />
        <ElSelect
          aria-label="切换场次"
          data-testid="studio-show-select"
          :model-value="index"
          style="width: 180px"
          @change="switchShow"
        >
          <ElOption
            v-for="(r, i) in source"
            :disabled="counter && !r.show.office"
            :key="r.show.id"
            :value="i"
            :label="
              r.show.city ? `${r.show.city} · ${r.show.name}` : r.show.name
            "
          />
        </ElSelect>
        <template v-if="!preview && !control">
          <button class="outline" @click="enterControl">场次售控</button>
          <button title="复制为新场次" @click="addShow">
            <Plus />复制场次
          </button>
          <button
            title="按影院排片或演唱会连演批量排场"
            data-testid="btn-open-batch-schedule"
            @click="batchOpen = true"
          >
            <CalendarRange />批量排场
          </button>
          <button class="outline" :disabled="!!issue" @click="preview = true">
            <Armchair />观众试选
          </button>
          <button class="primary" :disabled="saving" @click="save">
            <Save />{{ saving ? "保存中…" : "保存场次票务" }}
          </button>
        </template>
      </div>
      <div v-if="preview && schedule.size" class="row schedule">
        <button
          v-for="date in days"
          :key="date"
          :class="{ active: date === day }"
          @click="changeShow(schedule.get(date)![0].index)"
        >
          {{ date }}
        </button>
        <button v-if="schedule.size > 7" @click="more = !more">
          {{ more ? "收起" : "更多日期" }}
        </button>
        <span class="space" />
        <button
          v-for="slot in schedule.get(day)"
          :key="slot.index"
          :class="{ active: index === slot.index }"
          :title="source[slot.index].show.name"
          @click="changeShow(slot.index)"
        >
          {{ slot.time }}
        </button>
      </div>
      <Control v-if="control" :key="show.id" :plan="map" :show="show" />
      <Buyer
        ref="buyer"
        v-model:preferred="preferred"
        v-else-if="preview"
        :shared="shared"
        :key="show.id"
        :plan="map"
        :show="counter ? officeShow(show) : show"
        :original="counter ? show : undefined"
      />
      <div v-else class="setup" @input="message = ''">
        <div class="mapping">
          <div class="row">
            <h2>价位区关联票种</h2>
            <span class="versionBadge" data-testid="bound-plan-version">
              绑定图纸 v{{ binding.planVersion }}
            </span>
            <div class="space" />
            <button
              v-if="show.office"
              class="outline"
              :disabled="!shared"
              @click="
                counter = true;
                preview = true;
              "
            >
              现场售票
            </button>
            <small>{{ map.bands.length }} 个价位区</small>
          </div>
          <p>
            指定座按场次已发布快照售卖，设计器保存草稿不会影响在售场次。分区价格留空时使用票种原价。
          </p>
          <div
            v-if="
              message === '请先保存场次票务，再进入场次售控' ||
              (saveError && message === saveError)
            "
            class="notice"
          >
            {{
              saveError && message === saveError
                ? saveError
                : "请先点击右上角「保存场次票务」，再进入场次售控。"
            }}
          </div>
          <div
            v-if="stale || planState.latestVersionNo > binding.planVersion"
            class="notice row"
          >
            <span>
              设计器草稿或新版本与本场当前生效图纸（v{{
                binding.planVersion
              }}）不同，确认无冲突后可切换新版。
            </span>
            <span class="space" />
            <button
              v-if="binding.persisted"
              class="outline"
              :disabled="saving"
              @click="previewVersionImpact"
            >
              预检版本冲突
            </button>
            <button class="outline" :disabled="saving" @click="sync">
              同步当前座位图
            </button>
          </div>
          <div v-if="dryRunReport" class="notice">
            版本 v{{ dryRunReport.planVersion }} 变更摘要：新增
            {{ dryRunReport.summary.added }} · 移除
            {{ dryRunReport.summary.removed }} · 禁用
            {{ dryRunReport.summary.disabled }} · 改号
            {{ dryRunReport.summary.relabelled }} · 价位变更
            {{ dryRunReport.summary.bandChanged }}
            <template v-if="dryRunReport.conflicts.length">
              （占用冲突 {{ dryRunReport.conflicts.length }} 处）
            </template>
          </div>
          <p class="warn" v-if="unlinked">
            {{ unlinked }} 个位置未关联票种，试选时将不可用。{{
              map.bands
                .filter((b) => !priceOptions(show, b.id).length)
                .map((b) => b.name)
                .join("、")
            }}
          </p>
          <BandMappingList
            :bands="map.bands"
            :show="show"
            :stats="stats"
            :format-money="money"
            :nullable-number="nullableNumber"
          />
        </div>
        <div class="options">
          <PreflightCard
            v-model:show-all-findings="showAllFindings"
            :preflight="preflight"
          />
          <h3>场次与限购</h3>
          <label
            >场次名称<ElInput
              v-model="show.name"
              size="small"
              :maxlength="32"
              aria-label="场次名称"
              style="margin-top: 6px"
          /></label>
          <div class="row">
            <label style="flex: 1"
              >推荐与引导模式<ElSelect
                :model-value="show.sceneMode || 'auto'"
                size="small"
                aria-label="场景推荐模式"
                data-testid="show-scene-mode"
                style="width: 100%; margin-top: 6px"
                @change="(v: Show['sceneMode']) => (show.sceneMode = v)"
              >
                <ElOption value="auto" label="自动（银幕=影院 / 舞台=演出）" />
                <ElOption value="cinema" label="电影放映（黄金观影位优先 · 圆角线框座）" />
                <ElOption value="concert" label="演唱会（近主舞台/延伸台 · 中小场大麦椅）" />
                <ElOption value="theater" label="话剧/剧场（圆形座位）" />
                <ElOption value="general" label="通用场馆" /> </ElSelect
            ></label>
          </div>
          <div class="row">
            <label style="flex: 1"
              >制式 / 特色标签<ElInput
                v-model="show.formatTag"
                size="small"
                :maxlength="32"
                clearable
                placeholder="IMAX / 四面台"
                aria-label="制式标签"
                style="margin-top: 6px" /></label
            ><label style="width: 120px"
              >时长 (分钟)<ElInputNumber
                size="small"
                controls-position="right"
                :min="1"
                :max="1440"
                placeholder="选填"
                aria-label="演出或放映时长"
                :model-value="show.durationMinutes ?? undefined"
                style="width: 100%; margin-top: 6px"
                @update:model-value="
                  show.durationMinutes = nullableNumber($event)
                "
            /></label>
          </div>
          <label
            >所属巡演 ID（选填）<ElInput
              v-model="show.seriesId"
              size="small"
              :maxlength="64"
              clearable
              placeholder="例如 tour-demo-2026"
              aria-label="所属巡演 ID"
              style="margin-top: 6px"
          /></label>
          <label
            >举办城市（选填）<ElInput
              v-model="show.city"
              size="small"
              :maxlength="32"
              clearable
              placeholder="例如 上海"
              aria-label="举办城市"
              style="margin-top: 6px"
          /></label>
          <label
            >场馆名称（选填）<ElInput
              v-model="show.venueName"
              size="small"
              :maxlength="64"
              clearable
              placeholder="例如 东方体育中心"
              aria-label="场馆名称"
              style="margin-top: 6px"
          /></label>
          <label
            >每单限购（含站区）<ElInputNumber
              size="small"
              controls-position="right"
              :model-value="show.limit ?? undefined"
              placeholder="不限"
              :min="1"
              :max="100"
              aria-label="每单限购"
              style="width: 100%; margin-top: 6px"
              @update:model-value="show.limit = nullableNumber($event)"
          /></label>
          <label style="display: block; margin-top: 12px"
            >防孤座策略<ElSelect
              :model-value="show.preventSinglesMode || (show.preventSingles ? 'block' : 'off')"
              size="small"
              aria-label="防孤座策略"
              data-testid="show-prevent-singles-mode"
              style="width: 100%; margin-top: 6px"
              @change="(v: 'off' | 'warn' | 'block') => { show.preventSinglesMode = v; show.preventSingles = v === 'block'; }"
            >
              <ElOption value="off" label="关闭（自由选座）" />
              <ElOption value="warn" label="弱提示（不阻断下单）" />
              <ElOption value="block" label="强拦截（阻断孤座下单）" />
            </ElSelect>
          </label>
          <p>弱提示仅在底部提示条提醒；强拦截会在核单前提示具体孤立座位并阻断。</p>
          <ElCheckbox
            v-model="show.requireRealName"
            label="启用实名制观演（一票一证）"
            data-testid="show-require-realname"
            style="margin-top: 4px"
          />
          <GroupSales :key="show.id" :map="map" v-model="show.saleGroups" />
          <label
            >开场时间（本地时间）<ElDatePicker
              v-model="show.startsAt"
              type="datetime"
              format="YYYY-MM-DD HH:mm"
              value-format="YYYY-MM-DDTHH:mm"
              placeholder="选择开场时间"
              style="width: 100%; margin-top: 6px"
          /></label>
          <ElCheckbox
            v-model="show.allowMove"
            label="开场前允许免费同区换座"
            style="margin-top: 8px"
          />
          <p>未设置时间时不限制换座截止时间。</p>
          <BoxOfficeSettings :show="show" :remote="remote" />
          <ElCheckbox
            :model-value="!!show.extra"
            label="核单时提供附加项"
            style="margin-top: 8px"
            @change="
              show.extra = show.extra
                ? undefined
                : { name: '演出节目单', price: 0 }
            "
          />
          <div v-if="show.extra" class="row">
            <label
              >附加项名称<ElInput
                v-model="show.extra.name"
                size="small"
                :maxlength="32"
                style="margin-top: 6px" /></label
            ><label
              >单价 ¥<ElInputNumber
                size="small"
                controls-position="right"
                v-model="show.extra.price"
                :min="0"
                style="width: 100%; margin-top: 6px"
            /></label>
          </div>
          <TicketTypesSection
            :tickets="show.tickets"
            :nullable-number="nullableNumber"
            @add="addTicket"
            @drop="drop"
          />
          <p>原价为 0 即免费。额外限量为本地扩展，留空仅按座位库存售卖。</p>
          <p>
            每场演出显式绑定不可变座位图版本。{{
              remote
                ? "已保存场次使用服务器生效快照库存，试选核单会实际锁座。"
                : "所有价格、限量及场次均为本机模拟数据，保存后使用绑定版本快照校验锁座与限量。"
            }}
          </p>
        </div>
      </div>
      <div v-if="!preview && !control" class="status" :class="{ warn: issue }">
        {{
          issue ||
          message ||
          (dirty
            ? "有未保存的票务修改"
            : remote
              ? "服务器场次 · 独立绑定座位图版本"
              : "本机模拟场次 · 座位设计草稿与场次配置独立保存")
        }}
      </div>
      <BatchScheduleDialog
        v-model="batchOpen"
        :default-duration="show.durationMinutes"
        :default-format-tag="show.formatTag"
        :existing-names="records.map((r) => r.show.name)"
        @confirm="applyBatchSchedule"
      />
    </div>
  </ElDialog>
</template>
<style scoped lang="less">
:global(.el-overlay:has(.ticketsDialog)) {
  background: #fff;
}

:global(.ticketsDialog.el-dialog) {
  padding: 0;
  margin: 0;
  background: #fff;
}

:global(.ticketsDialog .el-dialog__header) {
  display: none;
}

:global(.ticketsDialog .el-dialog__body) {
  padding: 0;
  height: 100vh;
}

.versionBadge {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: #e6f4f1;
  color: #166e67;
}

.tickets {
  position: fixed;
  display: flex;
  flex-direction: column;
  inset: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background: white;
  width: 100vw;
  height: 100vh;
  max-width: none;
  max-height: none;
  z-index: 15;
  color: #203b39;
  min-width: 850px;

  :deep(.row),
  .bar {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .schedule {
    overflow: auto;
    padding: 8px 18px;
    flex: none;
    border-bottom: 1px solid var(--line);
  }

  .bar {
    padding: 13px 20px;
    border-bottom: 1px solid var(--line);
    background: #fff;
    box-shadow: 0 2px 8px #26474305;
    z-index: 1;
    gap: 8px;

    strong {
      white-space: nowrap;
      font-size: 16px;
    }

    small {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    select {
      width: 170px;
    }
  }

  :deep(input:not([type="checkbox"]):not(.el-input__inner):not(.el-range-input)),
  :deep(select) {
    height: 35px;
    border-radius: 6px;
    padding: 0 9px;
    border: 1px solid #cfdddb;
    color: #193c40;
    background: white;
    font: inherit;
    width: 100%;
    min-width: 0;
  }

  .setup {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(310px, 27vw, 380px);
    min-height: 0;
    flex: 1;
  }

  .mapping,
  .options {
    overflow: auto;
    padding: 24px;
  }

  .mapping {
    padding: 24px max(24px, calc((100% - 820px) / 2));
    background: #f5f8f8;
  }

  .options {
    border-left: 1px solid var(--line);

    :deep(h3:not(:first-child)) {
      border-top: 1px solid var(--line);
      margin-top: 22px;
      padding-top: 16px;
    }

    label:not(.el-checkbox) {
      display: grid;
      gap: 6px;
      margin: 10px 0 0;
      flex: 1;
      color: #536966;
    }
  }

  :deep(h2) {
    font-size: 20px;
    margin: 0;
  }

  :deep(h3) {
    font-size: 15px;
    margin: 0 0 14px;
    display: flex;
    align-items: center;
    gap: 7px;
  }

  :deep(.filters b) {
    border-radius: 50%;
    height: 12px;
    width: 12px;
    flex-shrink: 0;
  }

  :deep(.warn),
  .notice {
    color: #a45111;
    font-size: 13px;
  }

  .notice {
    padding: 10px 15px;
    background: #fff4df;
    border-radius: 8px;
    margin-top: 12px;
  }

  .status {
    padding: 12px 24px;
    text-align: center;
    border-top: 1px solid var(--line);
    font-size: 13px;
  }

  :deep(.stockNotice) {
    position: absolute;
    inset: 0;
    z-index: 6;
    background: #f7fbfaeb;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
  }
}

@media (max-width: 1050px) {
  .tickets {
    .bar {
      padding-inline: 10px;
      gap: 4px;

      small {
        display: none;
      }
    }

    .mapping {
      padding-inline: 14px;
    }
  }
}

@media (max-width: 1120px) {
  .tickets .bar {
    gap: 4px;
    padding-inline: 10px;

    small {
      display: none;
    }

    button {
      padding-inline: 6px;
    }

    select {
      width: 135px;
    }
  }
}
</style>
