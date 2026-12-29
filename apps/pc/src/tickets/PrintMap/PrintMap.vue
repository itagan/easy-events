<script setup lang="ts">
import {
  ElButton,
  ElCheckbox,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { geometry } from "@itagan/venue-engine/layout";
import { world, polygonPoints } from "@itagan/venue-engine/geometry";
import { type Binding, type Stock, usage } from "../stock";
import { inventory } from "../sales";
import { resolveDisabledSeatColor } from "../../../../../config/seat-status";
import type { Plan } from "@itagan/venue-engine";
const props = defineProps<Binding & { stock: Stock }>();
const emit = defineEmits(["close"]);
const paper = ref("A4"),
  vertical = ref(false),
  eco = ref(false),
  sales = ref(true),
  holds = ref(true),
  names = ref(false);
const time = new Date().toLocaleString();
const used = computed(() => usage(props.stock));
const places = inventory(props.map).filter((p) => !p.standing);
const disabledIds = new Set(places.filter((p) => p.disabled).map((p) => p.id));
const disabledSeatColor = resolveDisabledSeatColor(
  (props.map as Plan & { disabledSeatColor?: string }).disabledSeatColor,
);
const pages = props.map.areas.map((area, index) => {
  const shapes = area.blocks.map(geometry);
  const corners = shapes.flatMap(({ b, w, h, cy }) =>
    [-1, 1].flatMap((i) =>
      [-1, 1].map((j) => world(b, { x: (w * i) / 2, y: cy + (h * j) / 2 })),
    ),
  );
  const xs = corners.map((c) => c.x),
    ys = corners.map((c) => c.y);
  const x = Math.min(0, ...xs),
    y = Math.min(0, ...ys);
  const rows = places.filter((p) => p.index === index);
  return {
    area,
    shapes,
    rows,
    view: [
      x - 10,
      y - 10,
      Math.max(0, ...xs) - x + 20,
      Math.max(0, ...ys) - y + 20,
    ].join(" "),
  };
});
const appendix = computed(() =>
  sales.value
    ? places.filter(
        (p) =>
          (holds.value && props.stock.holds[p.id]) ||
          (names.value && used.value.sold.has(p.id)),
      )
    : [],
);
const colors = new Map(props.map.bands.map((b) => [b.id, b.color]));
/**
 * 查找指定席位对应的显示编码文本。
 *
 * @param id 席位唯一标识
 * @returns 席位编码
 */
function code(id: string) {
  if (disabledIds.has(id)) return "禁";
  if (!sales.value) return "";
  return used.value.sold.has(id)
    ? "售"
    : props.stock.holds[id]
      ? "留"
      : used.value.seats.has(id)
        ? "锁"
        : "";
}
/**
 * 计算席位在打印图上的填充颜色。
 *
 * @param id 席位唯一标识
 * @param band 所属价位区 ID
 * @returns 颜色值
 */
function fill(id: string, band: string) {
  if (eco.value) return "white";
  if (disabledIds.has(id)) return disabledSeatColor;
  return (
    (code(id) === "售"
      ? "#385071"
      : code(id) === "留"
        ? "#ca721c"
        : code(id) === "锁"
          ? "#7363b9"
          : colors.get(band)) || "#8faaa8"
  );
}
/**
 * 调用浏览器打印能力输出场馆座位分布图。
 */
function print() {
  const css = document.createElement("style");
  css.textContent =
    "@page {size:" +
    paper.value +
    (vertical.value ? " portrait" : " landscape") +
    ";margin:10mm}";
  document.head.append(css);
  try {
    window.print();
  } finally {
    css.remove();
  }
}
const panel = ref<HTMLElement>();
onMounted(() => panel.value?.focus());
onBeforeUnmount(() =>
  document.querySelector<HTMLButtonElement>(".printTrigger")?.focus(),
);
</script>
<template>
  <Teleport to="body">
    <div
      class="printView"
      tabindex="-1"
      ref="panel"
      @keydown.esc.stop="emit('close')"
    >
      <div class="printTools">
        <ElButton @click="emit('close')">返回售控</ElButton>
        <ElSelect v-model="paper" aria-label="纸型" data-testid="print-paper-select" :teleported="false" style="width: 100px">
          <ElOption value="A4" label="A4" />
          <ElOption value="Letter" label="Letter" />
        </ElSelect>
        <ElSelect v-model="sales" aria-label="打印内容" data-testid="print-content-select" :teleported="false" style="width: 112px">
          <ElOption :value="true" label="销售状态" />
          <ElOption :value="false" label="场馆图" />
        </ElSelect>
        <ElCheckbox v-model="vertical" label="纵向" />
        <ElCheckbox v-model="eco" label="省墨" />
        <template v-if="sales">
          <ElCheckbox v-model="holds" label="保留附录" />
          <ElCheckbox v-model="names" label="已售观众附录" />
        </template>
        <ElButton type="primary" @click="print">打印 / 保存 PDF</ElButton>
      </div>
      <article
        v-for="page in pages"
        :key="page.area.id"
        :style="{
          aspectRatio:
            paper === 'A4'
              ? vertical
                ? '210/297'
                : '297/210'
              : vertical
                ? '8.5/11'
                : '11/8.5',
          maxWidth: vertical ? '680px' : '980px',
        }"
      >
        <h2>{{ map.name }} · {{ page.area.name }}</h2>
        <div>
          {{ show.name }} {{ show.startsAt?.replace("T", " ") }} ·
          {{ sales ? "销售状态" : "场馆图" }} · {{ time }}
        </div>
        <svg
          :viewBox="page.view"
          text-anchor="middle"
          dominant-baseline="central"
        >
          <g
            v-for="{ b, list } in page.shapes"
            :key="b.id"
            :transform="
              'translate(' + b.x + ' ' + b.y + ') rotate(' + b.rotation + ')'
            "
          >
            <template v-if="b.kind !== 'rows'">
              <g
                v-if="b.kind !== 'text'"
                :fill="
                  b.kind === 'boundary' ? 'none' : eco ? 'white' : '#edf3f3'
                "
                stroke="#66817e"
              >
                <polygon
                  v-if="b.polygon"
                  :points="
                    polygonPoints(b)
                      ?.map((p) => p.x + ',' + p.y)
                      .join(' ')
                  "
                />
                <circle
                  v-else-if="b.kind === 'table' && b.tableShape !== 'rect'"
                  :r="b.w / 2"
                />
                <rect
                  v-else
                  :x="-b.w / 2"
                  :y="-b.h / 2"
                  :width="b.w"
                  :height="b.h"
                  rx="4"
                />
              </g>
              <text
                font-size="12"
                :y="b.kind === 'boundary' ? -b.h / 2 - 5 : 0"
              >
                {{ b.name }}
                {{ b.kind === "standing" ? b.capacity + "人" : "" }}
              </text>
            </template>
            <g
              v-for="s in list"
              :key="s.id"
              :transform="
                'translate(' + s.x + ' ' + s.y + ') rotate(' + -b.rotation + ')'
              "
            >
              <circle
                r="8"
                :fill="fill(s.id, s.band)"
                stroke="#344847"
                :stroke-width="s.accessible ? 2 : 0.5"
              />
              <text :fill="eco ? 'black' : 'white'" font-size="6">
                {{
                  code(s.id) ||
                  (s.accessible ? "轮" : s.companion ? "伴" : s.row + s.num)
                }}
              </text>
            </g>
          </g>
        </svg>
        <div>
          指定座 {{ page.rows.length }} · 轮椅位
          {{ page.rows.filter((p) => p.accessible).length }}
          <template v-if="sales">
            · 已售 {{ page.rows.filter((p) => code(p.id) === "售").length }} ·
            预留 {{ page.rows.filter((p) => code(p.id) === "留").length }} ·
            锁座 {{ page.rows.filter((p) => code(p.id) === "锁").length }} ·
            禁用 {{ page.rows.filter((p) => code(p.id) === "禁").length }} ·
            空闲 {{ page.rows.filter((p) => !code(p.id)).length }}</template
          >
        </div>
        <div>
          <span v-for="b in map.bands" :key="b.id"
            ><b :style="{ color: eco ? 'black' : b.color }">●</b> {{ b.name }}
            <template v-if="sales"
              >{{
                page.rows.filter((p) => p.band === b.id && code(p.id) === "售")
                  .length
              }}
              / </template
            >{{ page.rows.filter((p) => p.band === b.id).length }}　</span
          >
        </div>
      </article>
      <article v-if="appendix.length" class="appendix">
        <h2>{{ show.name }} · 指定座附录</h2>
        <p v-for="p in appendix" :key="p.id">
          {{ p.area }} · {{ p.section }} · {{ p.label }}　{{
            stock.holds[p.id]
              ? "预留 · " + (stock.holds[p.id].reason || "未填原因")
              : "已售 · " + (stock.orders[used.sold.get(p.id)!]?.guest ?? "—")
          }}
        </p>
      </article>
    </div></Teleport
  >
</template>
<style scoped lang="less">
.printView {
  position: fixed;
  inset: 0;
  z-index: 3000;
  overflow: auto;
  background: #e8efee;
  color: #223e3d;
  font-size: 14px;

  article {
    background: white;
    margin: 20px auto;
    padding: 28px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h2 {
    margin: 0;
  }

  svg {
    flex: 1;
    width: 100%;
    min-height: 0;
    height: 0;
  }

  .appendix {
    max-width: 980px;
    display: block;
  }
}

.printTools {
  display: flex;
  align-items: center;
  gap: 16px;
  justify-content: center;
  padding: 15px;
  background: white;
  position: sticky;
  top: 0;
  flex-wrap: wrap;

  select {
    width: auto;
  }
}

@media print {
  :global(body:has(.printView)),
  :global(html:has(.printView)) {
    height: auto;
    overflow: visible;
    min-width: 0;
  }

  :global(body:has(.printView) > :not(.printView)),
  .printTools {
    display: none !important;
  }

  .printView {
    position: static;
    background: white;
    overflow: visible;
    print-color-adjust: exact;

    article {
      margin: 0;
      padding: 0;
      max-width: none !important;
      aspect-ratio: auto !important;
      height: 95vh;
      break-after: page;

      &:last-child {
        break-after: auto;
      }

      &.appendix {
        height: auto;
      }
    }
  }
}
</style>
