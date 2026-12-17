<script setup lang="ts">
import { computed, ref } from "vue";
import {
  numberingPreview,
  validate,
  type NumberingOptions,
} from "@ep/venue-core";
import { rowIndex } from "@ep/venue-model";
import type { Editor } from "./editor";
const props = defineProps<{ editor: Editor }>();
const start = ref("1"),
  options = ref<NumberingOptions>({
    mode: "数字",
    order: "从上到下",
    start: 1,
    first: 1,
    reverse: false,
  });
const preview = computed(() =>
  numberingPreview(props.editor.selected.value, {
    ...options.value,
    start: rowIndex(options.value.mode, start.value.trim()),
  }),
);
function apply() {
  const ed = props.editor;
  const patches = new Map(preview.value.map((r) => [r.id, r.patch]));
  const draft = ed.exportPlan();
  for (const block of draft.areas[ed.index.value].blocks)
    Object.assign(block, patches.get(block.id));
  const error = validate(draft);
  if (error) return ed.notify(error);
  ed.edit(() => {
    for (const block of ed.selected.value)
      Object.assign(block, patches.get(block.id));
  });
  ed.notify("已连续编排 " + patches.size + " 个排块");
}
</script>
<template>
  <div class="numbering">
    <h3>跨排块连续编号</h3>
    <label>编排方式</label>
    <select
      class="field"
      aria-label="编排方式"
      :value="options.acrossAisle ? '座号接续' : '排号接续'"
      @change="
        options.acrossAisle =
          ($event.target as HTMLSelectElement).value === '座号接续';
        options.order = options.acrossAisle ? '从左到右' : '从上到下';
      "
    >
      <option value="排号接续">前后排块 · 排号接续</option>
      <option value="座号接续">并排排块 · 同排座号接续</option>
    </select>
    <label>统一分区名称</label>
    <input
      class="field"
      aria-label="统一分区名称"
      placeholder="留空保留原分区"
      maxlength="28"
      v-model="options.section"
    />
    <label>排块顺序</label>
    <select class="field" aria-label="排块顺序" v-model="options.order">
      <option
        v-for="o in ['从上到下', '从下到上', '从左到右', '从右到左']"
        :key="o"
      >
        {{ o }}
      </option>
    </select>
    <div class="pair">
      <div>
        <label>排号类型</label
        ><select
          class="field"
          aria-label="批量排号类型"
          v-model="options.mode"
          @change="start = options.mode === '数字' ? '1' : 'A'"
        >
          <option>数字</option>
          <option>字母</option>
          <option>跳过 I 和 O</option>
        </select>
      </div>
      <div>
        <label>首排排号</label
        ><input
          class="field"
          aria-label="批量首排排号"
          maxlength="4"
          v-model="start"
        />
      </div>
      <div>
        <label>起始座号</label
        ><input
          class="field"
          aria-label="批量起始座号"
          type="number"
          min="1"
          max="9999"
          v-model.number="options.first"
        />
      </div>
      <div>
        <label>座号方向</label
        ><select
          class="field"
          aria-label="批量座号方向"
          v-model="options.reverse"
        >
          <option :value="false">沿绘制方向</option>
          <option :value="true">反向</option>
        </select>
      </div>
    </div>
    <div class="ranges">
      <div v-for="r in preview" :key="r.id">
        <span>{{ r.name }} · {{ r.oldRange }} →</span
        ><strong>{{ r.range }}</strong>
      </div>
    </div>
    <p>
      {{
        preview.length
          ? options.acrossAisle
            ? "每排跨过道连续编号，保留删座缺口和自定义排号。"
            : "按排块中心排序，保留单座自定义排号和各排块的编号规则。"
          : options.acrossAisle
            ? "需要排数相同、各自每排等宽的排块。请检查排座号范围 1 至 9999。"
            : "请检查起始号，数字范围为 1 至 9999。"
      }}
    </p>
    <button class="outline wide" :disabled="!preview.length" @click="apply">
      应用连续编号
    </button>
  </div>
</template>
<style scoped>
.numbering {
  border-top: 1px solid var(--line);
  margin-top: 16px;
  padding-top: 16px;
}
.ranges {
  max-height: 135px;
  overflow: auto;
  background: #f3f8f7;
  margin-top: 12px;
  border-radius: 7px;
}
.ranges div {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  padding: 7px 10px;
}
.ranges span {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.ranges strong {
  white-space: nowrap;
  color: #07695e;
}
button {
  margin-top: 10px;
}
</style>
