<script setup>
import Vue, { ref, onMounted, onBeforeUnmount } from "vue";
import {
  VenueEditor,
  readPlan,
} from "../../packages/venue-renderer/dist/venue-editor.mjs";

const version = Vue.version;
const host = ref(null),
  total = ref(0),
  vip = ref(0),
  selection = ref(0),
  ready = ref(false),
  message = ref("");
// Keep the SDK out of Vue 2's deep observation. Only the panel values are reactive.
let editor;
let plan = {
  version: 1, id: "demo", name: "示例", metersPerUnit: 0.04,
  areas: [{ id: "floor", name: "一层", elevation: 0, blocks: [] }],
  bands: ["贵宾席", "标准席", "经济席"].map((name, i) => ({
    id: String(i), name, color: ["#e98549", "#248d86", "#778bd1"][i],
  })),
};
const vipId = plan.bands[0].id;
function sync() {
  const stats = editor.stats;
  total.value = stats.total;
  vip.value = stats.counts[vipId] || 0;
  selection.value = editor.selection.length;
}
async function mount() {
  const instance = new VenueEditor({
    container: host.value,
    data: plan,
    notify: (text) => (message.value = text),
  });
  editor = instance;
  instance.on("change", sync);
  instance.on("selectionChange", sync);
  sync();
  try {
    await instance.ready;
    if (editor === instance) ready.value = true;
  } catch (e) {
    message.value = e.message;
  }
}
function dispose() {
  editor?.destroy();
  editor = undefined;
  ready.value = false;
}
function remount() {
  plan = readPlan(editor.exportPlan()).plan;
  dispose();
  mount();
}
function add() {
  editor.createFanSection({ rows: 5, firstRowSeats: 10, angle: 90 });
  editor.fit();
}
function brush() {
  editor.setZone(vipId);
  editor.setBrush("整排");
}
function select() {
  editor.setTool("select");
}
function undo() {
  editor.undo();
}
function redo() {
  editor.redo();
}
onMounted(mount);
onBeforeUnmount(dispose);
</script>
<template>
  <main>
    <header>
      <strong>Vue {{ version }} · 场馆编辑器</strong>
      <span>全场 {{ total }} 座</span><span>贵宾席 {{ vip }} 座</span
      ><span>已选 {{ selection }}</span>
    </header>
    <nav>
      <button :disabled="!ready || total > 0" @click="add">添加扇形看台</button>
      <button :disabled="!ready" @click="select">选择</button>
      <button :disabled="!ready" @click="brush">整排刷贵宾席</button>
      <button :disabled="!ready" @click="undo">撤销</button>
      <button :disabled="!ready" @click="redo">重做</button>
      <button :disabled="!ready" @click="remount">保存并重挂</button>
      <span>{{ message }}</span>
    </nav>
    <div ref="host" class="canvas"></div>
  </main>
</template>
<style>
body {
  margin: 0;
  background: #f4f9f8;
  color: #16332e;
  font: 14px system-ui;
}
main {
  display: flex;
  flex-direction: column;
  height: 100vh;
}
nav,
header {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 24px;
  background: white;
  border-bottom: 1px solid #dce8e5;
}
strong {
  margin-right: auto;
  font-size: 18px;
}
button {
  border: 1px solid #bedad4;
  background: #fff;
  border-radius: 6px;
  padding: 8px 15px;
  cursor: pointer;
  color: #076a60;
}
button:hover:enabled {
  background: #e2f2ed;
}
button:disabled {
  opacity: 0.55;
}
.canvas {
  flex: 1;
  min-height: 0;
}
canvas {
  display: block;
}
</style>
