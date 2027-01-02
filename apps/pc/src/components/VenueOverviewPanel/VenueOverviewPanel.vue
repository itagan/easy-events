<script setup lang="ts">
import { defineAsyncComponent } from "vue";
import { ElInputNumber } from "element-plus";
import "element-plus/es/components/input-number/style/css";
import { Check, Layers, Palette, Plus, Trash2 } from "@lucide/vue";
import type { BandEntry, VenueOverviewPanelProps } from "./type";

/** 异步加载选色器，避免首屏打包无必要弹窗资源 */
const EditorColor = defineAsyncComponent(
  () => import("../EditorColor/EditorColor.vue"),
);

/** 场馆总览与价位区检查器属性 */
defineProps<VenueOverviewPanelProps>();

/** 场馆总览与价位区检查器事件 */
const emit = defineEmits<{
  /** 修改当前区域名称 */
  "change-area-name": [event: Event];
  /** 修改当前区域标高 */
  "set-elevation": [value: number | null | undefined];
  /** 将指定价位区应用到当前选区 */
  "apply-band": [bandId: string];
  /** 切换默认/刷区价位区 */
  "select-default-band": [bandId: string];
  /** 修改价位区颜色 */
  "set-band-color": [band: BandEntry, color: string];
  /** 修改价位区名称 */
  "edit-band-name": [band: BandEntry, event: Event];
  /** 删除指定价位区 */
  "drop-band": [bandId: string];
  /** 新建价位区 */
  "add-band": [];
  /** 打开价位区管理弹窗 */
  "open-manage": [];
}>();
</script>
<template>
  <section v-if="part === 'area'">
    <h3><Layers />区域属性</h3>
    <label>区域名称</label
    ><input
      class="field"
      aria-label="区域名称"
      :value="areaName"
      @change="emit('change-area-name', $event)"
      maxlength="24"
    />
    <label>楼层标高 (m)</label>
    <ElInputNumber
      controls-position="right"
      :step="0.1"
      aria-label="楼层标高 (m)"
      :model-value="areaElevation"
      style="width: 100%"
      @change="(v) => emit('set-elevation', v)"
    />
    <div class="metric">
      <span>区域座位数</span
      ><strong>{{ areaSeatCount }} <small>座</small></strong>
    </div>
  </section>
  <section v-else :class="{ compact: selectedIdsCount > 0 }">
    <h3>
      <Palette />{{ selectedIdsCount > 0 ? "指定价位区" : "价位区"
      }}<span class="space" /><small v-if="!selectedIdsCount">全场分布</small>
    </h3>
    <div v-if="!selectedIdsCount" class="distribution">
      <span
        v-for="b in bands"
        :key="b.id"
        :style="{ flex: bandCounts[b.id] || 0, background: b.color }"
      />
    </div>
    <div class="bands" v-if="tool !== 'brush' && !quickBands">
      <button
        v-for="b in bands"
        :key="b.id"
        :class="{ chosen: b.id === activeBand }"
        @click="emit('apply-band', b.id)"
      >
        <b :style="{ background: b.color }" />{{ b.name
        }}<span class="space" /><span>{{ bandCounts[b.id] || 0 }}</span
        ><Check v-if="b.id === activeBand" /><span class="blank" v-else />
      </button>
    </div>
    <div class="ink-list" v-else>
      <div
        v-for="b in bands"
        :key="b.id"
        :class="{ chosen: defaultBand === b.id }"
        @click="emit('select-default-band', b.id)"
      >
        <EditorColor
          :label="b.name + '颜色'"
          :color="b.color"
          @change="emit('set-band-color', b, $event)"
        />
        <input
          class="ink-name"
          :value="b.name"
          :aria-label="b.name + '名称'"
          maxlength="16"
          @change="emit('edit-band-name', b, $event)"
        />
        <button
          :aria-label="(quickBands ? '默认价位 ' : '刷区 ') + b.name"
          :title="'使用' + b.name"
        >
          {{ bandCounts[b.id] || 0 }}<Check v-if="b.id === defaultBand" /><span
            class="blank"
            v-else
          />
        </button>
        <button
          v-if="quickBands"
          class="remove-band"
          :disabled="!canDropBand(b.id)"
          :aria-label="'删除价位区 ' + b.name"
          :title="
            canDropBand(b.id)
              ? '删除价位区'
              : '保留最后一个或仍有关联的价位区'
          "
          @click.stop="emit('drop-band', b.id)"
        >
          <Trash2 />
        </button>
      </div>
      <button class="outline wide" v-if="!manageOpen" @click="emit('add-band')">
        <Plus />添加价位区
      </button>
    </div>
    <button class="outline wide" @click="emit('open-manage')">
      <Palette />管理价位区
    </button>
    <p v-if="!selectedIdsCount && tool !== 'seat' && tool !== 'brush'">
      新建座位默认归入「{{ defaultName }}」。切换到选座工具可批量调整。
    </p>
  </section>
</template>
