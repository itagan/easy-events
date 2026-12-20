<script setup lang="ts">
import { computed } from "vue";
const props = defineProps<{
  mode: number;
  balcony: boolean;
  color: string;
  zoom: number;
}>();
defineEmits<{ (e: "change", i: number): void }>();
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
  /**
 * 向场景图形容器追加绘制矩形或椭圆占位元素。
 */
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
        props.balcony ? "#b7a6dd" : top ? "#463274" : "#7963b4",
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
            "#7963b4",
            r + 1 + " 排 " + (c + 1) + " 座",
          );
        }
    for (let c = 0; c < 6; c++) {
      const x = (c - 2.5) * 32;
      add(
        x,
        532 - (x * x) / 1050,
        -x / 10,
        "#7963b4",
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
  <svg class="hall" viewBox="-557 0 1114 660" @click="$emit('change', 0)">
    <g
      :transform="
        'translate(0 330) scale(' + zoom / 100 + ') translate(0 -330)'
      "
    >
      <g class="stage">
        <rect x="-211" y="58" width="422" height="66" rx="6" fill="#302553" />
        <text y="97" fill="white" font-size="16" letter-spacing="5">舞台</text>
      </g>
      <g v-if="mode === 1">
        <rect
          x="-122"
          y="306"
          width="244"
          height="177"
          rx="3"
          fill="#f0edff"
          fill-opacity=".68"
          stroke="#7051c4"
          stroke-width="1.6"
        />
        <path d="M0 306v-11" stroke="#7051c4" />
        <circle
          cy="291"
          r="5"
          fill="white"
          stroke="#7051c4"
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
          stroke="#7051c4"
          stroke-width="1.5"
        />
      </g>
      <rect
        v-if="mode === 2"
        x="-64"
        y="314"
        width="128"
        height="74"
        rx="4"
        fill="#e8e2ff"
        stroke="#6849b3"
        stroke-width="1.5"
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
        @click.stop="$emit('change', balcony ? 0 : mode === 1 ? 2 : 1)"
      >
        <title>{{ s.label }}</title>
        <rect
          x="-7.4"
          y="-7.4"
          width="14.8"
          height="14.8"
          rx="3.8"
          :fill="mode === 2 && s.selected ? color : s.fill"
        />
        <path
          v-if="mode === 2 && s.selected"
          d="M-3 0l2 2 4-5"
          fill="none"
          stroke="white"
          stroke-width="1.6"
          stroke-linecap="round"
        />
        <circle
          v-if="s.access"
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
