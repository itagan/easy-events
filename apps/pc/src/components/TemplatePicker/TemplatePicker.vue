<script setup lang="ts">
import {
  createVenueTemplate,
  venueTemplates,
  type VenueTemplate,
} from "@ep/scenarios/templates";
import { seats } from "@itagan/venue-engine/layout";
import { world } from "@itagan/venue-engine/geometry";
defineEmits<{ choose: [name: VenueTemplate] }>();
const cards = venueTemplates.map((name) => {
  const p = createVenueTemplate(name);
  const blocks = p.areas[0].blocks;
  const colors = new Map(p.bands.map((b) => [b.id, b.color]));
  const dots = blocks.flatMap((b) =>
    seats(b).map((s) => ({ ...world(b, s), color: colors.get(s.band) })),
  );
  const count = p.areas
    .flatMap((a) => a.blocks)
    .reduce(
      (n, b) => n + (b.kind === "standing" ? b.capacity : seats(b).length),
      0,
    );
  return { name, dots, blocks, colors, count, floors: p.areas.length };
});
</script>
<template>
  <h4>从模板新建</h4>
  <div class="templates">
    <button
      v-for="c in cards"
      :key="c.name"
      :aria-label="'新建' + c.name"
      @click="$emit('choose', c.name)"
    >
      <svg viewBox="-258 -228 516 456" aria-hidden="true">
        <template v-for="b in c.blocks" :key="b.id">
          <rect
            v-if="b.kind === 'stage' || b.kind === 'standing'"
            :x="b.x - b.w / 2"
            :y="b.y - b.h / 2"
            :width="b.w"
            :height="b.h"
            rx="10"
            :fill="b.kind === 'stage' ? '#254a4c' : c.colors.get(b.band)"
          />
          <circle
            v-if="b.kind === 'table'"
            :cx="b.x"
            :cy="b.y"
            r="25"
            fill="#c3d8d5"
          />
        </template>
        <circle
          v-for="(d, i) in c.dots"
          :key="i"
          :cx="d.x"
          :cy="d.y"
          r="7"
          :fill="d.color"
        />
      </svg>
      {{ c.name }}<small>{{ c.floors }} 层 · {{ c.count }} 人</small>
    </button>
  </div>
</template>
<style scoped lang="less">
h4 {
  margin: 20px 0 10px;
}
.templates {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 9px;
}
.templates button {
  flex-direction: column;
  height: auto;
  padding: 9px 3px;
  border: 1px solid var(--line);
  gap: 4px;
}
.templates button:is(:hover, :focus-visible) {
  background: #edf8f5;
  border-color: #21877e;
}
.templates svg {
  width: 100%;
  height: 77px;
}
</style>
