<script setup lang="ts">
import { computed, ref } from "vue";
const props = defineProps<{
  mode: number;
  balcony: boolean;
  colors: string[];
  assigned: Record<number, number>;
  selection: number[];
  zoom: number;
}>();
const emit = defineEmits<{
  (e: "change", i: number): void;
  (e: "select", ids: number[]): void;
}>();
const map = ref<SVGGElement>();
const box = ref<{ x: number; y: number; width: number; height: number } | null>(
  null,
);
let origin: DOMPoint,
  base: number[] = [];
function point(e: PointerEvent) {
  return new DOMPoint(e.clientX, e.clientY).matrixTransform(
    map.value!.getScreenCTM()!.inverse(),
  );
}
function down(e: PointerEvent) {
  if (props.mode !== 2) return;
  origin = point(e);
  base = e.shiftKey ? props.selection : [];
  (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
  box.value = { x: origin.x, y: origin.y, width: 0, height: 0 };
}
function move(e: PointerEvent) {
  if (!box.value) return;
  const p = point(e);
  box.value = {
    x: Math.min(p.x, origin.x),
    y: Math.min(p.y, origin.y),
    width: Math.abs(p.x - origin.x),
    height: Math.abs(p.y - origin.y),
  };
}
function end(e: PointerEvent) {
  if (!box.value) return;
  move(e);
  const { x, y, width, height } = box.value!;
  const single = width + height < 5;
  const ids = new Set(base);
  layout.value.items.forEach((s, i) => {
    if (
      single
        ? Math.hypot(s.x - x, s.y - y) < 9
        : s.x >= x && s.x <= x + width && s.y >= y && s.y <= y + height
    ) {
      const id = i + (props.balcony ? 380 : 0);
      if (single && ids.has(id)) ids.delete(id);
      else ids.add(id);
    }
  });
  emit("select", [...ids]);
  box.value = null;
}
const selected = computed(() => new Set(props.selection));
function seatId(i: number) {
  return i + (props.balcony ? 380 : 0);
}
const layout = computed(() => {
  const items: {
    x: number;
    y: number;
    angle: number;
    fill: string;
    selected: boolean;
    access: boolean;
    label: string;
    center: boolean;
  }[] = [];
  const letters: { x: number; y: number; label: string }[] = [];
  function add(
    x: number,
    y: number,
    angle: number,
    fill: string,
    label: string,
    center = false,
    selected = false,
    access = false,
  ) {
    items.push({ x, y, angle, fill, label, center, selected, access });
  }
  for (let r = 0; r < (props.balcony ? 5 : 11); r++) {
    const top = r < 4,
      n = props.balcony ? 18 : top ? 26 : 30;
    const Y = props.balcony
      ? 265 + r * 26
      : top
        ? 206 + 23 * r
        : 328 + (r - 4) * 23;
    const row = String.fromCharCode(65 + r);
    for (let c = 0; c < n; c++) {
      const limit = props.balcony ? 5 : top ? 8 : 9,
        side = c < limit ? -1 : c >= n - limit ? 1 : 0;
      const x = (c - (n - 1) / 2) * 19 + side * 24,
        y = Y - (x * x) / 2550;
      const center = side === 0 && !top && !props.balcony,
        selected = center && r <= 6 && c >= 12 && c <= 17;
      const num = c + 1 - (side < 0 ? 0 : side === 0 ? limit : n - limit);
      add(
        x,
        y,
        -x / 22,
        props.colors[props.balcony ? 2 : top ? 0 : 1],
        row + " 排 " + num + " 座",
        center,
        selected,
      );
      if (c === limit - 1 || c === n - limit)
        letters.push({ x: x - side * 21, y: y + 4, label: row });
    }
  }
  if (!props.balcony) {
    for (const side of [-1, 1])
      for (let r = 0; r < 6; r++)
        for (let c = 0; c < 5; c++) {
          const a = (c - 2) * 0.09,
            rad = 186 + r * 22;
          add(
            side * (293 + rad * Math.sin(0.49 + a)),
            105 + rad * Math.cos(0.49 + a),
            -side * (0.49 + a) * 57.3,
            props.colors[1],
            r + 1 + " 排 " + (c + 1) + " 座",
          );
        }
    for (let c = 0; c < 6; c++) {
      const x = (c - 2.5) * 32;
      add(
        x,
        532 - (x * x) / 1050,
        -x / 10,
        props.colors[1],
        "无障碍席 " + (c + 1),
        false,
        false,
        true,
      );
    }
  }
  return { items, letters };
});
</script>
<template>
  <svg
    class="hall"
    viewBox="-557 0 1114 660"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="box = null"
    @click="mode !== 2 && $emit('change', 0)"
  >
    <g
      ref="map"
      :transform="
        'translate(0 330) scale(' + zoom / 100 + ') translate(0 -330)'
      "
    >
      <g class="stage">
        <path
          d="M-209 47H209Q216 47 216 54V104Q216 111 209 112Q0 144 -209 112Q-216 111 -216 104V54Q-216 47 -209 47"
          fill="#193c40"
        />
        <path
          d="M-197 102 Q0 131 197 102"
          stroke="#59b6a5"
          stroke-width="2"
          fill="none"
        />
        <text
          y="88"
          fill="white"
          font-size="17"
          font-weight="600"
          letter-spacing="6"
        >
          主舞台
        </text>
        <g v-if="!balcony" fill="#617579" font-weight="500" font-size="13">
          <text x="-202" y="493">左区</text>
          <text y="506">中区</text>
          <text x="202" y="493">右区</text>
        </g>
      </g>
      <g v-if="mode === 1">
        <rect
          x="-122"
          y="306"
          width="244"
          height="177"
          rx="3"
          fill="#d6f3ee"
          fill-opacity=".68"
          stroke="#08776d"
          stroke-width="1.6"
        />
        <path d="M0 306v-11" stroke="#08776d" />
        <circle
          cy="291"
          r="5"
          fill="white"
          stroke="#08776d"
          stroke-width="1.6"
        />
        <rect
          v-for="(p, i) in [
            [-122, 306],
            [122, 306],
            [-122, 483],
            [122, 483],
          ]"
          :key="'h' + i"
          :x="p[0] - 4"
          :y="p[1] - 4"
          width="8"
          height="8"
          rx="1"
          fill="white"
          stroke="#08776d"
          stroke-width="1.5"
        />
      </g>
      <rect
        v-if="box"
        v-bind="box"
        stroke="#007a70"
        fill="#007a701a"
        stroke-dasharray="5 3"
      />
      <text
        v-for="(l, i) in layout.letters"
        :key="'l' + i"
        :x="l.x"
        :y="l.y"
        font-size="10"
        fill="#777386"
      >
        {{ l.label }}
      </text>
      <g
        v-for="(s, i) in layout.items"
        :key="i"
        :transform="
          'translate(' + s.x + ' ' + s.y + ') rotate(' + s.angle + ')'
        "
        class="seat"
        @click.stop="
          mode !== 2 &&
          $emit('change', mode === 2 ? 2 : balcony ? 0 : mode === 1 ? 2 : 1)
        "
      >
        <title>{{ s.label }}</title>
        <rect
          x="-7.4"
          y="-7.4"
          width="14.8"
          height="14.8"
          rx="4"
          :stroke="mode === 2 && selected.has(seatId(i)) ? '#122d32' : 'none'"
          stroke-width="2"
          :fill="colors[assigned[seatId(i)]] || s.fill"
        />
        <path
          v-if="mode === 2 && selected.has(seatId(i))"
          d="M-3 0l2 2 4-5"
          fill="none"
          stroke="white"
          stroke-width="1.6"
          stroke-linecap="round"
        />
        <circle
          v-if="s.access && !(mode === 2 && selected.has(seatId(i)))"
          r="3.6"
          fill="none"
          stroke="white"
          stroke-width="1.5"
        />
      </g>
      <g v-if="!balcony" fill="#c9c8d0">
        <rect x="-320" y="523" width="28" height="28" rx="3" />
        <rect x="292" y="523" width="28" height="28" rx="3" />
      </g>
      <rect
        x="-70"
        :y="balcony ? 460 : 594"
        width="140"
        height="30"
        rx="4"
        fill="#eff9f6"
        stroke="#92baae"
        stroke-dasharray="5 4"
      />
      <text
        :y="balcony ? 480 : 614"
        fill="#446c60"
        font-size="13"
        letter-spacing="3"
      >
        门厅
      </text>
    </g>
  </svg>
</template>
