<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { ElDialog, ElInputNumber } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input-number/style/css";
import { X } from "@lucide/vue";
import { capacity, seats } from "@itagan/venue-engine/layout";
import { world, type Point } from "@itagan/venue-engine/geometry";
import { stadiumLayers, type StadiumOptions } from "@itagan/venue-engine/core";
import type { Editor } from "../../editor";
const props = defineProps<{ ed: Editor; center: Point; anchor: string }>();
const emit = defineEmits<{ close: []; created: [spacing: number] }>();
const options = reactive<StadiumOptions>({
  shape: "circle",
  count: 12,
  sweep: 360,
  spacing: 3,
  rotation: 0,
  rows: 8,
  cols: 12,
  length: 54,
  width: 32,
  straight: 3,
  aisle: 1.2,
  tiers: 1,
  height: 6,
  setback: 3,
  rise: 0.3,
});
const shapes = ["circle", "ellipse", "racetrack"] as const;
const shapeLabels: Record<StadiumOptions["shape"], string> = {
  circle: "圆形",
  ellipse: "椭圆形",
  racetrack: "跑道式",
};
const presets = [
  ["整环", 360, 12],
  ["马蹄形", 270, 9],
  ["半环", 180, 6],
] as const;
const error = ref(""),
  floor = ref(0);
watch(
  () => options.tiers,
  () => (floor.value = 0),
);
type Field = [
  Exclude<keyof StadiumOptions, "shape">,
  string,
  number,
  number,
  number?,
];
const fields = computed(() => {
  const f: Field[] = [];
  if (options.shape === "circle")
    f.push(
      ["count", "扇区数量", 2, 36],
      ["spacing", "区间通道 (°)", 0, 90, 0.1],
      ["sweep", "覆盖角度 (°)", 20, 360, 0.1],
      ["cols", "每区首排座数", 1, 150],
    );
  else {
    f.push(
      ["length", "内圈长轴 (m)", 8, 300, 0.1],
      ["width", "内圈短轴 (m)", 6, 240, 0.1],
      [
        "count",
        options.shape === "racetrack" ? "两端弯道总区数" : "扇区数量",
        4,
        36,
        options.shape === "racetrack" ? 2 : 1,
      ],
      ["aisle", "通道宽度 (m)", 0, 10, 0.1],
    );
    if (options.shape === "racetrack") f.push(["straight", "每侧直道区数", 1, 12]);
  }
  f.push(
    ["rows", "每区排数", 1, 100],
    ["rotation", "整体旋转 (°)", -360, 360, 0.1],
    ["tiers", "楼座层数", 1, 5],
    ["rise", "逐排升高 (m)", 0, 1, 0.01],
  );
  if (options.tiers > 1)
    f.push(
      ["height", "层高 (m)", 1, 50, 0.1],
      ["setback", "每层外退 (m)", 0, 50, 0.1],
    );
  return f;
});
const model = computed(() => {
  try {
    const layers = stadiumLayers(
      options,
      props.ed.plan.value.metersPerUnit,
      props.ed.band.value,
      { x: 0, y: 0 },
    );
    const counts = layers.map((layer) =>
      layer.reduce((n, b) => n + capacity(b), 0),
    );
    return { layers, counts, total: counts.reduce((a, b) => a + b, 0) };
  } catch (e) {
    return { warning: (e as Error).message };
  }
});
const picture = computed(() => {
  const layer = model.value.layers?.[floor.value];
  if (!layer) return;
  let w = 1,
    h = 1;
  const paths = layer.map((b) =>
    seats(b)
      .map((s) => {
        const { x, y } = world(b, s);
        w = Math.max(w, Math.abs(x));
        h = Math.max(h, Math.abs(y));
        return "M" + Math.round(x) + " " + Math.round(y) + "h0.01";
      })
      .join(""),
  );
  return { paths, box: [-w - 25, -h - 25, 2 * w + 50, 2 * h + 50].join(" ") };
});
function submit() {
  try {
    props.ed.createStadium(options, props.center);
    emit("created", options.shape === "circle" ? options.spacing : 0);
  } catch (e) {
    error.value = (e as Error).message;
  }
}
</script>
<template>
  <ElDialog
    :model-value="true"
    aria-label="环形看台"
    width="min(834px, 95vw)"
    :show-close="false"
    append-to-body
    align-center
    class="ringBuilderDialog"
    @close="emit('close')"
  >
    <form @submit.prevent="submit" @input="error = ''">
      <div class="heading">
        <strong>体育场看台</strong>
        <div class="modes">
          <button
            type="button"
            v-for="shape in shapes"
            :key="shape"
            :class="{ on: options.shape === shape }"
            @click="
              options.shape = shape;
              options.count = shape === 'racetrack' ? 8 : 12;
              error = '';
            "
          >
            {{ shapeLabels[shape] }}
          </button>
        </div>
        <button type="button" aria-label="关闭环形看台" @click="emit('close')">
          <X />
        </button>
      </div>
      <div class="body">
        <div class="preview">
          <div class="floors" v-if="model.layers && model.layers.length > 1">
            <button
              type="button"
              v-for="(_, i) in model.layers"
              :key="i"
              :class="{ on: i === floor }"
              @click="floor = i"
            >
              {{ i + 1 }} 层
            </button>
          </div>
          <svg v-if="picture" :viewBox="picture.box">
            <path
              v-for="(path, i) in picture.paths"
              :key="i"
              :d="path"
              fill="none"
              stroke-linecap="round"
              stroke-width="14"
              :stroke="i === picture.paths.length - 1 ? '#e07e37' : '#138777'"
            />
            <path d="M-10 0H10M0 -10V10" stroke="#689791" stroke-width="3" />
          </svg>
          <span v-else>{{ model.warning }}</span>
          <small v-if="picture && model.counts"
            >{{ picture.paths.length }} 区 ·
            {{ model.counts[floor].toLocaleString() }} 座 · 标高
            {{
              Number(
                (ed.area.value.elevation + floor * options.height).toFixed(2),
              )
            }}
            m</small
          >
        </div>
        <div class="config">
          <div v-if="options.shape === 'circle'" class="modes">
            <button
              type="button"
              v-for="[label, sweep, count] in presets"
              :key="label"
              :class="{ on: options.sweep === sweep }"
              @click="
                Object.assign(options, { sweep, count });
                error = '';
              "
            >
              {{ label }}
            </button>
          </div>
          <div class="grid">
            <label v-for="[key, label, min, max, step] in fields" :key="key"
              >{{ label
              }}<ElInputNumber
                controls-position="right"
                v-model="options[key]"
                :min="min"
                :max="max"
                :step="step || 1"
                style="width: 100%; margin-top: 7px"
            /></label>
          </div>
          <small
            >中心 · {{ anchor }}<br />首层放入「{{
              ed.area.value.name
            }}」，上层新建独立区域。</small
          >
        </div>
      </div>
      <div class="foot">
        <span v-if="error" role="alert">{{ error }}</span
        ><span v-else-if="model.layers"
          ><strong>{{ model.total.toLocaleString() }}</strong> 座 ·
          {{ model.layers.length }} 层 · 各区可独立编辑</span
        >
        <div class="space" />
        <button type="button" @click="emit('close')">取消</button
        ><button class="primary" :disabled="!model.layers">生成看台</button>
      </div>
    </form>
  </ElDialog>
</template>
<style>
.ringBuilderDialog.el-dialog {
  padding: 0;
  border-radius: 16px;
  overflow: hidden;
  color: #1e3837;
  box-shadow: 0 24px 72px #122d3433;
}
.ringBuilderDialog .el-dialog__header {
  display: none;
}
.ringBuilderDialog .el-dialog__body {
  padding: 0;
}
</style>
<style scoped>
.heading,
.foot,
.modes {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.heading {
  font-size: 17px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--line);
}
.body {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 24px;
  padding: 22px;
}
.preview {
  position: relative;
  display: grid;
  place-items: center;
  padding: 48px 14px 38px;
  border-radius: 12px;
  background:
    radial-gradient(#d9e6e3 1px, transparent 1px) 0 0/14px 14px,
    #f4f8f7;
  text-align: center;
}
.preview small {
  position: absolute;
  bottom: 11px;
}
svg:not(.lucide) {
  width: 100%;
  max-height: 370px;
}
small {
  color: #506f6e;
  font-size: 12px;
}
.modes {
  padding: 4px;
  border-radius: 8px;
  background: #eff4f3;
}
.modes button {
  flex: 1;
  background: none;
  font-size: 13px;
}
.modes .on {
  background: white;
  color: #05695f;
  box-shadow: 0 1px 4px #002d241a;
  font-weight: 600;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 14px;
  margin: 12px 0;
}
label {
  font-size: 13px;
}
input {
  display: block;
  width: 100%;
  padding: 9px;
  border-radius: 6px;
  border: 1px solid #d5e1de;
  margin-top: 7px;
  font-size: 14px;
}
.foot {
  border-top: 1px solid var(--line);
  padding: 15px 22px;
  font-size: 13px;
}
.foot strong {
  color: #05695f;
  font-size: 16px;
}
.foot .primary {
  padding: 0 18px;
}
[role="alert"] {
  color: #b75312;
}
.floors {
  position: absolute;
  top: 12px;
  display: flex;
  gap: 4px;
}
.floors button {
  font-size: 12px;
  height: 28px;
}
.floors .on {
  background: #08776d;
  color: white;
}
.config small {
  line-height: 1.6;
}
.heading .modes {
  width: 285px;
}
</style>
