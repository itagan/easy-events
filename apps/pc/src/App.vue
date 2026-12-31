<script setup lang="ts">
import {
  ElAlert,
  ElButton,
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElInput,
  ElInputNumber,
  ElOption,
  ElSelect,
  ElSlider,
  ElSwitch,
} from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/slider/style/css";
import "element-plus/es/components/switch/style/css";
import { resolveDisabledSeatColor } from "../../../config/seat-status";
import {
  resolveFloorEnvelopeConfig,
  type FloorEnvelopeConfig,
} from "@ep/scenarios/envelope";
import {
  computeCinemaSweetSpot,
  isCinemaScreenObject,
} from "@ep/scenarios/performance";
import GuideZonePanel from "./components/GuideZonePanel/GuideZonePanel.vue";
import { confirmAction } from "./utils/confirm";
import {
  ref,
  watch,
  computed,
  onBeforeUnmount,
  defineAsyncComponent,
} from "vue";
import {
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Ruler,
  LocateFixed,
  Scan,
  MoveHorizontal,
  ArrowLeft,
  Minus,
  Plus,
  Maximize,
  MoreHorizontal,
  Trash2,
  Layers,
  Palette,
  Check,
  Copy,
  X,
  Accessibility,
  Armchair,
  MousePointer2,
  Paintbrush,
  Grip,
} from "@lucide/vue";
import CanvasContextMenu, {
  type ContextMenuItem,
} from "./components/CanvasContextMenu/CanvasContextMenu.vue";
import EditorDialog from "./components/EditorDialog/EditorDialog.vue";
import EditorToolbarLayout from "./components/EditorToolbarLayout/EditorToolbarLayout.vue";
import { buildToolbarItems } from "./components/EditorToolbarLayout/config";
import { BLOCK_KIND_NAMES } from "./components/EditorToolbarLayout/constant";
import EditorTopbarLayout from "./components/EditorTopbarLayout/EditorTopbarLayout.vue";
import H5ExportDialog from "./components/H5ExportDialog/H5ExportDialog.vue";
import { useEditorShortcuts } from "./composables/useEditorShortcuts";
import { useH5Export } from "./composables/useH5Export";


import { editor, resolveToolDescriptors } from "./editor";
import RingBuilderDialog from "./components/RingBuilderDialog/RingBuilderDialog.vue";
import { sameRing, fitFanArc, overlapsFan } from "@itagan/venue-engine/core";
import RowGuides from "./components/RowGuides/RowGuides.vue";
import {
  canSplitGrid,
  canSplitRows,
  fillBoundary,
  joinWithAisle,
  mergeGrids,
  mergeCurved,
  numberConflict,
  aisleCuts,
  rowSlots,
  describeRow,
  splitRows,
  validate,
  type EditorTransaction,
  type EditorCommand,
} from "@itagan/venue-engine/core";
import TemplatePicker from "./components/TemplatePicker/TemplatePicker.vue";
import { createVenueTemplate } from "@ep/scenarios/templates";
const expansions = [
  { value: "row", label: "本排" },
  { value: "block", label: "本块" },
  { value: "section", label: "同分区" },
  { value: "style", label: "同价位" },
] as const;
import BatchNumbering from "./components/BatchNumbering/BatchNumbering.vue";
const EditorColor = defineAsyncComponent(() => import("./components/EditorColor/EditorColor.vue"));
const TicketStudio = defineAsyncComponent(
  () => import("./tickets/TicketStudio/TicketStudio.vue"),
);
import CanvasRulers from "./components/CanvasRulers/CanvasRulers.vue";
import VenueMinimap from "./components/VenueMinimap/VenueMinimap.vue";
import SightlinePanel from "./components/SightlinePanel/SightlinePanel.vue";
import type { SeatOcclusionFinding } from "@ep/scenarios/sightlines";
import { useScene } from "./scene";
import { type Block } from "@itagan/venue-engine";
import { seats, type Layout, layoutOf, capacity, fanMetrics, fanCenter, placeFan, rowCount, rowMode, rowIndex, rowText } from "@itagan/venue-engine/layout";
import { local, world } from "@itagan/venue-engine/geometry";
import type { Finding } from "./tickets/preflight";
import type { Plan } from "@itagan/venue-engine";
import { useData, type ShowWorkspace } from "./data";
const props = defineProps<{ snapshot?: Plan; plans?: Plan[] }>();
const api = useData();
const emit = defineEmits<{ apply: [p: Plan]; cancel: [] }>();
const ed = editor(props.plans ?? [], props.snapshot, (p) => emit("apply", p));
const {
  plan,
  area,
  tool,
  preview,
  menu,
  library,
  gallery,
  stats,
  ids,
  selected,
  picks,
  current,
  activeBand,
  repeat,
  brush,
  brushCount,
  layout,
  snap,
  avoid,
  seatMove,
  curveRow,
  past,
  future,
  message,
  dirty,
  band,
  notify,
  edit,
  choose,
  history,
  save,
  conflict,
  saveCopy,
  saving,
} = ed;
const tickets = ref<ShowWorkspace>();
const opening = ref(false);
/**
 * 读取当前座位图关联的场次发布工作台数据并打开场次票务弹窗。
 */
async function openTickets() {
  if (opening.value || saving.value) return;
  opening.value = true;
  try {
    tickets.value = await api.getShowWorkspace(plan.value);
  } catch (e) {
    notify((e as Error).message);
  } finally {
    opening.value = false;
  }
}
/** 导出场馆快照至 H5 的状态与动作 */
const {
  h5Modal,
  h5Shows,
  h5ShowIndex,
  h5Origin,
  h5Target,
  h5Json,
  h5Url,
  findings,
  h5Warnings,
  h5Stats,
  h5SizeText,
  h5Copied,
  locateFinding,
  rebuildH5Bundle,
  downloadH5Json,
  openH5Export,
  copyH5Text,
} = useH5Export({
  api,
  exportPlan: () => ed.exportPlan(),
  notify,
  onLocateFinding(item: Finding) {
    if (item.floor < 0) {
      void openTickets();
      return;
    }
    ed.switchArea(item.floor);
    choose(item.seat ? "seat" : "select");
    ed.select(item.ids);
    focusSelection();
  },
});
const sorting = ref<{ kind: "areas" | "bands"; i: number } | null>(null);
/**
 * 处理区域或价位区列表拖拽排序放置。
 *
 * @param kind 排序列表类型
 * @param to 目标索引
 */
function dropAt(kind: "areas" | "bands", to: number) {
  if (sorting.value?.kind === kind) ed.reorder(kind, sorting.value.i, to);
  sorting.value = null;
}
const rulers = ref(false);
const minimapOpen = ref(true);
const host = ref<HTMLElement>();
const {
  camera,
  moveCenter,
  measurement,
  focusSelection,
  pick,
  zoom,
  fit,
  scale,
  space,
  cancel,
  tooltip,
  ready,
  busy,
  setAlt,
  distances,
  brushing,
  corners,
  polygonKey,
  finishPolygon,
  clearPolygon,
  clearCurve,
} = useScene(host, ed);
const drawRows = ref(3),
  drawCols = ref(8);
const preciseBlock = computed(() => {
  const n = drawRows.value,
    m = drawCols.value;
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(m) ||
    n < 1 ||
    n > 100 ||
    m < 1 ||
    m > 150
  )
    return;
  const { x, y, width, height, scale } = camera.value;
  const b = ed.make("rows", {
    x: (width / 2 - x) / scale,
    y: (height / 2 - y) / scale,
  });
  b.rows = n;
  b.cols = m;
  const count = capacity(b);
  if (count <= 15000) return { b, count };
});
/**
 * 在画布中心插入按指定行列数生成的矩形座位排。
 */
function insertRows() {
  if (!preciseBlock.value) return;
  ed.add(preciseBlock.value.b);
  focusSelection();
}
const ringOpen = ref(false);
const seam = ref(0);
const ringCenter = computed(() => {
  const b = current.value;
  if (b?.layout === "fan") return fanCenter(b);
  if (b) return { x: b.x, y: b.y };
  const { x, y, width, height, scale } = camera.value;
  return { x: (width / 2 - x) / scale, y: (height / 2 - y) / scale };
});
/**
 * 体育场看台生成完成后的收尾回调（关闭弹窗、适屏并提示）。
 *
 * @param spacing 生成的区间通道角度
 */
function ringDone(spacing: number) {
  seam.value = spacing;
  ringOpen.value = false;
  fit();
  notify("已生成看台，可选中任一扇区单独编辑");
}
/**
 * 沿顺时针或逆时针方向在当前扇形看台旁拼接新扇区。
 *
 * @param direction 拼接方向（1 顺时针 / -1 逆时针）
 */
function join(direction: 1 | -1) {
  try {
    ed.appendFan(direction, seam.value);
    fit();
  } catch (e) {
    notify((e as Error).message);
  }
}
/**
 * 选中与目标扇区处于同一环形看台内的所有区块。
 *
 * @param b 参考区块
 */
function selectRing(b: Block) {
  ed.select(area.value.blocks.filter((o) => sameRing(o, b)).map((o) => o.id));
}
const help = ref(false),
  manage = ref(false),
  settings = ref(false);
const context = computed(
  () =>
    ({
      select:
        current.value?.layout === "fan"
          ? "橙点调边界 · 绿点调内径和排数 · 空心点绕圆心旋转"
          : current.value?.kind === "rows"
            ? "靠近看台端点自动拼接 · Alt 临时关闭"
            : current.value?.polygon
              ? "拖动绿色角点修形 · 拖动内部移动"
              : ids.value.length
                ? "拖动移动 · Alt 暂停吸附 · 拖顶部圆点旋转"
                : "点击座位排查看属性 · 拖动框选物体",
      measure: "点击两点或拖动测距 · Shift 限制水平或垂直 · Esc 退出",
      brush: "按住拖动连续刷区 · Alt 单击吸取价位 · Esc 取消",
      seat: seatMove.value
        ? "拖动选中座位 · Shift 限制方向 · Esc 取消"
        : "拖动框选座位，按住 Shift 追加选择",
      pan: "拖动画布 · 滚轮缩放",
      boundary: "点击添加边界角点 · Enter 闭合 · 拖动绘制矩形",
      rows: curveRow.value
        ? "先拖出首末座，再移动调整弧度 · 单击确认"
        : ed.freeRow.value
          ? "从首座拖向末座 · Shift 按 15° 对齐"
          : "从首座拖动，横向定座数，纵向定排数",
      table: "点击放置圆桌，或拖动指定直径",
      standing: "单击添加角点，或拖动绘制矩形站区",
      stage: "拖动绘制舞台或物体",
      text: "点击放置文本，右侧修改内容",
    })[tool.value],
);
const anySeats = computed(() =>
  selected.value.some((b) => ["rows", "standing", "table"].includes(b.kind)),
);
const fields = computed(() => {
  const b = current.value;
  if (!b) return [];
  type Numeric = {
    [K in keyof Block]-?: Block[K] extends number ? K : never;
  }[keyof Block];
  type Field = [NonNullable<Numeric>, string, number, number];
  const f: Field[] = [];
  if (b.kind === "rows")
    f.push(
      ["rows", "排数", 1, 100],
      ["cols", b.layout === "fan" ? "首排座位数" : "每排座位数", 1, 150],
      ["step", "排距", 16, 200],
      ["gap", "座距", 16, 200],
      ["curve", "弧度（深度）", -200, 200],
      ["extra", "逐排增座", 0, 8],

      ["first", "起始座号", 1, 9999],
    );
  else if (b.kind === "table") {
    f.push(
      ["cols", "座位数", 1, 60],
      ["w", b.tableShape === "rect" ? "宽度" : "直径", 32, 500],
    );
    if (b.tableShape === "rect") f.push(["h", "高度", 32, 500]);
  } else f.push(["w", "宽度", 8, 5000], ["h", "高度", 8, 5000]);
  if (b.kind === "standing") f.push(["capacity", "容量（人）", 1, 100000]);
  if (b.kind === "rows") f.push(["rise", "逐排升高 (m)", 0, 10]);
  if (b.kind === "stage") f.push(["height", "立体高度 (m)", 0, 50]);
  f.push(
    ["rotation", "旋转角度", -360, 360],
    ["z", "相对标高 (m)", -10000, 10000],
  );
  if (b.path || b.boundaryId)
    return f.filter((v) =>
      [
        "first",
        "rotation",
        "z",
        ...(b.boundaryId ? ["gap", "step"] : []),
      ].includes(v[0]),
    );
  if (b.ellipse)
    return f.filter((v) => !["cols", "curve", "extra", "gap"].includes(v[0]));
  return b.layout === "fan"
    ? f.filter((v) => !["curve", "extra"].includes(v[0]))
    : f;
});
/**
 * 从原生输入事件中提取字符串值。
 *
 * @param e DOM 事件对象
 * @returns 输入框当前值
 */
function value(e: Event) {
  return (e.target as HTMLInputElement).value;
}
/**
 * 提交对象或座位图名称修改并写入编辑历史。
 *
 * @param obj 含 name 字段的目标对象
 * @param e 输入 change 事件
 */
function textChange(obj: { name: string }, e: Event) {
  const v = value(e).trim();
  if (!v && obj !== current.value) {
    (e.target as HTMLInputElement).value = obj.name;
    return;
  }
  edit(() => (obj.name = v));
}
const layouts: Layout[] = ["linear", "arc", "fan"];
const layoutLabels: Record<Layout, string> = {
  linear: "直排",
  arc: "弧形",
  fan: "扇形",
  ellipse: "椭圆",
};
const ranges = [
  { value: "seat", label: "单座" },
  { value: "row", label: "整排" },
  { value: "block", label: "整块" },
] as const;
const rowBlock = computed(() =>
  current.value?.kind === "rows" ? current.value : null,
);
const mode = computed(() =>
  rowBlock.value ? layoutOf(rowBlock.value) : layout.value,
);
const fanField: ["fanAngle", string, number, number] = [
  "fanAngle",
  "展开角度",
  10,
  180,
];
const curveField: ["curve", string, number, number] = [
  "curve",
  "弧深",
  -200,
  200,
];
const { freeRow } = ed;
/**
 * 切换绘排子模式（矩形拉排 / 自由单排 / 曲线单排）。
 *
 * @param mode 目标绘排模式
 */
function drawMode(mode: "矩形拉排" | "自由单排" | "曲线单排") {
  clearCurve();
  freeRow.value = mode !== "矩形拉排";
  curveRow.value = mode === "曲线单排";
}
import { usePath } from "./composables/usePath";
const pathEditor = usePath(ed, camera);
const {
  draft: pathDraft,
  result: pathResult,
  preview: pathPreview,
} = pathEditor;
/**
 * 开启曲线路径绘制或编辑现有曲线排路径。
 *
 * @param b 可选的已有曲线块
 */
function beginPath(b?: Block) {
  clearCurve();
  guideMode.value = undefined;
  pathEditor.start(b);
}
watch(
  [() => current.value?.id, tool, preview, gallery, () => area.value.id],
  () => (pathDraft.value = undefined),
);
const linkFill = ref(true);
const linkedGrid = computed(() =>
  current.value?.kind === "boundary"
    ? area.value.blocks.find((b) => b.boundaryId === current.value?.id)
    : undefined,
);
/**
 * 解除指定座位排与分区边界的自动填充关联。
 *
 * @param grid 目标座位排块
 */
function unlink(grid: Block) {
  edit(() => delete grid.boundaryId);
}
/**
 * 将当前多选对象组合为分区或执行关联分组操作。
 */
function groupZone() {
  const boundary = current.value!;
  const hits = new Set(enclosed.value);
  const members = ed.shapes.value.filter(
    ({ b, list }) =>
      b.boundaryId === boundary.id ||
      (!b.boundaryId && list.length && list.every((s) => hits.has(s.id))),
  );
  choose();
  ed.select([boundary.id, ...members.map((o) => o.b.id)]);
  notify("拖动选中对象整体移动，跨界排块留在原位");
}
const fillOpen = ref(false),
  fillGap = ref(19),
  fillStep = ref(22);
watch([() => current.value?.id, tool, preview], () => (fillOpen.value = false));
const proposed = computed<
  { grid?: Block; count?: number; error?: string } | undefined
>(() => {
  const b = current.value;
  if (!fillOpen.value || b?.kind !== "boundary") return;
  try {
    return fillBoundary(b, ed.shapes.value, fillGap.value, fillStep.value);
  } catch (error) {
    return { error: (error as Error).message };
  }
});
const fillDots = computed(() => {
  const p = proposed.value;
  if (!p?.grid) return "";
  const screen = camera.value;
  const grid = p.grid;
  return seats(grid)
    .map((s) => {
      const q = world(grid, s);
      return (
        "M" +
        (q.x * screen.scale + screen.x) +
        " " +
        (q.y * screen.scale + screen.y) +
        "h.01"
      );
    })
    .join("");
});
/**
 * 将预览计算出的填充排应用到目标分区边界。
 */
function applyFill() {
  const p = proposed.value;
  if (!p?.grid || !p.count) return;
  const draft = ed.exportPlan();
  if (linkFill.value) p.grid.boundaryId = current.value!.id;
  draft.areas[ed.index.value].blocks.push(p.grid);
  const issue = validate(draft);
  if (issue) return notify(issue);
  ed.add(p.grid);
  fillOpen.value = false;
  notify("已填充 " + p.count + " 座");
}
/**
 * 为当前分区边界内被包围的座位统一着色。
 */
function colorEnclosed() {
  const b = current.value;
  if (!b) return;
  const hits = new Set(enclosed.value);
  const targets = ed.shapes.value;
  const commands: EditorCommand[] = [];
  for (const { b: block, list } of targets) {
    const changes: Block["overrides"] = {};
    for (const seat of list) {
      if (hits.has(seat.id)) changes[seat.key] = { ...block.overrides[seat.key], band: b.band };
    }
    if (Object.keys(changes).length) commands.push({ op: "overrides", blockId: block.id, changes });
  }
  ed.execute(commands);
  notify("已将区内 " + hits.size + " 座设为边界价位");
}
/**
 * 重置当前块所有座位的手动偏移量。
 */
function resetOffsets() {
  const byBlock = new Map<string, Record<string, Block["overrides"][string] | null>>();
  for (const { b, s } of picks.value) {
    if (!b.overrides[s.key]?.offset) continue;
    const changes = byBlock.get(b.id) ?? {};
    const meta = { ...b.overrides[s.key] };
    delete meta.offset;
    changes[s.key] = meta;
    byBlock.set(b.id, changes);
  }
  ed.execute(Array.from(byBlock, ([blockId, changes]) => ({ op: "overrides", blockId, changes })));
}

/** 当前方案生效的物理禁用座位颜色 */
const disabledSeatColor = computed(() =>
  resolveDisabledSeatColor(
    (plan.value as Plan & { disabledSeatColor?: string }).disabledSeatColor,
  ),
);
/**
 * 更新当前方案的物理禁用座位统一显示颜色。
 *
 * @param color 六位十六进制颜色值
 */
function setDisabledSeatColor(color: string) {
  const next = resolveDisabledSeatColor(color);
  edit(() => {
    (plan.value as Plan & { disabledSeatColor?: string }).disabledSeatColor =
      next;
  });
}
/** 引导区绘制模式（复用 native boundary 多边形交互，但在工具栏与属性面板中与排座边界明确区分） */
const guideZoneMode = ref(false);
/** 待转换的新绘引导区标记（在 SDK 提交新 boundary 块时消费） */
let guideDrawingPending = false;
/** 判断当前选中的块是否为轻量引导区（不用于生成座位） */
const isGuideBoundary = computed(() => {
  const b = current.value;
  if (!b || b.kind !== "boundary") return false;
  return (
    b.objectType === "guide" ||
    b.objectType === "sweet-spot" ||
    b.objectType === "sightline-note"
  );
});
/** 切换到轻量引导区绘制模式 */
function chooseGuideTool() {
  guideZoneMode.value = true;
  guideDrawingPending = true;
  choose("boundary");
}
watch(tool, (next) => {
  if (next !== "boundary") {
    guideZoneMode.value = false;
  }
});
/**
 * 将引导区边界置于当前楼层 blocks 数组最前，确保在画布中始终渲染在所有座位下方。
 *
 * @param blockId 目标边界块 ID
 */
function moveBoundaryToBottom(blockId: string) {
  const blocks = area.value.blocks;
  const idx = blocks.findIndex((b) => b.id === blockId);
  if (idx > 0) {
    const [blk] = blocks.splice(idx, 1);
    blocks.unshift(blk);
  }
}
/** 监听 SDK 变更事件，在「引导区」模式下新绘制的 boundary 提交后自动打标为 guide 并沉底 */
onBeforeUnmount(
  ed.on("change", (change) => {
    if (!guideDrawingPending || !change?.blockIds?.length) return;
    if (change.source === "preview") return;
    const target = area.value.blocks.find(
      (b) =>
        change.blockIds.includes(b.id) &&
        b.kind === "boundary" &&
        !b.objectType,
    );
    if (!target) return;
    guideDrawingPending = false;
    guideZoneMode.value = false;
    const targetId = target.id;
    queueMicrotask(() => {
      const blk = area.value.blocks.find((b) => b.id === targetId);
      if (!blk || blk.kind !== "boundary" || blk.objectType) return;
      edit(() => {
        blk.objectType = "guide";
        if (
          !blk.name ||
          blk.name.startsWith("区域边界") ||
          blk.name.startsWith("边界")
        ) {
          blk.name = "引导区";
        }
        if (!blk.color) blk.color = "#f43f5e";
        moveBoundaryToBottom(blk.id);
      });
      ed.select([targetId]);
    });
  }),
);
/** 当前方案生效的楼层矢量外轮廓（大麦风）配置 */
const floorEnvelope = computed(() =>
  resolveFloorEnvelopeConfig(
    (plan.value as Plan & { floorEnvelope?: Partial<FloorEnvelopeConfig> })
      .floorEnvelope,
  ),
);
/**
 * 更新当前方案的楼层矢量外轮廓配置（随场馆文档保存并导出至 H5）。
 *
 * @param patch 需要更新的字段增量
 */
function setFloorEnvelope(patch: Partial<FloorEnvelopeConfig>) {
  const next = resolveFloorEnvelopeConfig({
    ...floorEnvelope.value,
    ...patch,
  });
  edit(() => {
    (plan.value as Plan & { floorEnvelope?: FloorEnvelopeConfig }).floorEnvelope =
      next;
  });
}
/** 当前楼层是否包含影院银幕物体 */
const hasCinemaScreen = computed(() =>
  area.value.blocks.some((b) =>
    isCinemaScreenObject({
      kind: b.kind,
      name: b.name,
      objectType: b.objectType,
    }),
  ),
);
/**
 * 将块内局部座位坐标转换为画布平面坐标。
 *
 * @param b 所属块对象
 * @param s 局部座位点
 * @returns 平面坐标（绘图单位）
 */
function toPlanPoint(
  b: { x: number; y: number; rotation: number; mirrored?: boolean },
  s: { x: number; y: number },
): { x: number; y: number } {
  const rad = (b.rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = s.x * (b.mirrored ? -1 : 1);
  return { x: b.x + lx * c - s.y * sin, y: b.y + lx * sin + s.y * c };
}
/**
 * 按当前楼层银幕与座位分布一键生成可自由拖顶点、增删角点的「黄金观影区」多边形（native boundary）。
 */
function generateSweetSpotPolygon() {
  const mpu = plan.value.metersPerUnit;
  const floorObjects = area.value.blocks.map((b) => ({
    id: b.id,
    kind: b.kind,
    name: b.name,
    objectType: b.objectType,
    x: b.x * mpu,
    z: b.y * mpu,
    w: b.w * mpu,
    h: b.h * mpu,
    rotation: b.rotation,
  }));
  const seatPts = ed.shapes.value.flatMap((o) =>
    o.list.map((s) => {
      const p = toPlanPoint(o.b, s);
      return { x: p.x * mpu, z: p.y * mpu };
    }),
  );
  const guide = computeCinemaSweetSpot(floorObjects, seatPts);
  if (!guide) return;
  const [dMin, dMax] = guide.sweetDepthRange;
  const hw = guide.sweetHalfWidth;
  const corner = (depth: number, lat: number) => ({
    x:
      (guide.screenCenter.x +
        guide.depthAxis.x * depth +
        guide.lateralAxis.x * lat) /
      mpu,
    y:
      (guide.screenCenter.z +
        guide.depthAxis.z * depth +
        guide.lateralAxis.z * lat) /
      mpu,
  });
  const corners = [
    corner(dMin, -hw),
    corner(dMin, hw),
    corner(dMax, hw),
    corner(dMax, -hw),
  ];
  const cx = corners.reduce((s, p) => s + p.x, 0) / corners.length;
  const cy = corners.reduce((s, p) => s + p.y, 0) / corners.length;
  const localPts = corners.map((p) => ({ x: p.x - cx, y: p.y - cy }));
  const xs = localPts.map((p) => p.x);
  const ys = localPts.map((p) => p.y);
  const w = Math.max(20, Math.max(...xs) - Math.min(...xs));
  const h = Math.max(20, Math.max(...ys) - Math.min(...ys));
  const normalizedPolygon = localPts.map((p) => ({ x: p.x / w, y: p.y / h }));
  const id = `sweet-spot-${area.value.id}`;
  edit(() => {
    const existing = area.value.blocks.find((b) => b.id === id);
    const nextBlock = {
      id,
      kind: "boundary" as const,
      name: "黄金观影区",
      objectType: "sweet-spot",
      color: "#f43f5e",
      x: cx,
      y: cy,
      z: 0,
      w,
      h,
      height: 0.1,
      rotation: 0,
      band: plan.value.bands[0]?.id ?? "",
      rows: 0,
      cols: 0,
      gap: 0,
      step: 0,
      curve: 0,
      rise: 0,
      pitch: 0,
      roll: 0,
      start: 1,
      first: 1,
      letters: false,
      reverse: false,
      aisles: "",
      overrides: {},
      extra: 0,
      numbering: "continuous" as const,
      capacity: 0,
      polygon: normalizedPolygon,
    };
    if (existing) {
      Object.assign(existing, nextBlock);
      moveBoundaryToBottom(existing.id);
    } else {
      area.value.blocks.unshift(nextBlock);
    }
  });
  ed.select([id]);
}
/**
 * 切换边界块用途（通用引导区 / 黄金观影区 / 遮挡提示 / 普通分区边界）。
 *
 * @param purpose 目标用途值
 */
function setBoundaryPurpose(purpose: string) {
  const b = current.value;
  if (!b || b.kind !== "boundary") return;
  edit(() => {
    if (purpose === "sweet-spot") {
      b.objectType = "sweet-spot";
      if (!b.color) b.color = "#f43f5e";
      if (b.name.startsWith("边界") || b.name.startsWith("区域边界") || b.name === "引导区") {
        b.name = "黄金观影区";
      }
      moveBoundaryToBottom(b.id);
    } else if (purpose === "guide") {
      b.objectType = "guide";
      if (!b.color) b.color = "#0ea5e9";
      if (b.name.startsWith("边界") || b.name.startsWith("区域边界")) {
        b.name = "引导区";
      }
      moveBoundaryToBottom(b.id);
    } else if (purpose === "sightline-note") {
      b.objectType = "sightline-note";
      if (!b.color) b.color = "#f59e0b";
      if (b.name.startsWith("边界") || b.name.startsWith("区域边界") || b.name === "引导区") {
        b.name = "遮挡提示区";
      }
      moveBoundaryToBottom(b.id);
    } else {
      delete b.objectType;
    }
  });
}
/**
 * 切换座位排布局形态（linear / arc / fan）。
 *
 * @param l 目标布局类型
 */
function switchLayout(l: Layout) {
  drawMode("矩形拉排");
  ed.switchLayout(l);
}
const guideMode = ref<"过道" | "拆分">();
watch(
  [() => current.value?.id, tool, preview],
  () => (guideMode.value = undefined),
);
/**
 * 对当前座位排执行分割或按通道重排替换。
 *
 * @param after 分割位置索引
 * @param reflow 是否按新布局重新排布
 */
function replaceRows(after?: number, reflow = false) {
  try {
    const rows = selected.value;
    const next =
      after === undefined
        ? [
            (rows.every((b) => b.rowWidths)
              ? mergeCurved
              : reflow
                ? joinWithAisle
                : mergeGrids)(rows[0], rows[1]),
          ]
        : splitRows(rows[0], after);
    const replace = (blocks: Block[]) =>
      blocks.flatMap((b) =>
        b.id === rows[0].id ? next : rows.some((r) => r.id === b.id) ? [] : [b],
      );
    const draft = ed.exportPlan();
    draft.areas[ed.index.value].blocks = replace(area.value.blocks);
    const error = validate(draft);
    if (error) return notify(error);
    edit(() => {
      area.value.blocks = draft.areas[ed.index.value].blocks;
      ed.select(next.map((b) => b.id));
    });
    guideMode.value = undefined;
    notify(after === undefined ? "已合并排块" : "已拆分为两个排块");
  } catch (e) {
    notify((e as Error).message);
  }
}
const enclosed = computed(() =>
  current.value?.kind === "boundary" ? ed.boundarySeats(current.value) : [],
);
/**
 * 选中当前边界多边形内包围的全部座位。
 */
function selectEnclosed() {
  const seats = enclosed.value;
  choose("seat");
  ed.select(seats);
}
/**
 * 更新当前座位排的通道分割点集合。
 *
 * @param parts 通道位置数组
 */
function setCuts(parts: number[]) {
  const b = current.value!;
  edit(() => {
    const center = b.layout === "fan" ? fanCenter(b) : null;
    for (const meta of Object.values(b.overrides))
      if (meta.fit) delete meta.fit.aisleBefore;
    b.aisles = [...new Set(parts)].sort((a, b) => a - b).join(",");
    if (center) placeFan(b, center, b.rotation);
  });
}

let session:
  | { tx: EditorTransaction; block: Block; original: Block }
  | undefined;
let revertingLive = false;
/**
 * 在滑块或数值输入过程中实时预览并更新块属性。
 */
function live(
  b: Block,
  field: (typeof fields.value)[number] | typeof fanField,
  e: Event | number,
) {
  if (revertingLive) return;
  const [key, , min, max] = field;
  const v = typeof e === "number" ? String(e) : value(e),
    n = ["fanAngle", "rise", "z", "rotation"].includes(key)
      ? Number(Number(v).toFixed(2))
      : Math.round(+v);
  if (!v || !Number.isFinite(n) || n < min || n > max) return;
  const curVal = Number((b[key] ?? 0).toFixed(2));
  if (session && session.block !== b) {
    finishLive();
  }
  if (!session && n === curVal) return;
  const original = session?.original ?? { ...b };
  const next = { ...original, [key]: n };
  /**
 * 校验失败时回滚实时编辑或向用户显示错误提示。
 *
 * @param message 错误提示文本
 */
function reject(message: string) {
    if (
      typeof e !== "number" &&
      e.target instanceof HTMLInputElement &&
      e.target.type === "range"
    )
      e.target.value = String(b[key] ?? 90);
    notify(message);
  }
  if (
    b.layout === "fan" &&
    ["rotation", "rows", "step", "cols", "gap", "fanAngle"].includes(key)
  ) {
    const neighbors = area.value.blocks.filter(
      (o) => o.id !== b.id && o.layout === "fan",
    );
    const inRing = neighbors.some((o) => sameRing(o, original));
    if (key === "fanAngle" && n !== original.fanAngle && inRing) {
      try {
        fitFanArc(original, next);
      } catch (error) {
        return reject((error as Error).message);
      }
    }
    // 仅同圈环形看台或非展开角度调整时固定圆心；独立扇形调节展开角度时保持排块自身中心不动
    if (inRing || key !== "fanAngle") {
      placeFan(next, fanCenter(original), next.rotation);
    }
    if (key === "rotation") next.rotation = n;
    if (neighbors.some((o) => overlapsFan(o, next)))
      return reject("与相邻看台重叠，请缩小角度或调整位置");
  }
  if (capacity(next) > 15000) return reject("单组座位超过 15,000，请分区绘制");
  if (!session || !session.tx.active) {
    try {
      session = {
        tx: ed.beginTransaction("live-edit"),
        block: b,
        original,
      };
    } catch {
      return;
    }
  }
  if (key === "curve" && b.layout !== "fan") next.layout = n ? "arc" : "linear";
  session.tx.preview(() => {
    Object.assign(b, next);
  });
}
/**
 * 结束实时输入会话并将最终修改提交到撤销历史。
 *
 * @param e 可选的失焦/变更事件
 */
function finishLive(e?: Event) {
  if (session) {
    if (session.tx.active) session.tx.commit();
    session = undefined;
  }
  if (e && e.target instanceof HTMLInputElement && e.target.type === "number") {
    const el = e.target;
    if (el.classList.contains("angle-value"))
      el.value = String(Number((rowBlock.value?.fanAngle ?? 90).toFixed(2)));
    const field = fields.value.find(
      (f) => f[1] === el.getAttribute("aria-label"),
    );
    if (field && current.value)
      el.value = String(Number(current.value[field[0]].toFixed(2)));
  }
}
/**
 * 修改指定价位区的显示名称。
 *
 * @param b 目标价位区对象
 * @param e 输入 change 事件
 */
function editBand(b: { name: string }, e: Event) {
  const name = value(e).trim();
  if (!name || plan.value.bands.some((v) => v !== b && v.name === name)) {
    (e.target as HTMLInputElement).value = b.name;
    notify("价位区名称不能为空或重复");
    return;
  }
  textChange(b, e);
}
const numberListOpen = ref<string[]>([]);
/**
 * 切换编辑态与只读预览态。
 */
function togglePreview() {
  preview.value = !preview.value;
  choose();
}
/**
 * 返回座位图库或场次编辑器前处理未保存确认。
 */
async function back() {
  if (props.snapshot) {
    if (!dirty.value || (await confirmAction("放弃本场座位图修改？")))
      emit("cancel");
    return;
  }
  if (preview.value) {
    togglePreview();
    return;
  }
  if (
    dirty.value &&
    !(await confirmAction("当前修改尚未保存。放弃修改并打开座位图库？"))
  )
    return;
  if (dirty.value)
    ed.open(
      library.value.find((p) => p.id === plan.value.id) || library.value[0],
    );
  gallery.value = true;
  menu.value = false;
}
/** 左侧工具栏按钮配置清单（基于 SDK 0.20 TOOL_DESCRIPTORS 生成） */
const toolbarItems = buildToolbarItems(resolveToolDescriptors());
/** 绘制类工具 ID 集合（使用 SDK 0.20.0-alpha.1 原生 groups 筛选） */
const drawToolIds = new Set(
  resolveToolDescriptors({ groups: ["draw"] }).map((d) => d.id),
);
const isMac =
  typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
const modKey = isMac ? "⌘" : "Ctrl+";
const ctxMenu = ref({
  visible: false,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
});
/**
 * 关闭画布右键上下文菜单。
 */
function closeCanvasMenu() {
  if (ctxMenu.value.visible) ctxMenu.value.visible = false;
}

/**
 * 命中测试指定世界坐标下最上层的画布对象块 ID。
 *
 * @param wx 世界坐标 X
 * @param wy 世界坐标 Y
 * @returns 命中的块 ID；未命中则返回 `undefined`
 */
function hitBlockAt(wx: number, wy: number): string | undefined {
  const list = ed.shapes.value;
  for (let i = list.length - 1; i >= 0; i--) {
    const { b, w, h, cy, list: seatList } = list[i];
    const lp = local(b, { x: wx, y: wy });
    const halfW = (w || 0) / 2;
    const halfH = (h || 0) / 2;
    if (
      Math.abs(lp.x) <= halfW + 8 &&
      Math.abs(lp.y - (cy || 0)) <= halfH + 8
    ) {
      return b.id;
    }
    if (
      seatList.some((s) => Math.hypot(s.x - wx, s.y - wy) <= 13)
    ) {
      return b.id;
    }
  }
  return undefined;
}
/**
 * 在画布右键事件发生位置打开上下文菜单，必要时自动选中命中对象。
 *
 * @param e 鼠标右键事件
 */
function openCanvasMenu(e: MouseEvent) {
  if (
    preview.value ||
    busy() ||
    pathDraft.value ||
    tickets.value ||
    ringOpen.value ||
    opening.value ||
    saving.value ||
    help.value ||
    manage.value ||
    gallery.value
  )
    return;
  const el = host.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const wx = (sx - camera.value.x) / camera.value.scale;
  const wy = (sy - camera.value.y) / camera.value.scale;

  if (tool.value === "seat") {
    const seatId = pick({
      pointerId: 0,
      clientX: e.clientX,
      clientY: e.clientY,
      button: e.button,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
    });
    if (seatId && !ids.value.includes(seatId)) {
      ed.select([seatId]);
    } else if (!seatId) {
      ed.select([]);
    }
  } else {
    const blockId = hitBlockAt(wx, wy);
    if (blockId) {
      if (!ids.value.includes(blockId)) {
        ed.select([blockId]);
      }
    } else {
      ed.select([]);
    }
  }

  ctxMenu.value = {
    visible: true,
    x: sx,
    y: sy,
    width: rect.width,
    height: rect.height,
  };
}
const ctxMenuItems = computed<ContextMenuItem[]>(() => {
  const hasSelection = ids.value.length > 0;
  if (hasSelection) {
    return [
      { id: "duplicate", label: "复制", shortcut: `${modKey}D` },
      { id: "focus", label: "聚焦到选区", shortcut: "F" },
      { id: "sep-1", separator: true },
      { id: "delete", label: "删除", shortcut: "Delete", danger: true },
    ];
  }
  return [
    { id: "fit", label: "适应屏幕" },
    {
      id: "selectAll",
      label: tool.value === "seat" ? "全选座位" : "全选当前楼层",
      shortcut: `${modKey}A`,
    },
    { id: "sep-1", separator: true },
    {
      id: "undo",
      label: "撤销",
      shortcut: `${modKey}Z`,
      disabled: past.value.length === 0,
    },
    {
      id: "redo",
      label: "重做",
      shortcut: isMac ? "⇧⌘Z" : "Ctrl+Shift+Z",
      disabled: future.value.length === 0,
    },
  ];
});
/**
 * 移除当前选中的物体或座位；选座模式下若某排块被删至 0 座，则在同一撤销记录中自动移除空排块。
 */
function removeSelection() {
  if (!ids.value.length) return;
  if (tool.value !== "seat") {
    ed.remove();
    return;
  }
  const removedNames: string[] = [];
  edit(() => {
    const affectedBlockIds = new Set(picks.value.map((p) => p.b.id));
    ed.patchSeats({ removed: true });
    if (affectedBlockIds.size) {
      const emptyIds = new Set<string>();
      for (const b of area.value.blocks) {
        if (b.kind !== "rows" || !affectedBlockIds.has(b.id)) continue;
        if (seats(b).length === 0) {
          emptyIds.add(b.id);
          removedNames.push(b.name || BLOCK_KIND_NAMES[b.kind] || "座位排");
        }
      }
      if (emptyIds.size) {
        area.value.blocks = area.value.blocks.filter((b) => !emptyIds.has(b.id));
      }
    }
    ed.select([]);
  });
  if (removedNames.length) {
    const label =
      removedNames.length === 1
        ? `「${removedNames[0]}」`
        : `${removedNames.length} 个排块`;
    notify(`${label}已无座位，已自动移除（可撤销）`);
  }
}
/**
 * 执行画布右键菜单选中的操作命令。
 *
 * @param id 菜单动作 ID
 */
function runCanvasMenuAction(id: string) {
  if (id === "duplicate") ed.duplicate();
  else if (id === "focus") focusSelection();
  else if (id === "delete") removeSelection();
  else if (id === "fit") fit();
  else if (id === "selectAll") {
    ed.select(
      tool.value === "seat"
        ? ed.shapes.value.flatMap(({ list }) => list.map((s) => s.id))
        : area.value.blocks.map((b) => b.id),
    );
  } else if (id === "undo") history(false);
  else if (id === "redo") history(true);
}

/**
 * 注册全局编辑器快捷键与离开确认监听。
 */
useEditorShortcuts({
  isBlocked: () =>
    Boolean(
      tickets.value ||
        ringOpen.value ||
        opening.value ||
        saving.value ||
        help.value ||
        manage.value ||
        gallery.value ||
        (document.activeElement instanceof Element &&
          document.activeElement.closest(".editor-color-panel, .el-color-picker")),
    ),
  preview,
  tool,
  space,
  dirty,
  selected,
  area,
  getAllSeatIds: () => ed.shapes.value.flatMap(({ list }) => list.map((s) => s.id)),
  busy,
  onPathKey: (e) => pathEditor.key(e),
  onPolygonKey: (e) => Boolean(polygonKey(e)),
  onEscapeGuide: () => {
    if (!guideMode.value) return false;
    guideMode.value = undefined;
    return true;
  },
  onRevertLive: (target) => {
    if (!session) return false;
    const { tx } = session;
    session = undefined;
    if (tx.active) tx.cancel();
    revertingLive = true;
    target.blur();
    revertingLive = false;
    return true;
  },
  onEscapeAll: () => {
    closeCanvasMenu();
    gallery.value = false;
    cancel();
    help.value = false;
    manage.value = false;
    menu.value = false;
    preview.value = false;
    choose();
  },
  setAlt,
  cancel,
  save,
  select: (ids) => ed.select(ids),
  duplicate: () => ed.duplicate(),
  history,
  remove: removeSelection,
  nudge: (dx, dy) => ed.nudge(dx, dy),
  choose: (t) => choose(t as Parameters<typeof choose>[0]),
  focusSelection,
});
const shapesCount = computed(
  () => ed.shapes.value.find((o) => o.b === current.value)?.list.length,
);
const alignment = [
  ["x", "min", "左对齐"],
  ["x", "center", "居中对齐"],
  ["x", "max", "右对齐"],
  ["y", "min", "顶部对齐"],
  ["y", "center", "垂直居中"],
  ["y", "max", "底部对齐"],
] as const;
const quickBands = computed(() => !ids.value.length && tool.value === "select");
const sampleNumbers = computed(() => {
  const b = rowBlock.value;
  if (!b) return [];
  let offset = 0;
  return Array.from({ length: b.rows }, (_, index) => {
    const slots = rowSlots(b, index, offset);
    offset += slots.length;
    const names = new Set(slots.filter((s) => !s.excluded).map((s) => s.row));
    const row = names.values().next().value;
    const labels =
      names.size > 1
        ? "混合排号"
        : row
          ? row + " 排"
          : "第 " + (index + 1) + " 行";
    const full = describeRow(slots);
    const numbers =
      slots.length > 10
        ? describeRow(slots.slice(0, 7)) + " … " + describeRow(slots.slice(-2))
        : full;
    return {
      index,
      labels,
      numbers,
      full,
      removed: slots.filter((s) => s.removed),
    };
  });
});
const removedCount = computed(() =>
  sampleNumbers.value.reduce((sum, line) => sum + line.removed.length, 0),
);
const conflictAtSelection = computed(() => {
  const b = rowBlock.value;
  if (!b && (tool.value !== "seat" || !ids.value.length)) return;
  const scope = b
    ? new Set(ed.shapes.value.find((o) => o.b === b)?.list.map((s) => s.id))
    : ed.chosen.value;
  return numberConflict(area.value.name, ed.shapes.value, scope);
});
/**
 * 在画布中选中并定位所有存在重号的座位。
 */
function locateDuplicates() {
  const pair = conflictAtSelection.value;
  if (!pair) return;
  choose("seat");
  ed.select(pair.ids);
  focusSelection();
}
const commonRow = computed(() => {
  const labels = new Set(picks.value.map((p) => p.s.rowLabel));
  return labels.size === 1 ? picks.value[0].s.rowLabel : "";
});
const activeColor = computed(
  () => plan.value.bands.find((v) => v.id === band.value)?.color,
);
const defaultName = computed(
  () => plan.value.bands.find((b) => b.id === band.value)?.name,
);
const selectedName = computed(
  () =>
    plan.value.bands.find((b) => b.id === activeBand.value)?.name ||
    "多个价位区",
);
const index = ed.index;
/**
 * 更新指定价位区或对象的显示颜色。
 *
 * @param b 含 color 字段的目标对象
 * @param color 新的颜色值
 */
function setColor(b: { color: string }, color: string) {
  edit(() => (b.color = color));
}
/**
 * 反转当前选中区块的排/座编号顺序。
 */
function reverse() {
  edit(() => (current.value!.reverse = !current.value!.reverse));
}
/**
 * 处理右侧属性面板中块级字段的修改提交。
 *
 * @param key 属性字段名
 * @param e 输入事件或直接传入的值
 */
/** 场地设施语义类型的默认配色与默认物理立体高度（米） */
const STAGE_OBJECT_DEFAULTS: Record<string, { color: string; height: number }> = {
  舞台: { color: "#193c40", height: 1.4 },
  银幕: { color: "#0f2f33", height: 6.0 },
  延伸台: { color: "#154b50", height: 1.2 },
  控台: { color: "#2c4251", height: 1.85 },
  舞池: { color: "#193c40", height: 0.2 },
  吧台: { color: "#193c40", height: 1.1 },
  入口: { color: "#08776d", height: 2.4 },
  安全出口: { color: "#08776d", height: 2.4 },
  柱子: { color: "#193c40", height: 4.5 },
  墙: { color: "#193c40", height: 3.2 },
};
const DEFAULT_STAGE_COLORS = new Set(
  Object.values(STAGE_OBJECT_DEFAULTS).map((d) => d.color),
);
const DEFAULT_STAGE_HEIGHTS = new Set([
  0,
  ...Object.values(STAGE_OBJECT_DEFAULTS).map((d) => d.height),
]);

function fieldChange(key: string, e: Event | string) {
  const b = current.value!;
  const v = (typeof e === "string" ? e : value(e)).trim();
  edit(() => {
    if (key === "objectType") {
      if (b.name === (b.objectType || "舞台")) b.name = v;
      const preset = STAGE_OBJECT_DEFAULTS[v];
      if (preset) {
        if (DEFAULT_STAGE_COLORS.has(b.color)) b.color = preset.color;
        if (DEFAULT_STAGE_HEIGHTS.has(b.height)) b.height = preset.height;
      }
    }
    Object.assign(b, {
      [key]: key === "fontSize" ? Math.max(8, Math.min(96, Number(v))) : v,
    });
    if (key === "rowMode") {
      b.letters = v === "letter" || v === "letter-no-io";
      if (v === "none") b.numbering = "serial";
    }
  });
}

/**
 * 在画布中切换到选座工具并高亮聚焦检测出的受遮挡座位。
 *
 * @param seatIds 受遮挡座位 ID 列表
 */
function selectOccludedSeats(seatIds: string[]) {
  if (!seatIds.length) return;
  choose("seat");
  ed.select(seatIds);
  focusSelection();
}

/**
 * 为检测出的受遮挡座位批量写入「视线受限（遮挡物名）」观众说明备注（单步可撤销）。
 *
 * @param findings 座位遮挡检测结果列表
 */
function markOccludedNotes(findings: SeatOcclusionFinding[]) {
  if (!findings.length) return;
  const byBlocker = new Map<string, string[]>();
  for (const item of findings) {
    const note = `视线受限（${item.blockerName}遮挡）`;
    const list = byBlocker.get(note) ?? [];
    list.push(item.seatId);
    byBlocker.set(note, list);
  }
  choose("seat");
  edit(() => {
    for (const [note, targetIds] of byBlocker) {
      ed.select(targetIds);
      ed.patchSeats({ note });
    }
  });
  ed.select(findings.map((f) => f.seatId));
  notify(`已为 ${findings.length} 个座位标记「视线受限」说明`);
}

/**
 * 将检测出的受遮挡座位批量划入指定特惠价位区（单步可撤销）。
 *
 * @param seatIds 受遮挡座位 ID 列表
 * @param bandId 目标价位区 ID
 */
function assignOccludedBand(seatIds: string[], bandId: string) {
  if (!seatIds.length || !bandId) return;
  choose("seat");
  ed.select(seatIds);
  ed.applyBand(bandId);
  const bandLabel = plan.value.bands.find((b) => b.id === bandId)?.name ?? "";
  notify(`已将 ${seatIds.length} 个视线受限座位划入「${bandLabel}」`);
}
/**
 * 更新座位排的起始排号设置。
 *
 * @param e 输入 change 事件
 */
function startRow(e: Event) {
  const b = current.value!,
    mode = rowMode(b);
  const n = rowIndex(mode, value(e).trim());
  if (!Number.isInteger(n) || n < 1 || n > 9999)
    notify("起始排号无效，请按当前排号类型填写");
  else edit(() => (b.start = n));
  (e.target as HTMLInputElement).value = rowText(mode, b.start);
}
const commonAccess = computed(() => {
  const values = new Set(
    picks.value.map(({ s }) =>
      s.companion ? "陪同座位" : s.accessible ? "轮椅位" : "无",
    ),
  );
  return values.size === 1 ? [...values][0] : "";
});
const commonNote = computed(() =>
  new Set(picks.value.map((p) => p.s.note)).size === 1
    ? picks.value[0].s.note
    : null,
);
/** 当前选中座位的统一物理禁用状态（混合时为 null） */
const commonDisabled = computed<boolean | null>(() => {
  if (!picks.value.length) return false;
  const values = new Set(picks.value.map(({ s }) => Boolean(s.disabled)));
  return values.size === 1 ? [...values][0] : null;
});
/** 当前选中座位的统一自定义标签文本（混合时为 null） */
const commonTags = computed<string | null>(() => {
  if (!picks.value.length) return "";
  const values = new Set(
    picks.value.map(({ s }) => (s.tags ?? []).join("，")),
  );
  return values.size === 1 ? [...values][0] : null;
});
/** 快捷座位状态标签预设 */
const quickSeatTags = ["损坏", "维修", "遮挡", "预留设备"];
/**
 * 解析并去重用户输入的座位标签字符串（按中英文逗号、空格或换行分隔，保持输入顺序）。
 *
 * @param raw 原始标签文本
 * @returns 去重且非空白的标签数组
 */
function parseSeatTags(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,，\s]+/)) {
    const t = part.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    result.push(t);
  }
  return result;
}
/**
 * 更新选中座位的物理禁用状态（保留原有覆盖字段与撤销历史）。
 *
 * @param disabled 是否禁用
 */
function setSeatDisabled(disabled: boolean) {
  edit(() => ed.patchSeats({ disabled }));
}
/**
 * 更新选中座位的自定义状态标签。
 *
 * @param raw 标签字符串或输入事件
 */
function setSeatTags(raw: Event | string) {
  const text = typeof raw === "string" ? raw : value(raw);
  const tags = parseSeatTags(text);
  edit(() => ed.patchSeats({ tags }));
}
/**
 * 快捷切换某个预设标签在当前选中座位上的挂载状态。
 *
 * @param tag 预设标签名
 */
function toggleQuickSeatTag(tag: string) {
  const currentTags = commonTags.value ? parseSeatTags(commonTags.value) : [];
  const next = currentTags.includes(tag)
    ? currentTags.filter((t) => t !== tag)
    : [...currentTags, tag];
  edit(() => ed.patchSeats({ tags: next }));
}
/**
 * 处理单个或多个选中座位的属性变更。
 *
 * @param key 座位属性字段名
 * @param e 输入事件或新值
 */
function seatChange(key: string, e: Event | string) {
  const v = (typeof e === "string" ? e : value(e)).trim();
  edit(() =>
    ed.patchSeats(
      key === "access"
        ? { accessible: v === "轮椅位", companion: v === "陪同座位" }
        : { [key]: v },
    ),
  );
}
/**
 * 更新当前座位排的编号规则参数。
 *
 * @param e 输入事件或规则值
 */
function numbering(e: Event | string) {
  edit(() => {
    current.value!.numbering = typeof e === "string" ? e : value(e);
    delete current.value!.rowOffsets;
  });
}
const aisleByNumber = ref(true);
const aisleError = ref("");
watch(
  [
    aisleByNumber,
    () => current.value?.id,
    () => current.value?.aisles,
    () => current.value?.numbering,
    () => current.value?.reverse,
    () => current.value?.first,
    () => current.value?.cols,
  ],
  () => (aisleError.value = ""),
);
// The persisted cuts are physical columns. Numbered input follows the
// displayed order of the unrotated first row, including reserved gaps.
const aisleLabels = computed(() => {
  const b = rowBlock.value;
  if (!b || !aisleByNumber.value) return [];
  const labels: number[] = [];
  for (const slot of rowSlots(b, 0).slice(0, -1))
    labels[slot.cut - 1] = slot.num;
  return labels;
});
const aisleInput = computed(() => {
  const b = rowBlock.value;
  if (!b) return "";
  if (!aisleByNumber.value) return b.aisles;
  return aisleCuts(b)
    .map((c) => aisleLabels.value[c - 1])
    .join(",");
});
/**
 * 解析并应用通道位置字符串到当前座位排。
 *
 * @param e 输入 change 事件
 */
function aisles(e: Event) {
  const input = e.target as HTMLInputElement;
  const numbers = input.value
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const b = current.value!;
  const parts = numbers.map((s) =>
    !/^\d+$/.test(s)
      ? 0
      : aisleByNumber.value
        ? aisleLabels.value.indexOf(Number(s)) + 1
        : Number(s),
  );
  const invalid = parts.findIndex((n) => n < 1 || n >= b.cols);
  if (invalid >= 0) {
    input.value = aisleInput.value;
    aisleError.value = aisleByNumber.value
      ? "首排座号 " + numbers[invalid] + " 无效或位于最右侧，已保留原过道。"
      : "列序号必须在 1 到 " + (b.cols - 1) + " 之间，已保留原过道。";
    return;
  }
  aisleError.value = "";
  setCuts(parts);
  input.value = aisleInput.value;
}
const tierSelection = computed(() => {
  const id = selected.value[0]?.stadiumId;
  return id &&
    selected.value.every((b) => b.stadiumId === id) &&
    selected.value.length ===
      area.value.blocks.filter((b) => b.stadiumId === id).length
    ? id
    : null;
});
const tierLevels = computed(() =>
  plan.value.areas
    .map((a, i) => ({ a, i }))
    .filter(({ a }) =>
      a.blocks.some((b) => b.stadiumId === tierSelection.value),
    ),
);
/**
 * 切换到指定体育场楼座层级并聚焦其扇区。
 *
 * @param i 目标层级索引
 */
function jumpTier(i: number) {
  const id = tierSelection.value;
  ed.switchArea(i);
  ed.select(
    area.value.blocks.filter((b) => b.stadiumId === id).map((b) => b.id),
  );
}
/**
 * 读取当前体育场楼座层级的排数或逐排升高值。
 *
 * @param key 属性键（rows / rise）
 * @returns 当前数值
 */
function tierNumber(key: "rows" | "rise") {
  const n = selected.value[0]?.[key];
  return selected.value.every((b) => b[key] === n) ? n : "";
}
/**
 * 批量更新当前体育场楼座层级的排数或逐排升高。
 *
 * @param key 属性键（rows / rise）
 * @param v 新数值
 */
function changeTier(key: "rows" | "rise", v: number | null | undefined) {
  if (typeof v !== "number" || !Number.isFinite(v)) return;
  ed.changeTier(key, v);
  if (key === "rows") fit();
}
/**
 * 修改当前编辑区域（楼层）的标高米数。
 *
 * @param v 标高数值
 */
function setElevation(v: number | null | undefined) {
  if (typeof v === "number" && Number.isFinite(v))
    edit(() => (area.value.elevation = v));
}
/**
 * 恢复指定键或全部被移除/覆盖的座位为默认状态。
 *
 * @param key 可选的单个座位覆写键
 */
function restoreSeats(key?: string) {
  const b = rowBlock.value;
  if (!b) return;
  const changes: Record<string, Block["overrides"][string] | null> = {};
  for (const line of sampleNumbers.value) {
    for (const slot of line.removed) {
      if (key && slot.key !== key) continue;
      const meta = { ...b.overrides[slot.key] };
      delete meta.removed;
      changes[slot.key] = Object.keys(meta).length ? meta : null;
    }
  }
  ed.execute([{ op: "overrides", blockId: b.id, changes }]);
}
</script>
<template>
  <div
    class="editor"
    :inert="!!tickets || opening || saving"
    @click="menu = false"
  >
    <EditorTopbarLayout
      :plan-name="plan.name"
      :is-snapshot="Boolean(snapshot)"
      :preview="preview"
      :dirty="dirty"
      :conflict="conflict"
      :can-undo="past.length > 0"
      :can-redo="future.length > 0"
      @back="back"
      @rename="(e) => textChange(plan, e)"
      @history="(redo) => history(redo)"
      @open-tickets="openTickets"
      @open-h5-export="openH5Export"
      @toggle-preview="togglePreview"
      @save-copy="saveCopy"
      @save="save"
    />
    <nav>
      <Layers />
      <div class="tabs">
        <button
          v-for="(a, i) in plan.areas"
          :key="a.id"
          :draggable="!preview"
          title="拖动调整区域顺序"
          @dragstart="sorting = { kind: 'areas', i }"
          @dragover.prevent
          @drop.prevent="dropAt('areas', i)"
          @dragend="sorting = null"
          :class="{ active: a === area }"
          @click="ed.switchArea(i)"
        >
          {{ a.name }} <small>{{ stats.areas[i] }}</small>
        </button>
      </div>
      <div v-if="!preview" class="area-menu-anchor">
        <button
          class="area-menu-trigger"
          :class="{ active: menu }"
          title="区域选项"
          :aria-expanded="menu"
          @click.stop="menu = !menu"
        >
          <MoreHorizontal />
        </button>
        <div v-if="menu" class="menu" @click.stop>
          <div class="menu-header">当前：{{ area.name }}</div>
          <button
            :disabled="!index"
            @click="ed.reorder('areas', index, index - 1); menu = false"
          >
            <ArrowLeft />区域左移
          </button>
          <button
            :disabled="index === plan.areas.length - 1"
            @click="ed.reorder('areas', index, index + 1); menu = false"
          >
            <ArrowRight />区域右移
          </button>
          <div class="menu-divider" />
          <button @click="ed.newArea(); menu = false">
            <Plus />添加区域
          </button>
          <button @click="ed.newArea(true); menu = false">
            <Copy />复制当前区域
          </button>
          <div class="menu-divider" />
          <button
            class="danger"
            :disabled="plan.areas.length < 2"
            @click="ed.dropArea(); menu = false"
          >
            <Trash2 />删除当前区域
          </button>
        </div>
      </div>
      <div class="space" />
      <template v-if="!preview">
        <button
          class="snap"
          :aria-pressed="avoid"
          :class="{ active: avoid }"
          title="自动避让座位和物体，拖动时按 Alt 暂停"
          @click="avoid = !avoid"
        >
          <MoveHorizontal />避让
        </button>
        <button
          class="snap"
          :class="{ active: rulers }"
          :aria-pressed="rulers"
          title="显示或隐藏标尺"
          @click="rulers = !rulers"
        >
          <Ruler />标尺
        </button>
        <button
          class="snap"
          :class="{ active: tool === 'measure' }"
          :aria-pressed="tool === 'measure'"
          title="两点测距 (M)"
          @click="choose(tool === 'measure' ? 'select' : 'measure')"
        >
          <MoveHorizontal />测距
        </button>
      </template>
      <button
        class="snap"
        v-if="!preview"
        :aria-pressed="snap"
        :class="{ active: snap }"
        title="移动吸附，按住 Alt 临时关闭"
        @click="snap = !snap"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path
            d="M2 2v7a6 6 0 0 0 12 0V2h-4v7a2 2 0 0 1-4 0V2zM2 5h4m4 0h4"
          /></svg
        >吸附</button
      ><i />
      <span class="navcount"
        ><Armchair /> 全场 <strong>{{ stats.total }}</strong> 座
        <template v-if="stats.standing"
          >· 站区 {{ stats.standing }} 人</template
        ></span
      >
    </nav>
    <RingBuilderDialog
      v-if="ringOpen"
      :ed="ed"
      :center="ringCenter"
      :anchor="
        current?.layout === 'fan'
          ? '所选看台圆心'
          : current?.name || '当前视野中心'
      "
      @close="ringOpen = false"
      @created="ringDone"
    />
    <main>
      <EditorToolbarLayout
        v-if="!preview"
        :items="toolbarItems"
        :active-tool="tool"
        :guide-mode="guideZoneMode"
        :space-pressed="space"
        @choose="(t) => { guideZoneMode = false; guideDrawingPending = false; choose(t as Parameters<typeof choose>[0]); }"
        @choose-guide="chooseGuideTool"
        @open-ring="ringOpen = true"
        @open-settings="settings = true"
        @open-help="help = true"
      />
      <div key="board" class="board" :class="{ ruled: rulers && !preview }">
        <div
          class="hall"
          ref="host"
          aria-label="场馆画布"
          @contextmenu.prevent="openCanvasMenu"
        ></div>
        <CanvasContextMenu
          :visible="ctxMenu.visible"
          :x="ctxMenu.x"
          :y="ctxMenu.y"
          :container-width="ctxMenu.width"
          :container-height="ctxMenu.height"
          :items="ctxMenuItems"
          @select="runCanvasMenuAction"
          @close="closeCanvasMenu"
        />
        <svg
          v-if="fillDots"
          style="
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
          "
          aria-hidden="true"
        >
          <path
            :d="fillDots"
            stroke="#08776d"
            :stroke-width="Math.max(1, 13 * camera.scale)"
            stroke-linecap="round"
            opacity=".62"
            fill="none"
          />
        </svg>
        <svg
          v-if="pathDraft"
          class="path-board"
          aria-label="曲线控制点画布"
          @contextmenu.prevent
          @pointerdown.prevent="pathEditor.down"
          @pointermove="pathEditor.move"
          @pointerup="pathEditor.release"
          @pointercancel="pathEditor.release"
          @pointerleave="pathEditor.hover.value = undefined"
        >
          <g
            :transform="`translate(${camera.x} ${camera.y}) scale(${camera.scale})`"
          >
            <g
              pointer-events="none"
              :color="pathPreview.error ? '#bc4c26' : '#08776d'"
            >
              <polyline
                :points="pathPreview.dots.map((p) => p.x + ',' + p.y).join(' ')"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
              />
              <circle
                v-for="(p, i) in pathPreview.dots"
                :key="i"
                :cx="p.x"
                :cy="p.y"
                r="7"
                fill="currentColor"
                fill-opacity=".66"
                stroke="white"
              />
            </g>
            <circle
              v-for="(p, i) in pathDraft.points"
              :key="i"
              :cx="p.x"
              :cy="p.y"
              :r="7 / camera.scale"
              :stroke-width="2 / camera.scale"
              stroke="#075d59"
              fill="white"
              :data-anchor="i"
              cursor="grab"
            />
          </g>
        </svg>
        <RowGuides
          v-if="guideMode && rowBlock && !preview"
          :block="rowBlock"
          :camera="camera"
          :action="guideMode"
          @split="replaceRows"
          @aisles="setCuts"
        />
        <span
          v-for="(d, i) in distances"
          :key="'gap' + i"
          class="distance"
          :style="{ left: d.x + 'px', top: d.y + 'px' }"
          >{{ d.value }}</span
        >
        <CanvasRulers
          v-if="rulers && !preview"
          :camera="camera"
          :meters-per-unit="plan.metersPerUnit"
        />
        <div class="ink" v-if="tool === 'brush' && !preview">
          <b :style="{ background: activeColor }" />{{ defaultName }} ·
          {{ ranges.find((r) => r.value === brush)?.label ?? brush
          }}<span v-if="brushing || brushCount"
            >{{ brushing || brushCount }} 座</span
          >
        </div>
        <div
          v-if="!preview && tool !== 'measure' && drawToolIds.has(tool)"
          class="repeat"
        >
          <ElCheckbox v-model="repeat" label="连续绘制" />
        </div>
        <div class="context" v-if="!preview">
          <MousePointer2 />{{ context }}
        </div>
        <div class="polygon-tools" v-if="corners.length">
          <span>{{ corners.length }} 个角点</span>
          <button
            class="primary"
            :disabled="corners.length < 3"
            @click="finishPolygon"
          >
            闭合 · Enter
          </button>
          <button @click="clearPolygon">取消</button>
        </div>
        <VenueMinimap
          v-if="ready"
          :blocks="area.blocks"
          :bands="plan.bands"
          :camera="camera"
          :selected-ids="ids"
          :open="minimapOpen"
          @toggle="minimapOpen = $event"
          @navigate="moveCenter"
          @fit="fit"
        />
        <div class="zoom" @pointerdown.stop @click.stop>
          <button
            v-if="ids.length && !preview"
            title="聚焦选区 (F)"
            @click="focusSelection"
          >
            <LocateFixed />
          </button>
          <button title="缩小" @click="scale(1 / 1.2)"><Minus /></button
          ><span>{{ zoom }}%</span
          ><button title="放大" @click="scale(1.2)"><Plus /></button
          ><i /><button title="适应屏幕" @click="fit"><Maximize /></button>
        </div>
        <div class="hint" role="status" v-if="tooltip || message || !ready">
          {{ tooltip || message || "正在加载画布…" }}
        </div>
      </div>
      <aside
        v-if="!preview"
        :key="area.id + tool + (current ? current.id : '') + (isGuideBoundary ? ':g' : ':p')"
      >
        <ElAlert
          v-if="conflictAtSelection"
          type="warning"
          :closable="false"
          title="座号重复"
          show-icon
        >
          {{ conflictAtSelection.label
          }}<ElButton size="small" @click="locateDuplicates"
            >定位重复座位</ElButton
          >
        </ElAlert>
        <section v-if="pathDraft">
          <h3>
            多点曲线<span class="space" />{{ pathDraft.points.length }} 点 ·
            {{ pathResult.dots.length }} 座
          </h3>
          <p>单击加点，拖动白点调形，右键删除点。回车完成，Esc 取消。</p>
          <p v-if="pathDraft.block">编辑时保留座数和编号，沿新曲线均分座距。</p>
          <label v-else
            >目标座距<ElInputNumber
              v-model="pathDraft.gap"
              :min="16"
              :max="200"
              :precision="0"
              :value-on-clear="pathDraft.gap"
              controls-position="right"
              aria-label="目标座距"
          /></label>
          <p v-if="pathResult.error">{{ pathResult.error }}</p>
          <div class="actions">
            <button class="outline" @click="pathDraft = undefined">
              取消绘制</button
            ><button
              class="primary"
              :disabled="!!pathResult.error"
              @click="pathEditor.finish"
            >
              完成曲线
            </button>
          </div>
        </section>
        <section v-else-if="rowBlock?.path">
          <button class="outline wide" @click="beginPath(rowBlock)">
            编辑控制点
          </button>
        </section>
        <section v-else-if="rowBlock?.boundaryId">
          <h3>联动座席</h3>
          <p>拖动座席同步移动边界。调整边界形状或座排距后自动重排。</p>
          <button
            class="outline wide"
            @click="ed.select([rowBlock.boundaryId])"
          >
            选择关联边界
          </button>
          <button class="outline wide restore" @click="unlink(rowBlock)">
            解除联动
          </button>
        </section>
        <section
          class="layout-settings"
          v-else-if="tool === 'rows' || rowBlock"
        >
          <h3>
            看台排布<span class="space" /><small v-if="rowBlock"
              >{{ shapesCount }} 座</small
            >
          </h3>
          <template v-if="rowBlock?.ellipse"
            ><strong>椭圆看台</strong>
            <p>
              沿弧长均匀排座。拖动绿点调整排数，空心点旋转。靠近相邻看台端点时自动拼接。
            </p></template
          >
          <template v-else>
            <div v-if="tool === 'rows' && !rowBlock" class="segments">
              <button
                v-for="(name, i) in [
                  '矩形拉排',
                  '自由单排',
                  '曲线单排',
                ] as const"
                :key="name"
                :class="{ active: i === (curveRow ? 2 : freeRow ? 1 : 0) }"
                @click="drawMode(name)"
              >
                {{ name }}
              </button>
            </div>
            <button
              v-if="tool === 'rows' && !rowBlock"
              class="outline wide restore"
              @click="beginPath()"
            >
              多点曲线
            </button>
            <p v-if="tool === 'rows' && curveRow && !rowBlock">
              沿首座到末座拖出至少 3
              座，松开后移动指针设置弧度。单击或回车完成，Esc 取消。
            </p>
            <p v-else-if="tool === 'rows' && freeRow && !rowBlock">
              按下确定首座，向任意方向拖出座位。按住 Shift 对齐
              15°，单击放置一个座位。
            </p>
            <template v-else>
              <div class="segments">
                <button
                  v-for="(l, i) in layouts"
                  :key="l"
                  :class="{ active: mode === l }"
                  @click="switchLayout(l)"
                >
                  <svg
                    width="42"
                    height="27"
                    viewBox="0 0 44 28"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="3.3"
                    stroke-linecap="round"
                    stroke-dasharray=".3 5.2"
                  >
                    <path v-if="i === 0" d="M5 6H39M5 14H39M5 22H39" />
                    <path
                      v-else-if="i === 1"
                      d="M5 3Q22 10 39 3M5 11Q22 18 39 11M5 19Q22 26 39 19"
                    />
                    <path
                      v-else
                      d="M12 4Q22 11 32 4M8 10Q22 21 36 10M3 16Q22 32 41 16"
                    /></svg
                  >{{ layoutLabels[l] }}
                </button>
              </div>
              <template v-if="rowBlock">
                <div class="slider-line">
                  <label>{{ mode === "fan" ? "展开角度" : "弧深" }}</label>
                  <strong v-if="mode === 'fan'" class="angle-strong"
                    ><ElInputNumber
                      size="small"
                      :controls="false"
                      class="angle-value"
                      aria-label="扇形角度数值"
                      :min="10"
                      :max="180"
                      :step="0.01"
                      :precision="2"
                      :model-value="Number((rowBlock.fanAngle ?? 90).toFixed(2))"
                      @update:model-value="
                        (v) => v != null && rowBlock && live(rowBlock, fanField, v)
                      "
                      @blur="finishLive($event)"
                    />°</strong
                  >
                  <strong v-else>{{ rowBlock.curve }}</strong>
                </div>
                <ElSlider
                  class="slider"
                  :step="mode === 'fan' ? 0.01 : 1"
                  :min="mode === 'fan' ? 10 : -200"
                  :max="mode === 'fan' ? 180 : 200"
                  :show-tooltip="false"
                  :aria-label="mode === 'fan' ? '展开角度' : '弧深调节'"
                  :model-value="
                    mode === 'fan' ? rowBlock.fanAngle || 90 : rowBlock.curve
                  "
                  @update:model-value="
                    (v) =>
                      rowBlock &&
                      live(
                        rowBlock,
                        mode === 'fan' ? fanField : curveField,
                        Array.isArray(v) ? v[0] : v,
                      )
                  "
                  @change="finishLive()"
                />
                <p v-if="mode === 'fan'">
                  首排 {{ rowBlock.cols }} 座 → 末排
                  {{ rowCount(rowBlock, rowBlock.rows - 1) }} 座 · 内半径
                  {{
                    (fanMetrics(rowBlock).radius * plan.metersPerUnit).toFixed(
                      1,
                    )
                  }}
                  m
                </p>
                <p>
                  {{
                    mode === "fan"
                      ? "橙点调两侧边界，绿点调内径和排数，空心点绕圆心旋转。"
                      : "上下拖动橙色手柄，调整弧深和方向。"
                  }}
                </p>
                <div v-if="mode === 'fan'" class="join-stand">
                  <label
                    ><span>拼接间隔 (°)</span
                    ><ElInputNumber
                      size="small"
                      controls-position="right"
                      :min="0"
                      :max="180"
                      :step="0.5"
                      v-model="seam"
                      style="width: 92px; flex-shrink: 0"
                  /></label>
                  <div>
                    <button @click="join(-1)">↶ 逆时针拼接</button
                    ><button @click="join(1)">↷ 顺时针拼接</button>
                  </div>
                  <button @click="selectRing(rowBlock)">选中同圈看台</button>
                </div>
              </template>
              <template v-else>
                <p>
                  点击放置默认看台，或拖动设置首排座数和排数。{{
                    mode === "fan" ? "外排按座距自动增座。" : ""
                  }}
                </p>
                <div class="pair">
                  <label
                    >排数<ElInputNumber
                      controls-position="right"
                      :min="1"
                      :max="100"
                      aria-label="精确绘制排数"
                      v-model="drawRows"
                      style="width: 100%"
                  /></label>
                  <label
                    >首排座数<ElInputNumber
                      controls-position="right"
                      :min="1"
                      :max="150"
                      aria-label="精确绘制首排座数"
                      v-model="drawCols"
                      style="width: 100%"
                  /></label>
                </div>
                <button
                  class="outline wide"
                  :disabled="!preciseBlock"
                  @click="insertRows"
                >
                  居中绘制{{
                    preciseBlock ? " · " + preciseBlock.count + " 座" : ""
                  }}
                </button>
                <p v-if="!preciseBlock">
                  1–100 排，首排 1–150 座，合计不超过 15,000 座。
                </p>
              </template>
            </template>
          </template>
          <div v-if="rowBlock && !rowBlock.ellipse && rowBlock.cols > 1">
            <div class="actions">
              <button
                v-for="m in ['过道', '拆分'] as const"
                :key="m"
                :class="guideMode === m ? 'primary' : 'outline'"
                :disabled="m === '拆分' && !canSplitRows(rowBlock)"
                @click="guideMode = guideMode === m ? undefined : m"
              >
                {{ m === "过道" ? "编辑过道" : "拆分排块" }}
              </button>
            </div>
            <p v-if="guideMode">
              {{
                guideMode === "过道"
                  ? "点击首排圆点增删过道，拖动橙点移位。"
                  : "点击首排两座之间的圆点拆分，后段将生成新座位 ID。"
              }}Esc 退出。
            </p>
            <p v-else-if="!canSplitRows(rowBlock)">
              请使用连续编号的等宽直排、弧形或扇形排块。
            </p>
            <p v-if="rowBlock.rowOffsets?.length">
              已按分区逐排接续。改变座数、过道或角度后请重新编排。
            </p>
          </div>
          <div class="join-stand" v-if="rowBlock?.stadiumId">
            <button
              @click="
                ed.select(
                  area.blocks
                    .filter((b) => b.stadiumId === rowBlock?.stadiumId)
                    .map((b) => b.id),
                )
              "
            >
              选中本层整圈
            </button>
            <small
              >楼层标高 {{ area.elevation }} m · 末排
              {{
                Number(
                  (
                    area.elevation +
                    rowBlock.z +
                    (rowBlock.rows - 1) * rowBlock.rise
                  ).toFixed(2),
                )
              }}
              m</small
            >
          </div>
        </section>
        <section v-if="tool === 'measure'" class="measure-panel">
          <h3>
            <MoveHorizontal />两点测距<span class="space" /><button
              title="退出测距"
              @click="choose()"
            >
              <X />
            </button>
          </h3>
          <strong>{{
            measurement ? measurement.meters.toFixed(3) + " m" : "请选择起点"
          }}</strong>
          <p v-if="measurement">
            横向
            {{
              (
                Math.abs(measurement.to.x - measurement.from.x) *
                plan.metersPerUnit
              ).toFixed(3)
            }}
            m　纵向
            {{
              (
                Math.abs(measurement.to.y - measurement.from.y) *
                plan.metersPerUnit
              ).toFixed(3)
            }}
            m
          </p>
          <p>
            {{
              measurement?.done
                ? "点击画布开始下一次测量。"
                : "点击两点或拖动鼠标，按住 Shift 可水平或垂直测量。"
            }}
          </p>
          <p>按图纸比例换算，仅供布局参考，不计入保存和撤销。</p>
        </section>
        <section v-else-if="tool === 'boundary' && !current && guideZoneMode" data-testid="guide-tool-panel">
          <h3><Scan />引导参考区</h3>
          <p>
            单击添加角点，点首点或回车闭合，也可拖出矩形。用于绘制黄金观影区、VIP 体验区、遮挡提示等纯视觉引导轮廓，不生成或修改座位。
          </p>
          <button
            v-if="hasCinemaScreen"
            type="button"
            class="outline wide"
            data-testid="btn-generate-sweet-spot"
            @click="generateSweetSpotPolygon"
          >
            按银幕生成黄金观影区
          </button>
        </section>
        <section v-else-if="tool === 'boundary' && !current">
          <h3><Scan />分区边界</h3>
          <p>
            单击添加角点，点首点或回车闭合，也可拖出矩形。用于框选内部座位、统一改价位、智能填充与联动排座。
          </p>
        </section>
        <section v-else-if="tool === 'brush'">
          <h3><Paintbrush />连续刷区</h3>
          <div class="segments">
            <button
              v-for="r in ranges"
              :key="r.value"
              :class="{ active: brush === r.value }"
              @click="brush = r.value"
            >
              {{ r.label }}
            </button>
          </div>
          <p>悬停预览范围，按住拖动上色。Alt 点击取色，每笔可撤销。</p>
        </section>
        <section v-else-if="tool === 'seat'" class="seat-panel">
          <h3>
            <Armchair />编辑座位<span class="space" /><button @click="choose()">
              <X />
            </button>
          </h3>
          <div class="segments">
            <button :class="{ active: !seatMove }" @click="seatMove = false">
              框选座位
            </button>
            <button :class="{ active: seatMove }" @click="seatMove = true">
              拖动座位
            </button>
          </div>
          <p v-if="seatMove" class="seat-hint">
            拖动选区微调位置，Shift
            限制方向。与其他座位或设施重叠时保留上一个有效位置。
          </p>
          <button
            class="outline wide seat-reset"
            v-if="picks.some((o) => o.b.overrides[o.s.key]?.offset)"
            @click="resetOffsets"
          >
            恢复座位原位
          </button>
          <div class="seat-summary">
            <strong>已选 {{ picks.length }} 个座位</strong>
            <p class="seat-meta">
              {{ area.name }} ·
              {{ picks.length ? selectedName : "点击或框选座位" }}
            </p>
            <p v-if="picks.length === 1" class="seat-meta">
              {{ picks[0].b.section || picks[0].b.name }} ·
              {{ picks[0].s.row ? picks[0].s.row + " 排" : "" }}
              {{ picks[0].s.num }} 座
            </p>
          </div>
          <div v-if="picks.length" class="pair seat-actions">
            <button
              v-for="scope in expansions"
              :key="scope.value"
              class="outline"
              @click="ed.expandSeats(scope.value)"
            >
              选中{{ scope.label }}
            </button>
          </div>
        </section>
        <section v-else-if="isGuideBoundary && current">
          <GuideZonePanel
            :block="current"
            :enclosed-count="enclosed.length"
            @rename="(name) => edit(() => (current!.name = name))"
            @set-purpose="(purpose) => setBoundaryPurpose(purpose)"
            @set-color="(color) => edit(() => (current!.color = color))"
            @select-enclosed="selectEnclosed"
            @send-to-back="edit(() => moveBoundaryToBottom(current!.id))"
            @remove="ed.remove()"
          />
        </section>
        <section v-else-if="current">
          <h3>
            <Grip />{{ BLOCK_KIND_NAMES[current.kind] ?? current.kind }}<span class="space" /><small
              v-if="current.kind === 'rows' || current.kind === 'table'"
              >{{ shapesCount }} 个座位</small
            ><button @click="choose()"><X /></button>
          </h3>
          <label>{{
            current.kind === "rows" ? "排块名称" : "名称或文字"
          }}</label><input
            class="field"
            aria-label="物体名称"
            :value="current.name"
            @change="textChange(current, $event)"
            maxlength="28"
          />
          <template v-if="anySeats">
            <label>价位区</label>
            <ElSelect
              aria-label="所选物体价位区"
              :model-value="activeBand"
              placeholder="混合价位"
              style="width: 100%"
              @change="(v: string) => ed.applyBand(v)"
            >
              <ElOption v-for="v in plan.bands" :key="v.id" :value="v.id" :label="v.name" />
            </ElSelect>
          </template>
          <template v-if="current.kind === 'rows'"
            ><label>分区名称</label
            ><input
              class="field"
              aria-label="分区名称"
              maxlength="32"
              :placeholder="current.name"
              :value="current.section || ''"
              @change="fieldChange('section', $event)"
          /></template>
          <template v-if="current.kind === 'boundary'">
            <label>边界颜色</label>
            <ElSelect
              aria-label="边界颜色"
              data-testid="boundary-color-select"
              :model-value="current.band"
              style="width: 100%"
              @change="(v: string) => ed.applyBand(v)"
            >
              <ElOption v-for="b in plan.bands" :key="b.id" :value="b.id" :label="b.name" />
            </ElSelect>
            <button
              class="outline wide restore"
              :disabled="!enclosed.length"
              @click="selectEnclosed"
            >
              选中区内 {{ enclosed.length }} 座
            </button>
            <button
              v-if="enclosed.length"
              class="outline wide restore"
              @click="colorEnclosed"
            >
              区内统一价位
            </button>
            <p>按座位中心判断范围，统一价位会覆盖区内原价位。</p>
            <button
              v-if="enclosed.length || linkedGrid"
              class="outline wide restore"
              @click="groupZone"
            >
              整体移动分区
            </button>
            <template v-if="linkedGrid"
              ><p>已关联 {{ linkedGrid.name }}，调整轮廓后自动重新填充。</p>
              <button class="outline wide" @click="unlink(linkedGrid)">
                解除联动
              </button></template
            >
            <button v-else class="outline wide" @click="fillOpen = !fillOpen">
              {{ fillOpen ? "取消填充" : "智能填充座位" }}
            </button>
            <template v-if="fillOpen && !linkedGrid">
              <div class="fill-link">
                跟随分区边界<ElSwitch
                  v-model="linkFill"
                  aria-label="跟随分区边界"
                />
              </div>
              <div class="pair">
                <label
                  >座距<ElInputNumber
                    v-model="fillGap"
                    :min="16"
                    :max="200"
                    :precision="0"
                    :value-on-clear="fillGap"
                    controls-position="right"
                    aria-label="填充座距"
                /></label>
                <label
                  >排距<ElInputNumber
                    v-model="fillStep"
                    :min="16"
                    :max="200"
                    :precision="0"
                    :value-on-clear="fillStep"
                    controls-position="right"
                    aria-label="填充排距"
                /></label>
              </div>
              <p>
                {{
                  proposed?.error ||
                  "沿边界方向布置，预留边距并跳过已占用位置。座位采用边界价位。"
                }}
              </p>
              <button
                class="primary wide"
                :disabled="!proposed?.count"
                @click="applyFill"
              >
                填充 {{ proposed?.count ?? 0 }} 座
              </button>
            </template>
          </template>
          <template v-if="current.kind === 'table'">
            <label>桌子形状</label>
            <ElSelect
              aria-label="桌子形状"
              :model-value="current.tableShape || 'circle'"
              style="width: 100%"
              @change="(v: string) => fieldChange('tableShape', v)"
            >
              <ElOption value="circle" label="圆形" />
              <ElOption value="rect" label="矩形" />
            </ElSelect>
          </template>
          <template v-if="current.kind === 'stage'">
            <label>物体类型</label>
            <ElSelect
              aria-label="物体类型"
              :model-value="current.objectType || '舞台'"
              style="width: 100%"
              @change="(v: string) => fieldChange('objectType', v)"
            >
              <ElOption
                v-for="k in [
                  '舞台',
                  '银幕',
                  '延伸台',
                  '控台',
                  '舞池',
                  '吧台',
                  '入口',
                  '安全出口',
                  '柱子',
                  '墙',
                ]"
                :key="k"
                :value="k"
                :label="k"
              />
            </ElSelect>
          </template>
          <template v-if="current.kind === 'text'"
            ><label>字号</label
            ><ElInputNumber
              controls-position="right"
              aria-label="字号"
              :min="8"
              :max="96"
              :model-value="current.fontSize || 14"
              style="width: 100%"
              @change="(v) => v != null && fieldChange('fontSize', String(v))"
          /></template>
          <div class="pair">
            <div v-for="f in fields" :key="f[0]">
              <label>{{ f[1] }}</label
              ><ElInputNumber
                controls-position="right"
                :aria-label="f[1]"
                :step="
                  ['rise', 'z', 'rotation', 'height'].includes(f[0]) ? 0.05 : 1
                "
                :min="f[2]"
                :max="f[3]"
                :disabled="f[0] === 'first' && current.numbering === 'center-parity'"
                :model-value="
                  f[0] === 'first' && current.numbering === 'center-parity'
                    ? 1
                    : Number(current[f[0]].toFixed(2))
                "
                style="width: 100%"
                @update:model-value="
                  (v) => v != null && current && live(current, f, v)
                "
                @change="() => finishLive()"
                @blur="finishLive($event)"
              />
            </div>
          </div>
          <template v-if="current.kind === 'rows'">
            <div class="pair">
              <div>
                <label>排号类型</label>
                <ElSelect
                  aria-label="排号类型"
                  :model-value="rowMode(current)"
                  style="width: 100%"
                  @change="(v: string) => fieldChange('rowMode', v)"
                >
                  <ElOption value="number" label="数字" />
                  <ElOption value="letter" label="字母" />
                  <ElOption value="letter-no-io" label="跳过 I 和 O" />
                  <ElOption value="none" label="无" />
                </ElSelect>
              </div>
              <div>
                <label>起始排号</label
                ><input
                  class="field"
                  aria-label="起始排号"
                  :disabled="rowMode(current) === 'none'"
                  :value="rowText(rowMode(current), current.start)"
                  @change="startRow"
                />
              </div>
            </div>
            <label>座位编号与方向</label>
            <div class="pair">
              <ElSelect
                aria-label="编号规则"
                data-testid="row-numbering-select"
                :model-value="current.numbering"
                style="width: 100%"
                @change="numbering"
              >
                <ElOption value="continuous" label="连续" />
                <ElOption value="skip" label="隔号" />
                <ElOption value="odd" label="仅奇数" />
                <ElOption value="even" label="仅偶数" />
                <ElOption value="serial" label="跨排连续" />
                <ElOption value="center-parity" label="中心奇偶分列" />
                <ElOption v-if="current.numbering === 'split-center'" value="split-center" label="中分（旧版）" />
              </ElSelect>
              <ElSelect
                aria-label="编号起始方向"
                data-testid="row-direction-select"
                :model-value="current.reverse !== !!current.mirrored ? '右侧' : '左侧'"
                style="width: 100%"
                @change="reverse"
              >
                <ElOption value="左侧" label="左侧" />
                <ElOption value="右侧" label="右侧" />
              </ElSelect>
            </div>
            <p v-if="current.numbering === 'center-parity'">
              固定从 1 开始，{{
                current.reverse !== !!current.mirrored
                  ? "左奇右偶"
                  : "左偶右奇"
              }}。切换方向可对调两侧。
            </p>
            <p v-else-if="current.numbering === 'split-center'">
              此图沿用旧版起号规则。改用中心奇偶分列会重新编号。
            </p>
            <p v-else-if="current.numbering === 'serial'">
              逐排累加，移除座位保留原号。
            </p>
            <ElCollapse
              v-if="sampleNumbers.length"
              v-model="numberListOpen"
              class="number-list"
            >
              <ElCollapseItem name="preview">
                <template #title>
                  <span class="row-preview" title="展开逐排编号预览">
                    {{ sampleNumbers[0].labels }} · {{ sampleNumbers[0].numbers }}
                  </span>
                </template>
                <div aria-label="逐排编号预览">
                  <p
                    class="row-preview"
                    v-for="line in sampleNumbers"
                    :key="line.index"
                  >
                    {{ line.labels }} · {{ line.full }}
                    <button
                      type="button"
                      class="slot-restore"
                      v-for="slot in line.removed"
                      :key="slot.key"
                      :aria-label="
                        '恢复第 ' + (line.index + 1) + ' 行 ' + slot.num + ' 座'
                      "
                      @click="restoreSeats(slot.key)"
                    >
                      恢复 {{ slot.num }} 座
                    </button>
                  </p>
                </div>
              </ElCollapseItem>
            </ElCollapse>
            <p v-if="removedCount || current.aisles || current.boundaryId">
              [座号] 为移除缺口，│ 为过道，· 为裁剪位置。
            </p>
            <template
              v-if="
                current.cols > 1 &&
                !current.ellipse &&
                !current.path &&
                !current.boundaryId
              "
              ><div class="fill-link">
                过道位置<ElSwitch
                  v-model="aisleByNumber"
                  aria-label="按首排座号"
                  active-text="按首排座号"
                />
              </div>
              <input
                class="field"
                aria-label="过道位置"
                :placeholder="
                  aisleByNumber ? '座号，逗号分隔' : '列序号，逗号分隔'
                "
                :aria-invalid="!!aisleError"
                @input="aisleError = ''"
                :value="aisleInput"
                @change="aisles($event)"
              />
              <p role="alert" class="danger" v-if="aisleError">
                {{ aisleError }}
              </p>
              <p v-else-if="aisleByNumber">
                按旋转前首排座号，在该座右侧留过道。删座保留原号。
              </p></template
            >
            <button
              class="outline wide restore"
              v-if="removedCount"
              @click="restoreSeats()"
            >
              恢复 {{ removedCount }} 个已移除座位
            </button>
          </template>
          <label v-if="current.kind === 'stage' || current.kind === 'text'"
            >颜色
            <EditorColor
              label="物体颜色"
              :color="current.color"
              @change="setColor(current, $event)"
          /></label>
        </section>
        <section v-else-if="selected.length">
          <h3>已选 {{ selected.length }} 个物体</h3>
          <div v-if="tierSelection" class="join-stand">
            <strong>整层设置</strong>
            <ElSelect
              aria-label="切换楼座"
              data-testid="tier-level-select"
              :model-value="index"
              style="width: 100%"
              @change="(v: number) => jumpTier(v)"
            >
              <ElOption
                v-for="{ a, i } in tierLevels"
                :key="a.id"
                :value="i"
                :label="`${a.name} · ${a.elevation} m`"
              />
            </ElSelect>
            <label
              >本层标高 (m)<ElInputNumber
                controls-position="right"
                :step="0.1"
                :model-value="area.elevation"
                style="width: 100%"
                @change="setElevation"
            /></label>
            <label
              >整层排数<ElInputNumber
                controls-position="right"
                :min="1"
                :max="100"
                placeholder="混合"
                :model-value="tierNumber('rows') === '' ? undefined : Number(tierNumber('rows'))"
                style="width: 100%"
                @change="(v) => changeTier('rows', v)"
            /></label>
            <label
              >整层逐排升高 (m)<ElInputNumber
                controls-position="right"
                :step="0.01"
                :min="0"
                :max="10"
                placeholder="混合"
                :model-value="tierNumber('rise') === '' ? undefined : Number(tierNumber('rise'))"
                style="width: 100%"
                @change="(v) => changeTier('rise', v)"
            /></label>
            <p>调整排数时固定首排。下方价位区可应用到本层整圈。</p>
          </div>
          <p v-if="ed.ringSelection.value">
            拖动绿色控制点同步调整内径和排数，空心点旋转整组。点击空白处退出多选。
          </p>
          <div v-else-if="!tierSelection" class="align-grid">
            <ElButton
              v-for="[axis, edge, name] in alignment"
              :key="name"
              @click="ed.align(axis, edge)"
              >{{ name }}</ElButton
            >
          </div>
          <button
            v-if="selected.length === 2 && selected.every((b) => b.rowWidths)"
            class="outline wide restore"
            @click="replaceRows()"
          >
            重新合并看台
          </button>
          <template
            v-if="selected.length === 2 && selected.every(canSplitGrid)"
          >
            <div class="actions">
              <button class="outline" @click="replaceRows()">合并排块</button>
              <button class="outline" @click="replaceRows(undefined, true)">
                靠拢合并
              </button>
            </div>
            <p>
              合并要求座号相连、行列对齐。靠拢合并会移动后段，沿用前段分区和起始号，留一条过道。两种操作都会重建后段座位
              ID。
            </p>
          </template>
          <BatchNumbering
            v-if="selected.filter((b) => b.kind === 'rows').length > 1"
            :editor="ed"
          />
        </section>
        <section v-else-if="tool !== 'rows'">
          <h3><Layers />区域属性</h3>
          <label>区域名称</label
          ><input
            class="field"
            aria-label="区域名称"
            :value="area.name"
            @change="textChange(area, $event)"
            maxlength="24"
          />
          <label>楼层标高 (m)</label>
          <ElInputNumber
            controls-position="right"
            :step="0.1"
            aria-label="楼层标高 (m)"
            :model-value="area.elevation"
            style="width: 100%"
            @change="setElevation"
          />
          <div class="metric">
            <span>区域座位数</span
            ><strong>{{ stats.areas[index] }} <small>座</small></strong>
          </div>
        </section>
        <SightlinePanel
          :key="`sightline-${plan.id}-${index}`"
          :plan="plan"
          :floor-index="index"
          @select-occluded="selectOccludedSeats"
          @mark-restricted-notes="markOccludedNotes"
          @assign-band="assignOccludedBand"
        />
        <section
          class="move-area"
          v-if="selected.length && plan.areas.length > 1 && !isGuideBoundary"
        >
          <ElSelect
            aria-label="移至区域"
            model-value=""
            placeholder="移至区域…"
            style="width: 100%"
            @change="(v: string) => ed.moveArea(v)"
          >
            <ElOption
              v-for="a in plan.areas"
              :key="a.id"
              :value="a.id"
              :label="a.name"
              :disabled="a.id === area.id"
            />
          </ElSelect>
        </section>
        <section
          v-if="!selected.length || anySeats"
          :class="{ compact: !!ids.length }"
        >
          <h3>
            <Palette />{{ ids.length ? "指定价位区" : "价位区"
            }}<span class="space" /><small v-if="!ids.length">全场分布</small>
          </h3>
          <div v-if="!ids.length" class="distribution">
            <span
              v-for="b in plan.bands"
              :key="b.id"
              :style="{ flex: stats.counts[b.id] || 0, background: b.color }"
            />
          </div>
          <div class="bands" v-if="tool !== 'brush' && !quickBands">
            <button
              v-for="b in plan.bands"
              :key="b.id"
              :class="{ chosen: b.id === activeBand }"
              @click="ed.applyBand(b.id)"
            >
              <b :style="{ background: b.color }" />{{ b.name
              }}<span class="space" /><span>{{ stats.counts[b.id] || 0 }}</span
              ><Check v-if="b.id === activeBand" /><span class="blank" v-else />
            </button>
          </div>
          <div class="ink-list" v-else>
            <div
              v-for="b in plan.bands"
              :key="b.id"
              :class="{ chosen: band === b.id }"
              @click="
                band = b.id;
                brushCount = 0;
              "
            >
              <EditorColor
                :label="b.name + '颜色'"
                :color="b.color"
                @change="setColor(b, $event)"
              />
              <input
                class="ink-name"
                :value="b.name"
                :aria-label="b.name + '名称'"
                maxlength="16"
                @change="editBand(b, $event)"
              />
              <button
                :aria-label="(quickBands ? '默认价位 ' : '刷区 ') + b.name"
                :title="'使用' + b.name"
              >
                {{ stats.counts[b.id] || 0 }}<Check v-if="b.id === band" /><span
                  class="blank"
                  v-else
                />
              </button>
              <button
                v-if="quickBands"
                class="remove-band"
                :disabled="!ed.canDropBand(b.id)"
                :aria-label="'删除价位区 ' + b.name"
                :title="
                  ed.canDropBand(b.id)
                    ? '删除价位区'
                    : '保留最后一个或仍有关联的价位区'
                "
                @click.stop="ed.dropBand(b.id)"
              >
                <Trash2 />
              </button>
            </div>
            <button class="outline wide" v-if="!manage" @click="ed.addBand('价位区')">
              <Plus />添加价位区
            </button>
          </div>
          <button class="outline wide" @click="manage = true">
            <Palette />管理价位区
          </button>
          <p v-if="!ids.length && tool !== 'seat' && tool !== 'brush'">
            新建座位默认归入「{{ defaultName }}」。切换到选座工具可批量调整。
          </p>
        </section>
        <section v-if="tool === 'seat' && picks.length">
          <h3><Accessibility />座位属性</h3>
          <label>{{ picks.length === 1 ? "单座行标签" : "批量行标签" }}</label>
          <input
            class="field"
            :aria-label="picks.length === 1 ? '单座行标签' : '批量行标签'"
            maxlength="10"
            :value="commonRow"
            :placeholder="
              picks.length === 1
                ? '自动 · ' + (picks[0].s.autoRow || '无')
                : '输入统一标签，留空使用自动排号'
            "
            @change="seatChange('rowLabel', $event)"
          />
          <button
            v-if="picks.some((p) => p.s.rowLabel)"
            class="outline wide restore"
            @click="edit(() => ed.patchSeats({ rowLabel: '' }))"
          >
            恢复自动排号
          </button>
          <label>座位类型</label>
          <ElSelect
            aria-label="座位类型"
            data-testid="seat-access-select"
            :model-value="commonAccess"
            placeholder="多种类型"
            style="width: 100%"
            @change="(v: string) => seatChange('access', v)"
          >
            <ElOption value="无" label="无" />
            <ElOption value="轮椅位" label="轮椅位" />
            <ElOption value="陪同座位" label="陪同座位" />
          </ElSelect>
          <label>物理状态</label>
          <div class="segments" data-testid="seat-disabled-segments">
            <button
              :class="{ active: commonDisabled === false }"
              @click="setSeatDisabled(false)"
            >
              正常可用
            </button>
            <button
              :class="{ active: commonDisabled === true }"
              @click="setSeatDisabled(true)"
            >
              物理禁用
            </button>
          </div>
          <label>状态标签（逗号分隔）</label>
          <input
            class="field"
            aria-label="座位标签"
            data-testid="seat-tags-input"
            maxlength="80"
            :value="commonTags ?? ''"
            :placeholder="
              commonTags === null
                ? '多种标签，输入后统一替换'
                : '例如：损坏, 维修'
            "
            @change="setSeatTags($event)"
          />
          <div class="segments" style="margin-top: 6px; flex-wrap: wrap">
            <button
              v-for="tag in quickSeatTags"
              :key="tag"
              :class="{
                active:
                  commonTags !== null &&
                  parseSeatTags(commonTags).includes(tag),
              }"
              @click="toggleQuickSeatTag(tag)"
            >
              {{ tag }}
            </button>
          </div>
          <label>向观众显示的说明</label
          ><input
            class="field"
            aria-label="座位说明"
            maxlength="120"
            :value="commonNote || ''"
            :placeholder="
              commonNote === null
                ? '多种说明，输入后统一替换'
                : '例如：侧面视角，部分遮挡'
            "
            @change="seatChange('note', $event)"
          />
        </section>
        <section class="actions" v-if="(selected.length || tool === 'seat') && !isGuideBoundary">
          <button
            v-if="selected.length"
            class="outline"
            @click="ed.duplicate()"
          >
            <Copy />复制
          </button>
          <button
            v-if="selected.length"
            class="outline"
            title="向右镜像复制"
            @click="ed.duplicate(true)"
          >
            镜像
          </button>
          <button
            class="outline danger"
            :disabled="!ids.length"
            @click="removeSelection"
          >
            <Trash2 />{{ tool === "seat" ? "移除座位" : "删除" }}
          </button>
          <button class="primary" v-if="tool === 'seat'" @click="choose()">
            完成
          </button>
        </section>
      </aside>
    </main>
    <EditorDialog
      :mode="
        gallery
          ? 'gallery'
          : manage
            ? 'manage'
            : settings
              ? 'settings'
              : help
                ? 'help'
                : null
      "
      :library="library"
      :bands="plan.bands"
      :band-counts="stats.counts"
      :disabled-seat-color="disabledSeatColor"
      :floor-envelope="floorEnvelope"
      :message="message"
      @set-disabled-seat-color="setDisabledSeatColor"
      @set-floor-envelope="setFloorEnvelope"
      :can-drop-band="(id) => ed.canDropBand(id)"
      @close="
        help = false;
        manage = false;
        settings = false;
        gallery = false;
      "
      @open-plan="(p, isTpl) => ed.open(p, isTpl)"
      @create-plan="(base) => ed.create(base)"
      @choose-template="(t) => ed.open(createVenueTemplate(t), true)"
      @reorder-band="(from, to) => ed.reorder('bands', from, to)"
      @start-band-sort="(i) => (sorting = { kind: 'bands', i })"
      @end-band-sort="sorting = null"
      @drop-band-at="(i) => dropAt('bands', i)"
      @set-band-color="(b, c) => setColor(b, c)"
      @edit-band-name="(b, e) => editBand(b, e)"
      @drop-band="(id) => ed.dropBand(id)"
      @add-band="ed.addBand('价位区')"
    />
  </div>
  <TicketStudio
    v-if="tickets"
    :plan="plan"
    :workspace="tickets"
    :publish-version="ed.publishVersion"
    @close="tickets = undefined"
  />
  <H5ExportDialog
    v-model="h5Modal"
    v-model:show-index="h5ShowIndex"
    v-model:origin="h5Origin"
    v-model:target="h5Target"
    :stats="h5Stats"
    :findings="findings"
    :warnings="h5Warnings"
    :shows="h5Shows"
    :url="h5Url"
    :json="h5Json"
    :size-text="h5SizeText"
    :copied-text="h5Copied"
    @rebuild="rebuildH5Bundle"
    @locate="locateFinding"
    @copy="copyH5Text"
    @download="downloadH5Json"
  />
</template>
<style scoped lang="less">
.path-board {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: crosshair;
  touch-action: none;
  z-index: 2;
}
</style>
