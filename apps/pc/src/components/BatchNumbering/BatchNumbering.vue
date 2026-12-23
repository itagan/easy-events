<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  ElCollapse,
  ElCollapseItem,
  ElInput,
  ElInputNumber,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import {
  numberingPreview,
  rowSlots,
  describeRow,
  validate,
  type NumberingOptions,
} from "@itagan/venue-engine/core";
import { rowIndex } from "@itagan/venue-engine/layout";
import type { Editor } from "../../editor";
const props = defineProps<{ editor: Editor }>();
const start = ref("1"),
  options = ref<NumberingOptions>({
    mode: "number",
    order: "top-to-bottom",
    start: 1,
    first: 1,
    reverse: false,
  });
const fans = computed(() =>
  props.editor.selected.value.filter(
    (b) => b.kind === "rows" && b.layout === "fan",
  ),
);
/**
 * 切换批量编号模式并同步重置起止顺序与环形锚点配置。
 *
 * @param mode 目标编号模式名称
 */
function changeMode(mode: string) {
  options.value.serial = mode === "分区流水";
  options.value.ring = mode === "环形接续" ? "cw" : undefined;
  options.value.anchor = fans.value[0]?.id;
  options.value.acrossAisle = mode === "座号接续";
  options.value.order =
    mode === "座号接续" || options.value.serial ? "left-to-right" : "top-to-bottom";
  options.value.reverse = false;
  inspect.value = 1;
}
const preview = computed(() =>
  numberingPreview(props.editor.selected.value, {
    ...options.value,
    start: rowIndex(options.value.mode, start.value.trim()),
  }),
);
const inspectOpen = ref<string[]>([]);
const inspect = ref(1);
const rowLimit = computed(() =>
  Math.max(
    1,
    ...props.editor.selected.value
      .filter((b) => b.kind === "rows")
      .map((b) => b.rows),
  ),
);
watch(rowLimit, (n) => (inspect.value = Math.min(n, inspect.value || 1)));
const slices = computed(() => {
  const blocks = new Map(props.editor.selected.value.map((b) => [b.id, b]));
  return preview.value.map((item) => {
    const b = { ...blocks.get(item.id)!, ...item.patch };
    const r = (inspect.value || 1) - 1;
    const slots = rowSlots(b, r);
    return {
      id: b.id,
      name: b.name,
      section: b.section,
      row: slots[0]?.row,
      sequence: slots.length ? describeRow(slots) : "本区无此排",
    };
  });
});
/**
 * 将当前预览的批量编号规则正式应用到选中区域。
 */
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
    <ElSelect
      aria-label="编排方式"
      data-testid="bn-mode"
      :model-value="
        options.serial
          ? '分区流水'
          : options.ring
            ? '环形接续'
            : options.acrossAisle
              ? '座号接续'
              : '排号接续'
      "
      style="width: 100%"
      @change="changeMode"
    >
      <ElOption value="排号接续" label="前后排块 · 排号接续" />
      <ElOption value="分区流水" label="跨分区 · 逐区流水编号" />
      <ElOption v-if="fans.length > 1" value="环形接续" label="扇形看台 · 跨区接续" />
      <ElOption value="座号接续" label="并排排块 · 同排座号接续" />
    </ElSelect>
    <label>统一分区名称</label>
    <ElInput
      aria-label="统一分区名称"
      placeholder="留空保留原分区"
      :maxlength="28"
      v-model="options.section"
    />
    <template v-if="options.ring">
      <label>起始扇区</label>
      <ElSelect aria-label="起始扇区" data-testid="bn-anchor" v-model="options.anchor" style="width: 100%">
        <ElOption v-for="b in fans" :key="b.id" :value="b.id" :label="b.name" />
      </ElSelect>
      <label>环绕方向</label>
      <ElSelect aria-label="环绕方向" data-testid="bn-ring" v-model="options.ring" style="width: 100%">
        <ElOption value="cw" label="顺时针" />
        <ElOption value="ccw" label="逆时针" />
      </ElSelect>
    </template>
    <template v-else>
      <label>排块顺序</label>
      <ElSelect
        aria-label="排块顺序"
        data-testid="bn-order"
        v-model="options.order"
        style="width: 100%"
        @change="options.reverse = options.order === 'right-to-left'"
      >
        <ElOption
          v-for="o in [
            { value: 'top-to-bottom', label: '从上到下' },
            { value: 'bottom-to-top', label: '从下到上' },
            { value: 'left-to-right', label: '从左到右' },
            { value: 'right-to-left', label: '从右到左' },
          ]"
          :key="o.value"
          :value="o.value"
          :label="o.label"
        />
      </ElSelect>
    </template>
    <div class="pair">
      <div>
        <label>排号类型</label>
        <ElSelect
          aria-label="批量排号类型"
          data-testid="bn-row-mode"
          v-model="options.mode"
          style="width: 100%"
          @change="start = options.mode === 'number' ? '1' : 'A'"
        >
          <ElOption value="number" label="数字" />
          <ElOption value="letter" label="字母" />
          <ElOption value="letter-no-io" label="跳过 I 和 O" />
        </ElSelect>
      </div>
      <div>
        <label>首排排号</label>
        <ElInput
          aria-label="批量首排排号"
          :maxlength="4"
          v-model="start"
        />
      </div>
      <div>
        <label>起始座号</label>
        <ElInputNumber
          aria-label="批量起始座号"
          :min="1"
          :max="9999"
          controls-position="right"
          v-model="options.first"
          style="width: 100%"
        />
      </div>
      <div v-if="!options.ring">
        <label>座号方向</label>
        <ElSelect
          aria-label="批量座号方向"
          data-testid="bn-direction"
          v-model="options.reverse"
          style="width: 100%"
        >
          <ElOption :value="false" label="从左到右" />
          <ElOption :value="true" label="从右到左" />
        </ElSelect>
      </div>
    </div>
    <div
      class="fan-preview"
      v-if="(options.ring || options.serial) && preview.length"
    >
      <table>
        <thead>
          <tr>
            <th>排块</th>
            <th>首排座号</th>
            <th>末排座号</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in preview" :key="r.id">
            <td :title="r.name">{{ r.name }}</td>
            <td>{{ r.firstRange }}</td>
            <td>{{ r.lastRange }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="ranges" v-else>
      <div v-for="r in preview" :key="r.id">
        <span>{{ r.name }} · {{ r.oldRange }} →</span
        ><strong>{{ r.range }}</strong>
      </div>
    </div>
    <ElCollapse v-show="preview.length" v-model="inspectOpen" class="inspect">
      <ElCollapseItem title="逐排核对座号" name="inspect">
        <div class="row-index">
          第
          <ElInputNumber
            size="small"
            aria-label="核对第几排"
            v-model="inspect"
            :min="1"
            :max="rowLimit"
            :precision="0"
            value-on-clear="min"
          />
          排
        </div>
        <div class="sequences">
          <div v-for="line in slices" :key="line.id">
            <b
              >{{ line.name
              }}{{
                line.section && line.section !== line.name
                  ? " · " + line.section
                  : ""
              }}
              {{ line.row }}</b
            >
            <div>{{ line.sequence }}</div>
          </div>
        </div>
        <p>[座号] 为移除缺口，│ 为过道，· 为裁剪位置。</p>
      </ElCollapseItem>
    </ElCollapse>
    <p v-if="options.serial">
      {{
        preview.length
          ? "按排块顺序逐区编完再接号。各区排号从指定首排重新开始，缺口占号，过道不占号。"
          : "请检查排号和所有分区累计座号，范围为 1 至 9999。"
      }}
    </p>
    <p v-else-if="options.ring">
      {{
        preview.length
          ? "每排按实际列数跨区接续，保留删座缺口。修改座数或角度后请重新编排。"
          : "请选择同圈、同排数和排距的扇区，排座号不得超过 9999。"
      }}
    </p>
    <p v-else>
      {{
        preview.length
          ? options.acrossAisle
            ? "按各区每排实际列数接号。保留删座缺口和自定义排号，过道不占号。"
            : "按排块中心排序，保留单座自定义排号和各排块的编号规则。"
          : options.acrossAisle
            ? "需要排数相同的排块。请检查排座号范围 1 至 9999。"
            : "请检查起始号，数字范围为 1 至 9999。"
      }}
    </p>
    <button class="outline wide" :disabled="!preview.length" @click="apply">
      应用连续编号
    </button>
  </div>
</template>
<style scoped lang="less">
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
.fan-preview {
  max-height: 175px;
  overflow: auto;
  margin-top: 14px;
  background: #f3f8f7;
  border-radius: 7px;
}
table {
  width: 100%;
  table-layout: fixed;
  border-spacing: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 7px 2px;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
th {
  position: sticky;
  top: 0;
  background: #e4efec;
}
td {
  color: #07695e;
  border-top: 1px solid #e1edea;
}
td:first-child {
  color: #204342;
}
button {
  margin-top: 10px;
}
.inspect {
  font-size: 13px;
  margin-top: 12px;
}
.inspect summary {
  cursor: pointer;
  color: var(--purple);
}
.row-index {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
}
.editor aside .row-index .el-input-number {
  width: 106px;
  margin: 0;
}
.sequences {
  max-height: 190px;
  overflow: auto;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
}
.sequences > div {
  background: #f3f8f7;
  padding: 6px 9px;
  margin-bottom: 4px;
  border-radius: 6px;
}
.sequences b {
  color: var(--purple);
}
</style>
