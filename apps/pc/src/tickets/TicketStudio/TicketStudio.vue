<script setup lang="ts">
import {
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElDatePicker,
  ElDialog,
  ElInput,
  ElInputNumber,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/date-picker/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { confirmAction } from "../../utils/confirm";
import { useData } from "../../data";
const remote = useData().mode === "http";
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { Plus, Trash2, ArrowLeft, Ticket, Armchair, Save } from "@lucide/vue";
import { type Plan } from "@itagan/venue-engine";
import { uid } from "@itagan/venue-engine/layout";
import { clone, validate } from "@itagan/venue-engine/core";
import App from "../../App.vue";
import type { Workspace } from "../../data";
const editing = ref(false);
import GroupSales from "../GroupSales/GroupSales.vue";
import Buyer from "../Buyer/Buyer.vue";
import {
  officeShow,
  type Show,
  inventory,
  priceOptions,
  validateShow,
  money,
} from "../sales";
const props = defineProps<{
  plan: Plan;
  workspace: Workspace;
  saveWorkspace: (next: Workspace) => Promise<Workspace>;
}>();
const emit = defineEmits<{ (e: "close"): void }>();
import Control from "../Control/Control.vue";
import { inspectShow } from "../preflight";
import type { Binding } from "../stock";
const counter = ref(false);
const control = ref(false),
  preferred = ref("");

const saving = ref(false);
const revision = ref(props.workspace.revision);
const records = ref<Binding[]>(clone(props.workspace.bindings));
const savedRecords = ref<Binding[]>(
  revision.value === null ? [] : clone(props.workspace.bindings),
);
const index = ref(0),
  preview = ref(false),
  message = ref("");
const buyer = ref<InstanceType<typeof Buyer>>();
/**
 * 切换到指定索引的场次配置。
 *
 * @param next 目标场次索引
 */
function switchShow(next: number) {
  changeShow(next);
}
const officePanel = ref<string[]>([]);
/**
 * 在切换场次前处理未保存变更确认。
 *
 * @param next 目标场次索引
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
  message.value = "";
}
// Operate on the last saved snapshot, even when edits are pending in the configuration tab.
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
    JSON.stringify(savedRecords.value[index.value]) ===
    JSON.stringify(binding.value),
);
const show = computed(() => binding.value.show);
const map = computed(() => binding.value.map);
/**
 * 将场次绑定列表序列化为稳定 JSON 字符串，用于脏数据对比。
 *
 * @param list 场次与地图绑定数组
 * @returns 序列化后的字符串
 */
function serializeBindings(list: readonly Binding[]): string {
  return JSON.stringify(
    list.map((b) => ({
      ...b,
      show: {
        ...b.show,
        preventSingles: !!b.show.preventSingles,
      },
    })),
  );
}
const saved = ref(serializeBindings(records.value));
const dirty = computed(() => saved.value !== serializeBindings(records.value));
const showAllFindings = ref(false);
const stale = computed(
  () => JSON.stringify(props.plan) !== JSON.stringify(map.value),
);
const stats = computed(() => {
  const counts: Record<string, number> = {},
    standing: Record<string, number> = {};
  for (const p of inventory(map.value)) {
    const group = p.standing ? standing : counts;
    group[p.band] = (group[p.band] || 0) + p.capacity;
  }
  return { counts, standing };
});
const unlinked = computed(() =>
  map.value.bands.reduce(
    (sum, b) =>
      sum +
      (priceOptions(show.value, b.id).length
        ? 0
        : (stats.value.counts[b.id] || 0) + (stats.value.standing[b.id] || 0)),
    0,
  ),
);
const preflight = computed(() => {
  let total = 0;
  let maxRevenue = 0;
  for (const b of map.value.bands) {
    const cap = (stats.value.counts[b.id] || 0) + (stats.value.standing[b.id] || 0);
    total += cap;
    const opts = priceOptions(show.value, b.id);
    if (opts.length) {
      const top = Math.max(...opts.map((o) => o.price));
      maxRevenue += cap * top;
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
    sellable: Math.max(0, total - unlinked.value),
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
const issue = computed(() => validateShow(show.value,map.value) || mapError.value);
/**
 * 从工作区接口重新同步最新场次与库存数据。
 */
async function sync() {
  if (
    binding.value.custom &&
    !(await confirmAction(
      "用当前座位图覆盖本场副本？本场独立编辑的布局将被替换。",
    ))
  )
    return;
  applyMap(props.plan);
}
/**
 * 将编辑器返回的新座位图快照应用到当前场次。
 *
 * @param next 新的 Plan 快照
 */
function applyMap(next: Plan) {
  binding.value.custom = editing.value;
  editing.value = false;
  binding.value.map = clone(next);
  const links = show.value.links;
  show.value.links = Object.fromEntries(
    next.bands.map((b) => [b.id, links[b.id] || {}]),
  );
  message.value = "已更新当前场次，请检查新增价位区后保存";
}
/**
 * 新建一场默认演出场次并切换至该场次。
 */
function addShow() {
  const data = clone(binding.value);
  data.show.id = uid();
  data.show.name = "场次 " + (records.value.length + 1);
  if (data.show.city) {
    data.show.startsAt = undefined;
  }
  records.value.push(data);
  index.value = records.value.length - 1;
  message.value = data.show.city
    ? `已复制「${data.show.city}站」同城加场配置，请填写开场时间与场次名称`
    : "已复制本场配置，请填写新场次名称";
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
 *
 * @param id 待删除票种 ID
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
 * 切换指定价位区与票种的售卖关联关系。
 *
 * @param b 价位区 ID
 * @param t 票种 ID
 */
function link(b: string, t: string) {
  const options = show.value.links[b];
  if (Object.hasOwn(options, t)) delete options[t];
  else options[t] = null;
}
/**
 * 将 Element Plus 输入框的可选数值归一化为 number 或 null。
 *
 * @param v 输入值
 * @returns 归一化数值或 null
 */
function nullableNumber(v: number | null | undefined) {
  return v == null || !Number.isFinite(v) ? null : Number(v);
}
/**
 * 保存当前票务工作区配置并反馈冲突或成功信息。
 */
async function save() {
  if (saving.value) return;
  const names = new Set<string>();
  for (const [i, record] of records.value.entries()) {
    const issue = validateShow(record.show,record.map) || validate(record.map);
    if (issue || names.has(record.show.name.trim())) {
      index.value = i;
      message.value = issue || "场次名称重复";
      return;
    }
    names.add(record.show.name.trim());
  }
  saving.value = true;
  try {
    const next = await props.saveWorkspace({
      revision: revision.value,
      bindings: records.value,
    });
    revision.value = next.revision;
    records.value = clone(next.bindings);
    savedRecords.value = next.bindings;
    saved.value = serializeBindings(next.bindings);
    message.value = remote
      ? "座位图与场次配置已保存到服务器"
      : "座位图与场次配置已保存到本机";
  } catch (e) {
    message.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}
/**
 * 校验并进入当前场次的售控视图。
 */
function enterControl() {
  if (!savedRecords.value[index.value]) {
    message.value = "请先保存图与票务，再进入场次售控";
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
/**
 * 处理票务工作台内的快捷保存与 Escape 返回键。
 *
 * @param e 键盘事件
 */
function keydown(e: KeyboardEvent) {
  if (editing.value) return;
  if (e.key === "Escape" && !buyer.value?.collapse()) back();
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (!preview.value && !control.value) save();
  }
}
/**
 * 存在未保存票务配置时拦截浏览器关闭或刷新。
 *
 * @param e 页面卸载事件
 */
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
  <Teleport to="body" v-if="editing"
    ><div class="snapshotEditor">
      <App :snapshot="map" @apply="applyMap" @cancel="editing = false" /></div
  ></Teleport>
  <ElDialog
    v-else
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
        <ArrowLeft />{{
          preview || control ? "返回配置" : "返回编辑器"
        }}</button
      ><i />
      <strong>{{
        control
          ? "场次售控 · 已保存版本"
          : counter
            ? remote
              ? "现场售票 · 服务器库存"
              : "现场售票 · 本机模拟"
            : preview
              ? "观众试选"
              : "场次票务"
      }}</strong><small>{{ plan.name }}</small>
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
          :label="r.show.city ? `${r.show.city} · ${r.show.name}` : r.show.name"
        />
      </ElSelect>
      <template v-if="!preview && !control">
        <button class="outline" @click="enterControl">场次售控</button>
        <button title="复制为新场次" @click="addShow"><Plus />复制场次</button>
        <button class="outline" :disabled="!!issue" @click="preview = true">
          <Armchair />观众试选
        </button>
        <button class="primary" @click="save"><Save />保存图与票务</button>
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
          <button class="outline" @click="editing = true">
            编辑本场座位图
          </button>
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
          指定座按座位库存售卖，多票种共享座位。分区价格留空时使用票种原价。
        </p>
        <div
          v-if="message === '请先保存图与票务，再进入场次售控'"
          class="notice"
        >
          请先点击右上角「保存图与票务」，再进入场次售控。
        </div>
        <div v-if="stale" class="notice row">
          本场副本与图库不同，同步会替换本场布局。<span class="space" /><button
            class="outline"
            @click="sync"
          >
            同步当前座位图
          </button>
        </div>
        <p class="warn" v-if="unlinked">
          {{ unlinked }} 个位置未关联票种，试选时将不可用。{{
            map.bands
              .filter((b) => !priceOptions(show, b.id).length)
              .map((b) => b.name)
              .join("、")
          }}
        </p>
        <div class="zone" v-for="b in map.bands" :key="b.id">
          <div class="row title">
            <b :style="{ background: b.color }" /><strong>{{ b.name }}</strong
            ><small
              >{{ stats.counts[b.id] || 0 }} 座<span
                v-if="stats.standing[b.id]"
              >
                · 站区 {{ stats.standing[b.id] }} 人</span
              ></small
            >
            <span class="space" /><span
              class="pill"
              v-if="priceOptions(show, b.id).length"
              >已关联 {{ priceOptions(show, b.id).length }} 种</span
            ><span class="warn" v-else>未关联</span>
          </div>
          <div class="row link" v-for="t in show.tickets" :key="t.id">
            <ElCheckbox
              :aria-label="b.name + '关联' + t.name"
              :model-value="Object.hasOwn(show.links[b.id], t.id)"
              :label="t.name"
              @change="link(b.id, t.id)"
            />
            <small>{{
              Object.hasOwn(show.links[b.id], t.id) &&
              show.links[b.id][t.id] !== null
                ? "通常为 " + money(t.price)
                : "原价 " + money(t.price)
            }}</small
            ><span class="space" />
            <template v-if="Object.hasOwn(show.links[b.id], t.id)">
              <span>分区价 ¥</span
              ><ElInputNumber
                size="small"
                :controls="false"
                class="price"
                :min="0"
                :step="0.01"
                :aria-label="b.name + t.name + '分区价'"
                :placeholder="String(t.price)"
                :model-value="show.links[b.id][t.id] ?? undefined"
                style="width: 90px"
                @update:model-value="
                  show.links[b.id][t.id] = nullableNumber($event)
                "
              /><button
                v-if="show.links[b.id][t.id] !== null"
                title="恢复使用票种原价"
                @click="show.links[b.id][t.id] = null"
              >
                使用票种价格
              </button> </template
            ><small v-else>不参与销售</small>
          </div>
        </div>
      </div>
      <div class="options">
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
              @click="showAllFindings = !showAllFindings"
            >
              {{
                showAllFindings
                  ? "收起部分提示"
                  : `查看全部 ${preflight.totalFindings} 项`
              }}
            </button>
          </div>
        </div>
        <h3>场次与限购</h3>
        <label
          >场次名称<ElInput
            v-model="show.name"
            size="small"
            :maxlength="32"
            aria-label="场次名称"
            style="margin-top: 6px"
        /></label>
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
        <ElCheckbox
          v-model="show.preventSingles"
          label="避免留下单个空座"
          style="margin-top: 12px"
        />
        <p>同区同价位仍有不留孤座的连座方案时，核单前提示调整。</p>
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
        <ElCollapse v-model="officePanel" class="office">
          <ElCollapseItem title="现场售票设置" name="office">
            <ElCheckbox
              :model-value="!!show.office"
              :label="remote ? '启用售票处' : '启用模拟售票处'"
              @change="
                show.office = show.office
                  ? undefined
                  : {
                      discount: true,
                      override: false,
                      instructions: '',
                      start: '',
                      end: '',
                    }
              "
            />
            <template v-if="show.office">
              <p>保存后从左侧进入，库存与观众共享。</p>
              <ElCheckbox
                :model-value="!show.office.only"
                label="销售全部票种"
                @change="
                  show.office.only = show.office.only
                    ? undefined
                    : show.tickets.map((t) => t.id)
                "
              />
              <template v-if="show.office.only">
                <ElCheckbox
                  v-for="t in show.tickets"
                  :key="t.id"
                  :model-value="show.office.only.includes(t.id)"
                  :label="t.name"
                  @change="
                    show.office.only = show.office.only!.includes(t.id)
                      ? show.office.only!.filter((id) => id !== t.id)
                      : [...show.office.only!, t.id]
                  "
                />
              </template>
              <ElCheckbox v-model="show.office.discount" label="允许折扣" />
              <ElCheckbox v-model="show.office.override" label="允许修改总价" />
              <label
                >工作人员说明<ElInput
                  v-model="show.office.instructions"
                  size="small"
                  :maxlength="120"
                  clearable
                  style="margin-top: 6px"
              /></label>
              <label
                >现场销售开始<ElDatePicker
                  v-model="show.office.start"
                  type="datetime"
                  format="YYYY-MM-DD HH:mm"
                  value-format="YYYY-MM-DDTHH:mm"
                  placeholder="选择开始时间"
                  style="width: 100%; margin-top: 6px"
              /></label>
              <label
                >现场销售结束<ElDatePicker
                  v-model="show.office.end"
                  type="datetime"
                  format="YYYY-MM-DD HH:mm"
                  value-format="YYYY-MM-DDTHH:mm"
                  placeholder="选择结束时间"
                  style="width: 100%; margin-top: 6px"
              /></label>
            </template>
          </ElCollapseItem>
        </ElCollapse>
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
        <h3>
          <Ticket />本场票种<span class="space" /><button @click="addTicket">
            <Plus />添加票种
          </button>
        </h3>
        <div class="ticketRow" v-for="t in show.tickets" :key="t.id">
          <div class="row">
            <ElInput
              size="small"
              aria-label="票种名称"
              :maxlength="20"
              v-model="t.name"
            /><button
              :title="'删除' + t.name"
              :disabled="show.tickets.length === 1"
              @click="drop(t.id)"
            >
              <Trash2 />
            </button>
          </div>
          <div class="row">
            <label
              >原价 ¥<ElInputNumber
                size="small"
                controls-position="right"
                :min="0"
                :step="0.01"
                aria-label="票种原价"
                v-model="t.price"
                style="width: 100%; margin-top: 6px"
            /></label>
            <label
              >额外限量<ElInputNumber
                size="small"
                controls-position="right"
                :min="1"
                placeholder="不限"
                aria-label="票种限量"
                :model-value="t.quota ?? undefined"
                style="width: 100%; margin-top: 6px"
                @update:model-value="t.quota = nullableNumber($event)"
            /></label>
          </div>
          <label
            >每单票种上限<ElInputNumber
              size="small"
              controls-position="right"
              :min="1"
              placeholder="不限"
              :model-value="t.perOrder ?? undefined"
              style="width: 100%; margin-top: 6px"
              @update:model-value="t.perOrder = nullableNumber($event)"
          /></label>
          <label
            >票种说明<ElInput
              v-model="t.description"
              size="small"
              :maxlength="140"
              clearable
              placeholder="如学生票须出示证件"
              style="margin-top: 6px"
          /></label>
        </div>
        <p>原价为 0 即免费。额外限量为本地扩展，留空仅按座位库存售卖。</p>
        <p>
          复制场次后可独立调整价格和座位图。{{
            remote
              ? "已保存场次使用服务器库存，试选核单会实际锁座。"
              : "所有价格、限量及场次均为模拟数据，保存后共享本机试选锁座与限量。"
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
            ? "服务器场次 · 时间按浏览器本地时区显示"
            : "本机模拟场次 · 保存时同时保存座位图及全部场次")
      }}
    </div>
    </div>
  </ElDialog>
</template>
<style scoped lang="less">
.snapshotEditor {
  position: fixed;
  inset: 0;
  z-index: 2500;
  background: white;
}

:global(.ticketsDialog.el-dialog) {
  padding: 0;
  margin: 0;
}

:global(.ticketsDialog .el-dialog__header) {
  display: none;
}

:global(.ticketsDialog .el-dialog__body) {
  padding: 0;
  height: 100vh;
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

    h3:not(:first-child) {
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

  .ticketRow {
    margin: 12px 0 16px;
    padding: 12px;
    background: #f5f8f8;
    border: 1px solid #e4edeb;
    border-radius: 10px;

    button {
      background: transparent;
    }
  }

  .zone {
    background: white;
    border-radius: 12px;
    border: 1px solid #d9e5e3;
    margin: 16px 0;
    overflow: hidden;
  }

  .title,
  .link {
    padding: 12px 18px;
    border-bottom: 1px solid #edf2f1;
    min-height: 58px;
  }

  .title b,
  :deep(.filters b) {
    border-radius: 50%;
    height: 12px;
    width: 12px;
    flex-shrink: 0;
  }

  .link {
    &:last-child {
      border: 0;
    }

    label {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      width: 32%;
      margin: 0;
      cursor: pointer;
      overflow-wrap: anywhere;
    }

    input[type="checkbox"] {
      width: 16px;
      height: 16px;
    }

    .price {
      width: 100px !important;
    }

    span,
    small {
      font-size: 13px;
      white-space: nowrap;
    }
  }

  .pill {
    font-size: 12px;
    color: #08665d;
    background: #e4f5ef;
    padding: 4px 9px;
    border-radius: 5px;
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

.office {
  background: #f3f8f7;
  padding: 12px;
  border-radius: 8px;
  margin: 14px 0;

  summary {
    cursor: pointer;
    font-weight: 600;
  }
}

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
