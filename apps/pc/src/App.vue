<script setup lang="ts">
import {
  ElAlert,
  ElButton,
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElDialog,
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
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/slider/style/css";
import "element-plus/es/components/switch/style/css";
import { confirmAction } from "./confirm";
import {
  ref,
  watch,
  computed,
  onMounted,
  onUnmounted,
  defineAsyncComponent,
} from "vue";
import {
  Ticket,
  Orbit,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Ruler,
  Scan,
  MoveHorizontal,
  ArrowLeft,
  Undo2,
  Redo2,
  Save,
  MousePointer2,
  Armchair,
  Paintbrush,
  Hand,
  Grip,
  CircleDotDashed,
  Pentagon,
  Square,
  Type,
  Minus,
  Plus,
  Maximize,
  ChevronDown,
  Trash2,
  Layers,
  Palette,
  Check,
  Copy,
  X,
  Accessibility,
  Eye,
  Keyboard,
} from "@lucide/vue";
import {
  analyzePlanForH5,
  buildH5PreviewUrl,
  DEFAULT_H5_ORIGIN,
  type BundleStats,
  type PcH5Bundle,
} from "./tickets/h5-bundle";
import {
  readStoredH5Origin,
  saveStoredH5Origin,
} from "./data/preferences";
import { newShow, type Show } from "./tickets/sales";

const icons = [
  MousePointer2,
  Armchair,
  Paintbrush,
  Hand,
  Grip,
  CircleDotDashed,
  Pentagon,
  Square,
  Type,
];
const tips = [
  "选择并移动",
  "编辑单个座位",
  "连续刷区",
  "平移",
  "绘制座位排",
  "放置桌子",
  "绘制站立区",
  "舞台或其他物体",
  "文本标签",
];
const labels = [
  "选择",
  "选座",
  "刷区",
  "平移",
  "绘排",
  "桌位",
  "站区",
  "物体",
  "文本",
];
import { editor, tools, names } from "./editor";
import RingBuilder from "./RingBuilder.vue";
import { sameRing, fitFanArc, overlapsFan } from "@itagan/venue-engine/core";
import RowGuides from "./RowGuides.vue";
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
} from "@itagan/venue-engine/core";
import TemplatePicker from "./TemplatePicker.vue";
import { createVenueTemplate } from "@ep/scenarios/templates";
const expansions = ["本排", "本块", "同分区", "同价位"] as const;
import BatchNumbering from "./BatchNumbering.vue";
const EditorColor = defineAsyncComponent(() => import("./EditorColor.vue"));
const TicketStudio = defineAsyncComponent(
  () => import("./tickets/TicketStudio.vue"),
);
import CanvasRulers from "./CanvasRulers.vue";
import VenueMinimap from "./VenueMinimap.vue";
import { useScene } from "./scene";
import { type Block } from "@itagan/venue-engine";
import { seats, type Layout, layoutOf, capacity, fanMetrics, fanCenter, placeFan, rowCount, rowMode, rowIndex, rowText } from "@itagan/venue-engine/layout";
import { world } from "@itagan/venue-engine/geometry";
import PreflightList from "./tickets/PreflightList.vue";
import { inspectShow, type Finding } from "./tickets/preflight";
import { readPlan, type Plan } from "@itagan/venue-engine";
import { useData, type Workspace } from "./data";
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
const tickets = ref<Workspace>();
const opening = ref(false);
async function openTickets() {
  if (opening.value || saving.value) return;
  opening.value = true;
  try {
    tickets.value = await api.getWorkspace(plan.value);
  } catch (e) {
    notify((e as Error).message);
  } finally {
    opening.value = false;
  }
}
const h5Modal = ref(false);
const h5Shows = ref<Show[]>([]);
const h5ShowIndex = ref(0);
const envH5Origin =
  (import.meta.env.VITE_H5_ORIGIN as string | undefined)?.trim() ||
  DEFAULT_H5_ORIGIN;
const h5Origin = ref(readStoredH5Origin(envH5Origin));
const h5Target = ref<"seats" | "detail">("seats");
const h5Json = ref("");
const h5Url = ref("");
const findings = ref<Finding[]>([]);
function locateFinding(item: Finding) {
  h5Modal.value = false;
  if (item.floor < 0) { void openTickets(); return; }
  ed.switchArea(item.floor);
  choose(item.seat ? "seat" : "select");
  ed.select(item.ids);
  focusSelection();
}
const h5Warnings = ref<string[]>([]);
const h5Stats = ref<BundleStats | null>(null);
const h5SizeText = ref("");
const h5Copied = ref("");

let exportRequest = 0;
async function rebuildH5Bundle() {
  const request = ++exportRequest;
  h5Url.value = "";
  h5Json.value = "";
  h5SizeText.value = "";
  h5Copied.value = "";
  const draft = ed.exportPlan();
  const selectedShow = h5Shows.value[h5ShowIndex.value];
  const stats = analyzePlanForH5(draft, selectedShow);
  h5Stats.value = stats;
  findings.value = inspectShow(draft,selectedShow);
  h5Warnings.value = stats.warnings.filter(w=>!findings.value.some(i=>w.startsWith(i.message)));
  const bundle: PcH5Bundle = {
    schema: "ep-pc-h5-v1",
    plan: draft,
    show: selectedShow,
  };
  if (findings.value.some(f => f.blocking)) return;
  const url = await buildH5PreviewUrl(bundle, h5Origin.value, h5Target.value);
  if (request !== exportRequest) return;
  saveStoredH5Origin(h5Origin.value);
  h5Json.value = JSON.stringify(bundle, null, 2);
  h5Url.value = url;
  const rawKb = (new TextEncoder().encode(h5Json.value).length / 1024).toFixed(1);
  const urlKb = (h5Url.value.length / 1024).toFixed(1);
  h5SizeText.value = `JSON ${rawKb} KB · 压缩链接 ${urlKb} KB`;
  if (h5Url.value.length > 32 * 1024) {
    h5Warnings.value = [
      ...h5Warnings.value,
      "压缩链接超过 32 KB，超大场馆建议下载 JSON 文件或通过后端 HTTP 同步",
    ];
  }
}

function downloadH5Json() {
  if (!h5Json.value) return;
  const blob = new Blob([h5Json.value], { type: "application/json;charset=utf-8" });
  const a = document.createElement("a");
  const slug = (ed.exportPlan().name || "venue").replace(/[^\w\u4e00-\u9fa5-]+/g, "-");
  a.href = URL.createObjectURL(blob);
  a.download = `${slug}-h5-bundle.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  h5Copied.value = `已下载 ${a.download}`;
}

async function openH5Export() {
  h5Copied.value = "";
  let draft: Plan;
  try {
    draft = readPlan(ed.exportPlan()).plan;
  } catch (error) {
    notify(error instanceof Error ? error.message : "座位图无法导出");
    return;
  }
  try {
    const ws = await api.getWorkspace(draft);
    h5Shows.value = ws.bindings.length
      ? ws.bindings.map((b) => b.show)
      : [newShow(draft, 0)];
  } catch (error) {
    notify(error instanceof Error ? error.message : "读取场次失败，请重试");
    return;
  }
  h5ShowIndex.value = 0;
  await rebuildH5Bundle();
  h5Modal.value = true;
}

async function copyH5Text(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    h5Copied.value = `${label}已复制到剪贴板`;
  } catch {
    h5Copied.value = "请手动全选文本框复制";
  }
}
const sorting = ref<{ kind: "areas" | "bands"; i: number } | null>(null);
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
function ringDone(spacing: number) {
  seam.value = spacing;
  ringOpen.value = false;
  fit();
  notify("已生成看台，可选中任一扇区单独编辑");
}
function join(direction: 1 | -1) {
  try {
    ed.appendFan(direction, seam.value);
    fit();
  } catch (e) {
    notify((e as Error).message);
  }
}
function selectRing(b: Block) {
  ed.select(area.value.blocks.filter((o) => sameRing(o, b)).map((o) => o.id));
}
const help = ref(false),
  manage = ref(false);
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
  } else f.push(["w", "宽度", 36, 5000], ["h", "高度", 24, 5000]);
  if (b.kind === "standing") f.push(["capacity", "容量（人）", 1, 100000]);
  if (b.kind === "rows") f.push(["rise", "逐排升高 (m)", 0, 10]);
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
function value(e: Event) {
  return (e.target as HTMLInputElement).value;
}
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
const ranges = ["单座", "整排", "整块"];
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
function drawMode(mode: "矩形拉排" | "自由单排" | "曲线单排") {
  clearCurve();
  freeRow.value = mode !== "矩形拉排";
  curveRow.value = mode === "曲线单排";
}
import { usePath } from "./usePath";
const pathEditor = usePath(ed, camera);
const {
  draft: pathDraft,
  result: pathResult,
  preview: pathPreview,
} = pathEditor;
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
function unlink(grid: Block) {
  edit(() => delete grid.boundaryId);
}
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
function colorEnclosed() {
  const b = current.value;
  if (!b) return;
  const hits = new Set(enclosed.value);
  const targets = ed.shapes.value;
  edit(() => {
    for (const { b: block, list } of targets) {
      const overrides = { ...block.overrides };
      let changed = false;
      for (const s of list)
        if (hits.has(s.id)) {
          overrides[s.key] = { ...overrides[s.key], band: b.band };
          changed = true;
        }
      if (changed) block.overrides = overrides;
    }
  });
  notify("已将区内 " + hits.size + " 座设为边界价位");
}
function resetOffsets() {
  const picked = picks.value;
  edit(() => {
    for (const { b, s } of picked) {
      const meta = b.overrides[s.key];
      if (meta) delete meta.offset;
    }
  });
}

function switchLayout(l: Layout) {
  drawMode("矩形拉排");
  ed.switchLayout(l);
}
const guideMode = ref<"过道" | "拆分">();
watch(
  [() => current.value?.id, tool, preview],
  () => (guideMode.value = undefined),
);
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
function selectEnclosed() {
  const seats = enclosed.value;
  choose("seat");
  ed.select(seats);
}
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

let session: { before: string; block: Block; original: Block } | undefined;
let revertingLive = false;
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
  const original = session?.original ?? { ...b };
  const next = { ...original, [key]: n };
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
    if (
      key === "fanAngle" &&
      n !== original.fanAngle &&
      neighbors.some((o) => sameRing(o, original))
    ) {
      try {
        fitFanArc(original, next);
      } catch (error) {
        return reject((error as Error).message);
      }
    }
    placeFan(next, fanCenter(original), next.rotation);
    if (key === "rotation") next.rotation = n;
    if (neighbors.some((o) => overlapsFan(o, next)))
      return reject("与相邻看台重叠，请缩小角度或调整位置");
  }
  if (capacity(next) > 15000) return reject("单组座位超过 15,000，请分区绘制");
  if (!session) session = { before: ed.snapshot(), block: b, original };
  if (key === "curve" && b.layout !== "fan") next.layout = n ? "arc" : "linear";
  Object.assign(b, next);
}
function finishLive(e?: Event) {
  if (session) {
    ed.commit(session.before);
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
function togglePreview() {
  preview.value = !preview.value;
  choose();
}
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
    !(await confirmAction("当前修改尚未保存。放弃修改并返回座位图库？"))
  )
    return;
  if (dirty.value)
    ed.open(
      library.value.find((p) => p.id === plan.value.id) || library.value[0],
    );
  gallery.value = true;
  menu.value = false;
}
function key(e: KeyboardEvent) {
  if (tickets.value || ringOpen.value || opening.value || saving.value) return;
  if (
    help.value ||
    manage.value ||
    gallery.value ||
    (e.target instanceof Element &&
      e.target.closest(".editor-color-panel, .el-color-picker"))
  ) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s")
      e.preventDefault();
    return;
  }
  if (pathEditor.key(e)) return;
  if (e.key === "Alt") setAlt(true);
  if (!(e.target instanceof HTMLInputElement) && polygonKey(e)) return;
  if (e.key === "Escape" && guideMode.value) {
    guideMode.value = undefined;
    return;
  }
  if (e.key === "Escape") {
    if (session && e.target instanceof HTMLInputElement) {
      const { block, original } = session;
      Object.assign(block, original, { layout: original.layout });
      session = undefined;
      revertingLive = true;
      e.target.blur();
      revertingLive = false;
      return;
    }
    gallery.value = false;
    cancel();
    help.value = false;
    manage.value = false;
    menu.value = false;
    preview.value = false;
    choose();
    return;
  }
  if (busy()) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s")
      e.preventDefault();
    return;
  }
  const cmd = e.ctrlKey || e.metaKey,
    k = e.key.toLowerCase();
  if (
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLSelectElement
  ) {
    if (e.key === "Enter" || (cmd && k === "s")) e.target.blur();
    else return;
  }
  if (cmd && k === "s") {
    e.preventDefault();
    save();
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    space.value = true;
    return;
  }
  if (preview.value) return;
  if (cmd && k === "a" && (tool.value === "select" || tool.value === "seat")) {
    e.preventDefault();
    ed.select(
      tool.value === "seat"
        ? ed.shapes.value.flatMap(({ list }) => list.map((s) => s.id))
        : area.value.blocks.map((b) => b.id),
    );
    return;
  }
  if (cmd && ["z", "y", "d"].includes(k)) {
    e.preventDefault();
    if (k === "d") ed.duplicate();
    else history(k === "y" || e.shiftKey);
    return;
  }
  if (cmd) return;
  if (k === "delete" || k === "backspace") {
    e.preventDefault();
    ed.remove();
  }
  if (k.startsWith("arrow") && selected.value.length) {
    const n = e.shiftKey ? 10 : 1;
    e.preventDefault();
    ed.nudge(
      k === "arrowleft" ? -n : k === "arrowright" ? n : 0,
      k === "arrowup" ? -n : k === "arrowdown" ? n : 0,
    );
  }
  if (k === "m") choose("measure");
  if (k === "f") focusSelection();
  if (k === "b") choose("brush");
  if (k === "v") choose();
  if (k === "h") choose("pan");
  if (k === "r") choose("rows");
  if (k === "s") choose("seat");
}
function up(e: KeyboardEvent) {
  if (e.key === "Alt") setAlt(false);
  if (e.code === "Space") space.value = false;
}
function blur() {
  space.value = false;
  cancel();
}
function unload(e: BeforeUnloadEvent) {
  if (dirty.value) {
    e.preventDefault();
    e.returnValue = "";
  }
}
onMounted(() => {
  window.addEventListener("keydown", key);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  window.addEventListener("beforeunload", unload);
});
onUnmounted(() => {
  window.removeEventListener("keydown", key);
  window.removeEventListener("keyup", up);
  window.removeEventListener("blur", blur);
  window.removeEventListener("beforeunload", unload);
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
function setColor(b: { color: string }, color: string) {
  edit(() => (b.color = color));
}
function reverse() {
  edit(() => (current.value!.reverse = !current.value!.reverse));
}
function fieldChange(key: string, e: Event | string) {
  const b = current.value!;
  const v = (typeof e === "string" ? e : value(e)).trim();
  edit(() => {
    if (key === "objectType") {
      if (b.name === (b.objectType || "舞台")) b.name = v;
      if (b.color === "#193c40" || b.color === "#08776d")
        b.color = v === "入口" ? "#08776d" : "#193c40";
    }
    Object.assign(b, {
      [key]: key === "fontSize" ? Math.max(8, Math.min(96, Number(v))) : v,
    });
    if (key === "rowMode") {
      b.letters = v === "字母" || v === "跳过 I 和 O";
      if (v === "无") b.numbering = "跨排";
    }
  });
}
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
function jumpTier(i: number) {
  const id = tierSelection.value;
  ed.switchArea(i);
  ed.select(
    area.value.blocks.filter((b) => b.stadiumId === id).map((b) => b.id),
  );
}
function tierNumber(key: "rows" | "rise") {
  const n = selected.value[0]?.[key];
  return selected.value.every((b) => b[key] === n) ? n : "";
}
function changeTier(key: "rows" | "rise", v: number | null | undefined) {
  if (typeof v !== "number" || !Number.isFinite(v)) return;
  ed.changeTier(key, v);
  if (key === "rows") fit();
}
function setElevation(v: number | null | undefined) {
  if (typeof v === "number" && Number.isFinite(v))
    edit(() => (area.value.elevation = v));
}
function restoreSeats(key?: string) {
  const b = rowBlock.value;
  if (!b) return;
  edit(() => {
    for (const line of sampleNumbers.value)
      for (const slot of line.removed) {
        if (key && slot.key !== key) continue;
        const meta = b.overrides[slot.key];
        delete meta.removed;
        if (!Object.keys(meta).length) delete b.overrides[slot.key];
      }
  });
}
</script>
<template>
  <div
    class="editor"
    :inert="!!tickets || opening || saving"
    @click="menu = false"
  >
    <header>
      <svg class="brand" viewBox="0 0 36 36" aria-label="场绘">
        <rect width="36" height="36" rx="10" fill="#096860" />
        <path
          d="M7 10Q18 17 29 10M7 17Q18 24 29 17M10 25Q18 30 26 25"
          fill="none"
          stroke="#fff"
          stroke-width="2.8"
          stroke-linecap="round"
        /></svg
      ><strong class="wordmark">场绘</strong><i />
      <button :title="snapshot ? '返回场次' : '返回座位图库'" @click="back">
        <ArrowLeft />
      </button>
      <input
        class="name"
        aria-label="座位图名称"
        :value="plan.name"
        :readonly="preview"
        @change="textChange(plan, $event)"
        maxlength="48"
      />
      <span class="total">{{ dirty ? "未保存" : "座位图编辑器" }}</span>
      <div class="space" />
      <button
        v-if="!preview"
        title="撤销"
        :disabled="!past.length"
        @click="history()"
      >
        <Undo2 />
      </button>
      <button
        v-if="!preview"
        title="重做"
        :disabled="!future.length"
        @click="history(true)"
      >
        <Redo2 /></button
      ><i v-if="!preview" />
      <button v-if="!preview && !snapshot" class="outline" @click="openTickets">
        <Ticket />关联票务
      </button>
      <button
        v-if="!preview && !snapshot"
        class="outline"
        data-testid="btn-export-h5"
        @click="openH5Export"
      >
        导出给 H5
      </button>
      <button class="outline" @click="togglePreview">
        <Eye />{{ preview ? "退出预览" : "预览" }}
      </button>
      <button
        v-if="conflict && !preview"
        class="primary"
        title="仅另存当前布局，不复制场次、订单或库存"
        @click="saveCopy"
      >
        另存为新图
      </button>
      <button v-else-if="!preview" class="primary" @click="save">
        <Save />{{ snapshot ? "应用到本场" : "保存" }}
      </button>
    </header>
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
      <button v-if="!preview" title="区域选项" @click.stop="menu = !menu">
        <ChevronDown />
      </button>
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
    <div v-if="menu" class="menu">
      <button :disabled="!index" @click="ed.reorder('areas', index, index - 1)">
        <ArrowLeft />区域左移
      </button>
      <button
        :disabled="index === plan.areas.length - 1"
        @click="ed.reorder('areas', index, index + 1)"
      >
        <ArrowRight />区域右移
      </button>
      <button @click="ed.newArea()"><Plus />添加区域</button
      ><button @click="ed.newArea(true)"><Copy />复制当前区域</button
      ><button
        class="danger"
        :disabled="plan.areas.length < 2"
        @click="ed.dropArea"
      >
        <Trash2 />删除当前区域
      </button>
    </div>
    <RingBuilder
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
      <div key="tools" class="tools" v-if="!preview">
        <template v-for="(icon, i) in icons" :key="i"
          ><hr v-if="i === 4" />
          <button
            :title="tips[i]"
            :aria-label="tips[i]"
            :class="{ primary: tools[i] === (space ? 'pan' : tool) }"
            @click="choose(tools[i])"
          >
            <component :is="icon" />{{ labels[i] }}
          </button>
          <button
            v-if="i === 4"
            title="创建环形看台"
            aria-label="体育场看台"
            @click="ringOpen = true"
          >
            <Orbit />体育场
          </button></template
        >
        <button
          aria-label="绘制分区边界"
          title="绘制分区边界"
          :class="{ primary: tool === 'boundary' }"
          @click="choose('boundary')"
        >
          <Scan />边界
        </button>
        <div class="space" />
        <button title="快捷键" @click="help = true"><Keyboard /></button>
      </div>
      <div key="board" class="board" :class="{ ruled: rulers && !preview }">
        <div class="hall" ref="host" aria-label="场馆画布"></div>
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
          {{ brush
          }}<span v-if="brushing || brushCount"
            >{{ brushing || brushCount }} 座</span
          >
        </div>
        <div
          v-if="!preview && tool !== 'measure' && tools.indexOf(tool) >= 4"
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
        <div class="zoom">
          <button
            v-if="ids.length && !preview"
            title="聚焦选区 (F)"
            @click="focusSelection"
          >
            <Scan />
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
        :key="area.id + tool + (current ? current.id : '')"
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
                  @input="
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
                    >拼接间隔 (°)<ElInputNumber
                      size="small"
                      controls-position="right"
                      :min="0"
                      :max="180"
                      :step="0.5"
                      v-model="seam"
                      style="width: 100%"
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
                      size="small"
                      controls-position="right"
                      :min="1"
                      :max="100"
                      aria-label="精确绘制排数"
                      v-model="drawRows"
                      style="width: 100%"
                  /></label>
                  <label
                    >首排座数<ElInputNumber
                      size="small"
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
        <section v-else-if="tool === 'boundary' && !current">
          <h3><Scan />分区边界</h3>
          <p>
            单击添加角点，点首点或回车闭合。也可以拖出矩形。边界不增加容量，绘制后可选中内部座位统一分配价位。
          </p>
        </section>
        <section v-else-if="tool === 'brush'">
          <h3><Paintbrush />连续刷区</h3>
          <div class="segments">
            <button
              v-for="r in ranges"
              :key="r"
              :class="{ active: brush === r }"
              @click="brush = r"
            >
              {{ r }}
            </button>
          </div>
          <p>悬停预览范围，按住拖动上色。Alt 点击取色，每笔可撤销。</p>
        </section>
        <section v-else-if="tool === 'seat'">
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
          <p v-if="seatMove">
            拖动选区微调位置，Shift
            限制方向。与其他座位或设施重叠时保留上一个有效位置。
          </p>
          <button
            class="outline wide"
            v-if="picks.some((o) => o.b.overrides[o.s.key]?.offset)"
            @click="resetOffsets"
          >
            恢复座位原位
          </button>
          <strong>已选 {{ picks.length }} 个座位</strong>
          <p>
            {{ area.name }} ·
            {{ picks.length ? selectedName : "点击或框选座位" }}
          </p>
          <p v-if="picks.length === 1">
            {{ picks[0].b.section || picks[0].b.name }} ·
            {{ picks[0].s.row ? picks[0].s.row + " 排" : "" }}
            {{ picks[0].s.num }} 座
          </p>
          <div v-if="picks.length" class="pair">
            <button
              v-for="scope in expansions"
              :key="scope"
              class="outline"
              @click="ed.expandSeats(scope === '同价位' ? '同样式' : scope)"
            >
              选中{{ scope }}
            </button>
          </div>
        </section>
        <section v-else-if="current">
          <h3>
            <Grip />{{ names[current.kind] }}<span class="space" /><small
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
                v-for="k in ['舞台', '舞池', '吧台', '入口', '柱子', '墙']"
                :key="k"
                :value="k"
                :label="k"
              />
            </ElSelect>
          </template>
          <template v-if="current.kind === 'text'"
            ><label>字号</label
            ><ElInputNumber
              size="small"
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
                size="small"
                controls-position="right"
                :aria-label="f[1]"
                :step="['rise', 'z', 'rotation'].includes(f[0]) ? 0.01 : 1"
                :min="f[2]"
                :max="f[3]"
                :disabled="f[0] === 'first' && current.numbering === '中心奇偶'"
                :model-value="
                  f[0] === 'first' && current.numbering === '中心奇偶'
                    ? 1
                    : Number(current[f[0]].toFixed(2))
                "
                style="width: 100%"
                @update:model-value="
                  (v) => v != null && current && live(current, f, v)
                "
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
                  <ElOption value="数字" label="数字" />
                  <ElOption value="字母" label="字母" />
                  <ElOption value="跳过 I 和 O" label="跳过 I 和 O" />
                  <ElOption value="无" label="无" />
                </ElSelect>
              </div>
              <div>
                <label>起始排号</label
                ><input
                  class="field"
                  aria-label="起始排号"
                  :disabled="rowMode(current) === '无'"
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
                <ElOption value="连续" label="连续" />
                <ElOption value="隔号" label="隔号" />
                <ElOption value="仅奇数" label="仅奇数" />
                <ElOption value="仅偶数" label="仅偶数" />
                <ElOption value="跨排" label="跨排连续" />
                <ElOption value="中心奇偶" label="中心奇偶分列" />
                <ElOption v-if="current.numbering === '中分'" value="中分" label="中分（旧版）" />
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
            <p v-if="current.numbering === '中心奇偶'">
              固定从 1 开始，{{
                current.reverse !== !!current.mirrored
                  ? "左奇右偶"
                  : "左偶右奇"
              }}。切换方向可对调两侧。
            </p>
            <p v-else-if="current.numbering === '中分'">
              此图沿用旧版起号规则。改用中心奇偶分列会重新编号。
            </p>
            <p v-else-if="current.numbering === '跨排'">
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
                size="small"
                controls-position="right"
                :step="0.1"
                :model-value="area.elevation"
                style="width: 100%"
                @change="setElevation"
            /></label>
            <label
              >整层排数<ElInputNumber
                size="small"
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
                size="small"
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
            size="small"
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
        <section
          class="move-area"
          v-if="selected.length && plan.areas.length > 1"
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
        <section class="actions" v-if="selected.length || tool === 'seat'">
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
            @click="ed.remove"
          >
            <Trash2 />{{ tool === "seat" ? "移除座位" : "删除" }}
          </button>
          <button class="primary" v-if="tool === 'seat'" @click="choose()">
            完成
          </button>
        </section>
      </aside>
    </main>
    <ElDialog
      v-if="help || manage || gallery"
      :model-value="true"
      :title="gallery ? '座位图库' : manage ? '管理价位区' : '编辑器快捷键'"
      width="460px"
      align-center
      class="editor-dialog"
      @close="
        help = false;
        manage = false;
        gallery = false;
      "
    >
      <template v-if="gallery">
        <div v-for="p in library" :key="p.id" class="entry">
          <button @click="ed.open(p)">{{ p.name }}</button><span
            class="space"
          /><small>{{ p.areas.length }} 个区域</small
          ><button title="复制座位图" @click="ed.create(p)"><Copy /></button>
        </div>
        <ElButton type="primary" class="wide" @click="ed.create()">
          <Plus />新建空白座位图
        </ElButton>
        <TemplatePicker @choose="ed.open(createVenueTemplate($event), true)" />
      </template>
      <template v-if="manage">
        <p>拖动或用箭头调整价位区在编辑器与购票页的顺序。</p>
        <div
          v-for="(b, i) in plan.bands"
          :key="b.id"
          class="entry band-sort"
          draggable="true"
          @dragstart="sorting = { kind: 'bands', i }"
          @dragover.prevent
          @drop.prevent="dropAt('bands', i)"
          @dragend="sorting = null"
        >
          <button
            :title="'上移' + b.name"
            :disabled="i === 0"
            @click="ed.reorder('bands', i, i - 1)"
          >
            <ArrowUp />
          </button>
          <button
            :title="'下移' + b.name"
            :disabled="i === plan.bands.length - 1"
            @click="ed.reorder('bands', i, i + 1)"
          >
            <ArrowDown />
          </button>
          <EditorColor
            label="价位区颜色"
            :color="b.color"
            @change="setColor(b, $event)"
          /><input
            class="field"
            :value="b.name"
            aria-label="价位区名称"
            maxlength="16"
            @change="editBand(b, $event)"
          /><small>{{ stats.counts[b.id] || 0 }} 座</small
          ><button
            title="删除价位区"
            :disabled="!ed.canDropBand(b.id)"
            @click="ed.dropBand(b.id)"
          >
            <Trash2 />
          </button>
        </div>
        <p v-if="message">{{ message }}</p>
        <div class="actions">
          <ElButton @click="ed.addBand('价位区')"><Plus />添加价位区</ElButton>
          <ElButton type="primary" @click="manage = false">完成</ElButton>
        </div>
      </template>
      <template v-if="help"
        ><p>V 选择　S 选座　B 刷区　R 绘排　H 平移</p>
        <p>M 测距，Shift 锁定方向，F 聚焦所选物体或座位。</p>
        <p>空格拖动或鼠标中键平移，滚轮以指针为中心缩放。</p>
        <p>
          Alt 临时关闭移动吸附。Shift 追加选择，旋转时吸附
          15°。方向键微调，Shift 加速。
        </p>
        <p>Ctrl / ⌘ + Z 撤销，Shift + Ctrl / ⌘ + Z 重做。</p>
        <p>Ctrl / ⌘ + A 全选本区域物体，选座工具下全选本区域座位。</p>
        <p>Ctrl / ⌘ + D 复制，Delete 删除，Ctrl / ⌘ + S 保存。</p>
        <p>Esc 取消当前操作。</p></template
      >
    </ElDialog>
  </div>
  <TicketStudio
    v-if="tickets"
    :plan="plan"
    :workspace="tickets"
    :save-workspace="ed.saveWorkspace"
    @close="tickets = undefined"
  />
  <ElDialog
    v-model="h5Modal"
    class="editor-dialog"
    align-center
    title="导出到 H5 观众选座端"
    width="600px"
    append-to-body
  >
    <div style="display: flex; flex-direction: column; gap: 12px">
      <div
        v-if="h5Stats"
        style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; padding: 10px 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12px"
      >
        <div>
          <div style="color: #64748b">楼层 / 区域</div>
          <div style="font-size: 16px; font-weight: 700; color: #0f172a">{{ h5Stats.floors }}</div>
        </div>
        <div>
          <div style="color: #64748b">固定座席</div>
          <div style="font-size: 16px; font-weight: 700; color: #0f172a">{{ h5Stats.seatCount.toLocaleString() }}</div>
        </div>
        <div>
          <div style="color: #64748b">站立区容量</div>
          <div style="font-size: 16px; font-weight: 700; color: #0f172a">
            {{ h5Stats.standingCapacity.toLocaleString() }}
            <span v-if="h5Stats.standingZones" style="font-size: 11px; font-weight: 400; color: #64748b">({{ h5Stats.standingZones }}区)</span>
          </div>
        </div>
        <div>
          <div style="color: #64748b">推荐 H5 模式</div>
          <div style="font-size: 13px; font-weight: 700; color: #4f46e5; margin-top: 2px">
            {{ h5Stats.recommendedMode === "zone-first" ? "看台导览优先" : "直选座位" }}
          </div>
        </div>
      </div>
      <PreflightList :findings="findings" @locate="locateFinding" />
      <ElAlert
        v-for="(w, idx) in h5Warnings"
        :key="idx"
        type="warning"
        :closable="false"
        :title="w"
      />
      <div style="display: flex; align-items: center; gap: 8px">
        <span style="font-size: 13px; color: #4b5563; width: 88px; flex-shrink: 0">关联场次规则</span>
        <ElSelect
          aria-label="关联场次规则"
          data-testid="h5-show-select"
          v-model="h5ShowIndex"
          style="flex: 1"
          @change="rebuildH5Bundle"
        >
          <ElOption
            v-for="(s, idx) in h5Shows"
            :key="s.id"
            :value="idx"
            :label="`${s.name}（${s.tickets.map((t) => t.name).join(' / ')}）`"
          />
        </ElSelect>
      </div>
      <div style="display: flex; align-items: center; gap: 8px">
        <span style="font-size: 13px; color: #4b5563; width: 88px; flex-shrink: 0">H5 预览地址</span>
        <ElInput
          v-model="h5Origin"
          :placeholder="DEFAULT_H5_ORIGIN"
          style="flex: 1"
          @change="rebuildH5Bundle"
        />
        <ElSelect
          v-model="h5Target"
          style="width: 120px"
          @change="rebuildH5Bundle"
        >
          <ElOption value="seats" label="直达选座页" />
          <ElOption value="detail" label="演出详情页" />
        </ElSelect>
      </div>
      <template v-if="h5Url">
      <div>
        <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #6b7280; margin-bottom: 4px">
          <span>H5 直达试选链接（含压缩后的完整 Plan + Show 快照）：</span>
          <span v-if="h5SizeText" style="color: #475569; font-variant-numeric: tabular-nums">{{ h5SizeText }}</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px">
          <ElInput
            :model-value="h5Url"
            readonly
            data-testid="h5-export-url"
            style="flex: 1"
          />
          <ElButton size="small" @click="copyH5Text(h5Url, '试选链接')">
            复制链接
          </ElButton>
          <a
            :href="h5Url"
            target="_blank"
            rel="noopener"
            class="el-button el-button--primary el-button--small"
            style="text-decoration: none"
          >在 H5 打开</a>
        </div>
      </div>
      <div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px">
          <span style="font-size: 12px; color: #6b7280">完整快照 JSON（可粘贴到 H5 导入弹窗或下载存档）：</span>
          <div style="display: flex; gap: 6px">
            <ElButton size="small" @click="downloadH5Json">
              下载 JSON
            </ElButton>
            <ElButton size="small" @click="copyH5Text(h5Json, 'JSON 快照')">
              复制 JSON
            </ElButton>
          </div>
        </div>
        <ElInput
          type="textarea"
          :model-value="h5Json"
          readonly
          :rows="6"
          data-testid="h5-export-json"
          style="font-family: monospace; font-size: 11px"
        />
      </div>
      </template>
      <div v-if="h5Copied" style="font-size: 12px; color: #10b981">
        {{ h5Copied }}
      </div>
    </div>
  </ElDialog>
</template>
<style scoped>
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
