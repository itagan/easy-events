<script setup lang="ts">
defineProps<{
  cinema?: boolean;
}>();
</script>

<template>
  <div class="legend-strip" :class="{ 'is-cinema': cinema }">
    <span class="leg"><i class="swatch-sold" />已售</span>
    <span class="leg"><i class="swatch-open" />{{ cinema ? "可选" : "价位色=可选" }}</span>
    <span class="leg"><i class="swatch-selected" />{{ cinema ? "已选" : "描边=已选" }}</span>
    <span class="leg"><i class="swatch-disabled" />不可售</span>
    <span class="leg"><i class="swatch-access" />无障碍/陪同</span>
  </div>
</template>

<style scoped lang="less">
.legend-strip {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-around;
  padding: 6px 10px;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
  font-size: 11px;
  color: #4b5563;
}

.leg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.leg i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  display: inline-block;
  box-sizing: border-box;
}

.swatch-open {
  background: linear-gradient(135deg, #e98549 0%, #248d86 50%, #778bd1 100%);
}

.swatch-selected {
  background: #0f172a;
  box-shadow: inset 0 0 0 2px #fff;
  border: 1.5px solid #0f172a;
}

.swatch-sold {
  background: #d1d5db;
}

.swatch-disabled {
  background: #9ca3af;
}

.swatch-access {
  background: transparent;
  border: 1.5px solid #248d86;
}

.legend-strip.is-cinema {
  background: #f5f6f8;
  border-top: none;
  border-bottom: 1px solid #eceef2;
  color: #64748b;
}

.legend-strip.is-cinema .swatch-open {
  background: #ffffff;
  border: 1.5px solid #f59e0b;
}

.legend-strip.is-cinema .swatch-selected {
  background: #07c160;
  border: 1.5px solid #07c160;
  box-shadow: none;
}

.legend-strip.is-cinema .swatch-sold {
  background: #f87171;
}

.legend-strip.is-cinema .swatch-disabled {
  background: #ffffff;
  border: 1.5px solid #cbd5e1;
}
</style>
