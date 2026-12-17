<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import {
  ArrowLeft,
  Undo2,
  Redo2,
  Save,
  MousePointer2,
  Armchair,
  Hand,
  Grip,
  CircleDotDashed,
  Pentagon,
  Square,
  Type,
  Minus,
  Plus,
  Maximize,
  ChevronDown,
  Trash2,
  Layers,
  Palette,
  Check,
  Copy,
  X,
  Accessibility,
  Info,
  Eye,
  Keyboard,
} from "lucide-vue";
import Hall from "./Hall.vue";
const tools = [
  MousePointer2,
  Armchair,
  Hand,
  Grip,
  CircleDotDashed,
  Pentagon,
  Square,
  Type,
];
const names = [
  "选择并移动",
  "编辑单个座位",
  "平移",
  "绘制座位排",
  "放置桌子",
  "绘制站立区",
  "舞台或其他物体",
  "文本标签",
];
const labels = ["选择", "选座", "平移", "绘排", "桌位", "站区", "物体", "文本"];
const selection = ref<number[]>([]);
const preset = Array.from(
  { length: 18 },
  (_, i) => 116 + Math.floor(i / 6) * 30 + (i % 6),
);
const assigned = ref<Record<number, number>>({});
const undo = ref<Record<number, number>[]>([]),
  redo = ref<Record<number, number>[]>([]);
function restore(from: typeof undo.value, to: typeof undo.value) {
  if (!from.length) return;
  to.push(assigned.value);
  assigned.value = from.pop()!;
}
function assign(i: number) {
  if (!selection.value.length) return;
  undo.value.push(assigned.value);
  redo.value = [];
  const next = { ...assigned.value };
  selection.value.forEach((id) => (next[id] = i));
  assigned.value = next;
}
const original = (i: number) => (i < 104 ? 0 : i < 380 ? 1 : 2);
const selectedBand = computed(() => {
  const set = new Set(
    selection.value.map((i) => assigned.value[i] ?? original(i)),
  );
  return set.size === 1 ? [...set][0] : -1;
});
const bands = ["贵宾席", "标准席", "经济席"];
const colors = ["#e98549", "#248d86", "#778bd1"];
const mode = ref(0),
  balcony = ref(false),
  zoom = ref(100),
  preview = ref(false),
  band = ref(1),
  hint = ref("");
function read() {
  mode.value = Math.max(
    0,
    ["#overview", "#rows", "#seats"].indexOf(location.hash),
  );
  selection.value = mode.value === 2 ? preset.slice() : [];
  balcony.value = false;
  preview.value = false;
  zoom.value = 100;
}
function go(i: number) {
  history.replaceState(null, "", "#" + ["overview", "rows", "seats"][i]);
  mode.value = i;
  if (i !== 0) balcony.value = false;
  selection.value = i === 2 ? preset.slice() : [];
}
function startPicking() {
  mode.value = 2;
  selection.value = [];
  history.replaceState(null, "", "#seats");
}
let timer: number;
function notify(message = "设计稿仅演示画面，暂未连接此操作") {
  hint.value = message;
  clearTimeout(timer);
  timer = window.setTimeout(() => (hint.value = ""), 2200);
}
function key(e: KeyboardEvent) {
  if (e.key === "Escape") go(0);
  if (["1", "2", "3"].includes(e.key)) go(Number(e.key) - 1);
}
onMounted(() => {
  read();
  window.addEventListener("hashchange", read);
  window.addEventListener("keydown", key);
});
onUnmounted(() => {
  window.removeEventListener("hashchange", read);
  window.removeEventListener("keydown", key);
});
const counts = computed(() => {
  const totals = [104, 276, 90];
  for (const [id, b] of Object.entries(assigned.value)) {
    totals[original(Number(id))]--;
    totals[b]++;
  }
  return totals;
});
const fields = [
  ["排数", "7"],
  ["每排座位数", "12"],
  ["排距", "23"],
  ["座距", "19"],
  ["弧度", "8°"],
  ["旋转", "0°"],
  ["起始排", "E"],
  ["起始座号", "1"],
];
</script>
<template>
  <div class="editor">
    <header>
      <svg class="brand" viewBox="0 0 36 36" aria-label="场绘">
        <rect width="36" height="36" rx="10" fill="#096860" />
        <path
          d="M7 10Q18 17 29 10M7 17Q18 24 29 17M10 25Q18 30 26 25"
          fill="none"
          stroke="#fff"
          stroke-width="2.8"
          stroke-linecap="round"
        /></svg
      ><strong class="wordmark">场绘</strong><i />
      <button title="返回" @click="mode ? go(0) : notify()">
        <ArrowLeft />
      </button>
      <div class="name">星河剧院 · 演出厅</div>
      <span class="total">座位图编辑器</span>
      <div class="space" />
      <button
        :disabled="!undo.length"
        title="撤销"
        @click="restore(undo, redo)"
      >
        <Undo2 /></button
      ><button
        :disabled="!redo.length"
        @click="restore(redo, undo)"
        title="重做"
      >
        <Redo2 /></button
      ><i />
      <button class="outline" @click="preview = !preview">
        <Eye />{{ preview ? "退出预览" : "预览" }}
      </button>
      <button class="primary" @click="notify('这是 UI 设计稿，未写入数据')">
        <Save />保存
      </button>
    </header>
    <nav>
      <Layers />
      <button
        v-for="(name, i) in ['正厅', '楼座']"
        :key="name"
        :class="{ active: balcony === !!i }"
        @click="
          go(0);
          balcony = !!i;
        "
      >
        {{ name }} <small>{{ i ? 90 : 380 }}</small></button
      ><button title="区域选项" @click="notify()"><ChevronDown /></button>
      <div class="space" />
      <span class="navcount"><Armchair /> 全场 <strong>470</strong> 座</span>
    </nav>
    <main>
      <div class="tools" v-if="!preview">
        <template v-for="(icon, i) in tools"
          ><hr v-if="i === 3" :key="'hr' + i" />
          <button
            :key="i"
            :title="names[i]"
            :aria-label="names[i]"
            :class="{ primary: i === (mode === 2 ? 1 : 0) }"
            @click="
              i === 0
                ? go(0)
                : i === 1
                  ? startPicking()
                  : i === 3
                    ? go(1)
                    : notify()
            "
          >
            <component :is="icon" />{{ labels[i] }}
          </button></template
        >
        <div class="space" />
        <button
          title="设计稿快捷键"
          @click="notify('按 1 查看全场，2 查看座位排，3 查看批量分区')"
        >
          <Keyboard />
        </button>
      </div>
      <div class="board" @click.self="go(0)">
        <Hall
          :mode="preview ? 0 : mode"
          :balcony="balcony"
          :colors="colors"
          :assigned="assigned"
          :selection="selection"
          @select="selection = $event"
          :zoom="zoom"
          @change="!preview && go($event)"
        />
        <div class="context" v-if="!preview">
          <MousePointer2 />{{
            mode === 2
              ? "拖动框选座位，按住 Shift 追加选择"
              : mode === 1
                ? "点击座位进入单座编辑"
                : "点击座位排查看属性"
          }}
        </div>
        <div class="zoom">
          <button title="缩小" @click="zoom = Math.max(50, zoom - 10)">
            <Minus /></button
          ><span>{{ zoom }}%</span
          ><button title="放大" @click="zoom = Math.min(200, zoom + 10)">
            <Plus /></button
          ><i /><button title="适应屏幕" @click="zoom = 100">
            <Maximize />
          </button>
        </div>
        <div class="hint" v-if="hint">{{ hint }}</div>
      </div>
      <aside v-if="!preview">
        <template v-if="!mode">
          <section>
            <h3><Layers />区域属性</h3>
            <label>区域名称</label>
            <div class="field">{{ balcony ? "楼座" : "正厅" }}</div>
            <div class="metric">
              <span>区域座位数</span
              ><strong>{{ balcony ? 90 : 380 }} <small>座</small></strong>
            </div>
          </section>
          <section>
            <h3>
              <Palette />价位区<span class="space" /><small>全场分布</small>
            </h3>
            <div class="distribution">
              <span
                v-for="(n, i) in counts"
                :key="i"
                :style="{ flex: n, background: colors[i] }"
              />
            </div>
            <div class="bands">
              <button
                v-for="(name, i) in bands"
                :key="name"
                :class="{ chosen: i === band }"
                @click="band = i"
              >
                <b :style="{ background: colors[i] }" />{{ name
                }}<span class="space" /><span>{{ counts[i] }}</span
                ><Check v-if="i === band" /><span v-else class="blank" />
              </button>
            </div>
            <button class="outline wide" @click="notify()">
              <Plus />添加价位区
            </button>
            <p>
              新建座位默认归入「{{ bands[band] }}」。切换到选座工具可批量调整。
            </p>
          </section>
        </template>
        <template v-else-if="mode === 1">
          <section>
            <h3>
              <Grip />座位排<span class="space" /><small>84 个座位</small
              ><button @click="go(0)"><X /></button>
            </h3>
            <label>分区名称</label>
            <div class="field">中区</div>
            <div class="pair">
              <div v-for="f in fields" :key="f[0]">
                <label>{{ f[0] }}</label>
                <div class="field">{{ f[1] }}</div>
              </div>
            </div>
            <label>座位编号</label>
            <div class="field">从左到右 · 连续编号<ChevronDown /></div>
            <label>过道位置</label>
            <div class="field placeholder">输入座号，用逗号分隔</div>
          </section>
          <section>
            <h3><Palette />价位区</h3>
            <button class="field wide" @click="go(2)">
              <b :style="{ background: colors[1] }" />标准席<span
                class="space"
              /><ChevronDown />
            </button>
          </section>
          <section class="actions">
            <button class="outline" @click="notify()"><Copy />复制</button
            ><button class="outline danger" @click="notify()">
              <Trash2 />删除
            </button>
          </section>
        </template>
        <template v-else>
          <section>
            <h3>
              <Armchair />编辑座位
              <div class="space" />
              <button @click="go(0)"><X /></button>
            </h3>
            <strong>已选 {{ selection.length }} 个座位</strong>
            <p>
              {{ balcony ? "楼座" : "正厅" }} ·
              {{
                selectedBand === -1 ? "未指定统一价位区" : bands[selectedBand]
              }}
            </p>
          </section>
          <section>
            <h3><Palette />指定价位区</h3>
            <div class="bands">
              <button
                v-for="(name, i) in bands"
                :key="name"
                :class="{ chosen: i === selectedBand }"
                @click="assign(i)"
                :disabled="!selection.length"
              >
                <b :style="{ background: colors[i] }" />{{ name
                }}<span class="space" /><Check v-if="i === selectedBand" />
              </button>
            </div>
            <p><Info />选择价位区后，所选座位将统一更新。</p>
          </section>
          <section>
            <h3>座位属性</h3>
            <button class="wide" @click="notify()">
              <Accessibility />无障碍席<span class="space" /><em />
            </button>
          </section>
          <section class="actions">
            <button class="outline danger" @click="notify()">
              <Trash2 />移除座位</button
            ><button class="primary" @click="go(0)">完成</button>
          </section>
        </template>
      </aside>
    </main>
  </div>
</template>
