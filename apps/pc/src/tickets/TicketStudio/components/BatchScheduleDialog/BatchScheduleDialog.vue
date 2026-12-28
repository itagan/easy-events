<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  ElButton,
  ElCheckbox,
  ElDialog,
  ElInput,
  ElInputNumber,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import type {
  BatchScheduleDialogEmits,
  BatchScheduleDialogProps,
  BatchScheduleDraftItem,
} from "./type";

/** 组件外部输入属性 */
const props = defineProps<BatchScheduleDialogProps>();
/** 组件对外派发事件 */
const emit = defineEmits<BatchScheduleDialogEmits>();

/** 影院常用放映制式预设 */
const CINEMA_FORMAT_PRESETS = [
  "IMAX 3D",
  "杜比全景声",
  "国语 2D",
  "原版 2D",
  "CINITY 巨幕",
];

/** 批量排场模板模式：`cinema` 为单日多场放映排片，`concert` 为多日固定时段连演 */
const mode = ref<"cinema" | "concert">("cinema");
/** 起始排期日期（`YYYY-MM-DD`） */
const baseDate = ref(tomorrowIsoDate());
/** 首场/固定开场时间（`HH:mm`） */
const startTime = ref("10:30");
/** 影片或演出时长（分钟） */
const durationMinutes = ref(130);
/** 影院场间清洁与入场间隔（分钟） */
const gapMinutes = ref(20);
/** 批量生成的场次数量 */
const count = ref(5);
/** 放映制式或演出场次标签 */
const formatTag = ref("IMAX 3D");
/** 是否为生成场次默认启用防孤座 */
const preventSingles = ref(true);
/** 是否为生成场次启用一票一证实名观演人 */
const requireRealName = ref(false);

/**
 * 获取本地次日日期字符串（`YYYY-MM-DD`）。
 *
 * @returns 日期字符串
 */
function tomorrowIsoDate(): string {
  const d = new Date(Date.now() + 86400_000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    if (props.defaultDuration && props.defaultDuration > 0) {
      durationMinutes.value = props.defaultDuration;
    }
    if (props.defaultFormatTag?.trim()) {
      formatTag.value = props.defaultFormatTag.trim();
    }
  },
);

watch(mode, (next) => {
  if (next === "cinema") {
    startTime.value = "10:30";
    durationMinutes.value = 130;
    count.value = 5;
    formatTag.value = "IMAX 3D";
    preventSingles.value = true;
    requireRealName.value = false;
  } else {
    startTime.value = "19:30";
    durationMinutes.value = 150;
    count.value = 3;
    formatTag.value = "四面台巡演";
    preventSingles.value = true;
    requireRealName.value = true;
  }
});

/**
 * 将本地基准日期与当日累计分钟偏移转换为 `YYYY-MM-DDTHH:mm` 字符串及散场时刻展示。
 *
 * @param dateStr 基准日期 `YYYY-MM-DD`
 * @param dayOffset 增加的天数
 * @param totalMinutes 距离当日 00:00 的分钟数
 * @param dur 片长分钟数
 * @returns 开场 ISO 本地串、展示日期、开场时间与预计散场时间
 */
function buildSlotTime(
  dateStr: string,
  dayOffset: number,
  totalMinutes: number,
  dur: number,
) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const start = new Date(y, (m || 1) - 1, (d || 1) + dayOffset, 0, totalMinutes);
  const end = new Date(start.getTime() + dur * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const startDay = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  const startClock = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  const endClock = `${pad(end.getHours())}:${pad(end.getMinutes())}${
    end.getDate() !== start.getDate() ? "(次日)" : ""
  }`;
  return {
    startsAt: `${startDay}T${startClock}`,
    dateLabel: `${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
    startClock,
    endClock,
  };
}

/** 实时预览即将生成的全部场次时间轴与去重后的名称 */
const previewItems = computed<
  (BatchScheduleDraftItem & { endClock: string })[]
>(() => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(baseDate.value)) return [];
  const [hh, mm] = startTime.value.split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return [];
  const baseMins = hh * 60 + mm;
  const dur = Math.max(15, Number(durationMinutes.value) || 120);
  const gap = Math.max(0, Number(gapMinutes.value) || 20);
  const usedNames = new Set(props.existingNames.map((n) => n.trim()));
  const tag = formatTag.value.trim();

  const list: (BatchScheduleDraftItem & { endClock: string })[] = [];
  const total = Math.max(1, Math.min(12, Number(count.value) || 1));
  for (let i = 0; i < total; i++) {
    const slot =
      mode.value === "cinema"
        ? buildSlotTime(baseDate.value, 0, baseMins + i * (dur + gap), dur)
        : buildSlotTime(baseDate.value, i, baseMins, dur);
    let candidateName = tag
      ? `${slot.dateLabel} ${slot.startClock} · ${tag}`
      : `${slot.dateLabel} ${slot.startClock}`;
    let suffix = 2;
    while (usedNames.has(candidateName)) {
      candidateName = `${slot.dateLabel} ${slot.startClock}${
        tag ? ` · ${tag}` : ""
      } (${suffix++})`;
    }
    usedNames.add(candidateName);
    list.push({
      name: candidateName,
      startsAt: slot.startsAt,
      sceneMode: mode.value,
      ...(tag ? { formatTag: tag } : {}),
      durationMinutes: dur,
      preventSingles: preventSingles.value,
      requireRealName: requireRealName.value,
      endClock: slot.endClock,
    });
  }
  return list;
});

/**
 * 提交批量生成的场次排期草稿并关闭弹窗。
 */
function handleConfirm() {
  if (!previewItems.value.length) return;
  emit(
    "confirm",
    previewItems.value.map(({ endClock: _end, ...item }) => item),
  );
  emit("update:modelValue", false);
}
</script>

<template>
  <ElDialog
    :model-value="modelValue"
    title="批量排场生成器"
    width="520px"
    align-center
    append-to-body
    class="editor-dialog"
    @close="emit('update:modelValue', false)"
  >
    <div class="batch-body" data-testid="batch-schedule-dialog">
      <div class="mode-tabs">
        <button
          type="button"
          :class="{ active: mode === 'cinema' }"
          data-testid="batch-mode-cinema"
          @click="mode = 'cinema'"
        >
          影院单日多场排片
        </button>
        <button
          type="button"
          :class="{ active: mode === 'concert' }"
          data-testid="batch-mode-concert"
          @click="mode = 'concert'"
        >
          演唱会多日连演
        </button>
      </div>

      <p class="hint">
        基于当前场次的座位图与票价关联批量克隆独立库存场次。
      </p>

      <div class="grid-two">
        <label>
          {{ mode === "cinema" ? "放映日期" : "首演日期" }}
          <input
            v-model="baseDate"
            type="date"
            class="native-input"
            aria-label="排场起始日期"
          />
        </label>
        <label>
          {{ mode === "cinema" ? "首场开映时间" : "每晚开场时间" }}
          <input
            v-model="startTime"
            type="time"
            class="native-input"
            aria-label="开场时间"
          />
        </label>
        <label>
          {{ mode === "cinema" ? "片长 (分钟)" : "演出时长 (分钟)" }}
          <ElInputNumber
            v-model="durationMinutes"
            size="small"
            controls-position="right"
            :min="15"
            :max="600"
            style="width: 100%; margin-top: 4px"
          />
        </label>
        <label v-if="mode === 'cinema'">
          散场清洁间隔 (分钟)
          <ElInputNumber
            v-model="gapMinutes"
            size="small"
            controls-position="right"
            :min="5"
            :max="180"
            style="width: 100%; margin-top: 4px"
          />
        </label>
        <label>
          {{ mode === "cinema" ? "连续排映场数" : "连续开演天数" }}
          <ElInputNumber
            v-model="count"
            size="small"
            controls-position="right"
            :min="1"
            :max="12"
            aria-label="批量生成场数"
            style="width: 100%; margin-top: 4px"
          />
        </label>
        <label>
          {{ mode === "cinema" ? "放映制式标签" : "演出特色标签" }}
          <ElSelect
            v-if="mode === 'cinema'"
            v-model="formatTag"
            size="small"
            filterable
            allow-create
            default-first-option
            style="width: 100%; margin-top: 4px"
          >
            <ElOption
              v-for="tag in CINEMA_FORMAT_PRESETS"
              :key="tag"
              :value="tag"
              :label="tag"
            />
          </ElSelect>
          <ElInput
            v-else
            v-model="formatTag"
            size="small"
            maxlength="32"
            placeholder="如 四面台 / VIP专场"
            style="margin-top: 4px"
          />
        </label>
      </div>

      <div class="checks">
        <ElCheckbox v-model="preventSingles" label="启用防孤座" size="small" />
        <ElCheckbox
          v-model="requireRealName"
          label="启用一票一证实名观演人"
          size="small"
        />
      </div>

      <div class="preview-box" data-testid="batch-schedule-preview">
        <div class="preview-title">
          即将生成 {{ previewItems.length }} 个场次预览
        </div>
        <div
          v-for="(item, idx) in previewItems"
          :key="item.startsAt + idx"
          class="preview-row"
        >
          <span class="idx">#{{ idx + 1 }}</span>
          <strong>{{ item.name }}</strong>
          <span class="space" />
          <small>预计散场 {{ item.endClock }}</small>
        </div>
      </div>

      <div class="actions">
        <ElButton @click="emit('update:modelValue', false)">取消</ElButton>
        <ElButton
          type="primary"
          data-testid="btn-confirm-batch-schedule"
          :disabled="!previewItems.length"
          @click="handleConfirm"
        >
          生成 {{ previewItems.length }} 场排期
        </ElButton>
      </div>
    </div>
  </ElDialog>
</template>

<style scoped lang="less">
.batch-body {
  display: grid;
  gap: 12px;
  font-size: 13px;
}
.mode-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 3px;
  background: #f3f7f6;
  border: 1px solid #dce6e4;
  border-radius: 8px;
}
.mode-tabs button {
  height: 32px;
  border-radius: 6px;
  font-size: 13px;
  background: transparent;
  color: #4f6563;
}
.mode-tabs button.active {
  background: #ffffff;
  color: #096860;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}
.hint {
  margin: 0;
  color: #647371;
  font-size: 12px;
}
.grid-two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 12px;
}
.grid-two label {
  margin: 0;
  font-size: 12.5px;
  color: #324a48;
}
.native-input {
  display: block;
  width: 100%;
  height: 26px;
  margin-top: 4px;
  padding: 0 8px;
  border: 1px solid #dcdfe6;
  border-radius: 5px;
  font: inherit;
  color: #203636;
  background: #ffffff;
}
.checks {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
.preview-box {
  background: #f6faf9;
  border: 1px solid #dce8e6;
  border-radius: 8px;
  padding: 8px 10px;
  max-height: 168px;
  overflow: auto;
  display: grid;
  gap: 5px;
}
.preview-title {
  font-size: 12px;
  font-weight: 600;
  color: #096860;
}
.preview-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.preview-row .idx {
  color: #6b7f7d;
  font-variant-numeric: tabular-nums;
}
.preview-row small {
  color: #6b7f7d;
}
</style>
