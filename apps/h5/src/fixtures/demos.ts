import { sample } from "@ep/scenarios/fixtures";
import { createVenueTemplate } from "@ep/scenarios/templates";
import { pairAdjacentSeats } from "@ep/scenarios/performance";
import { toVenueDocument, type Plan } from "@itagan/venue-engine";
import { block, seats } from "@itagan/venue-engine/layout";
import type { PcShowInput } from "../data/bundle";
import type { PlaceInventory } from "../domain/cart";
import type { ShowConfig } from "../domain/pricing";
import pcDesignedRaw from "./pc-designed.json";

export interface DemoCatalog {
  revision: number;
  plan: Plan;
  show: ShowConfig;
  initialStockVersion: number;
  initialInventory: PlaceInventory[];
}

export interface SeriesSummary {
  id: string;
  title: string;
  subtitle?: string;
  coverUrl?: string;
  cities?: string[];
}

export interface ShowSummary {
  id: string;
  planId: string;
  seriesId?: string;
  city?: string;
  venueId?: string;
  name: string;
  title: string;
  venueName: string;
  startsAt?: string;
  timeZone?: string;
  sceneMode?: import("@ep/scenarios/performance").SceneMode;
  formatTag?: string;
  durationMinutes?: number | null;
  requireRealName?: boolean;
  statusLabel: string;
  soldOut?: boolean;
  revision: number;
}

/**
 * 构造演示用「星河剧院 · 演出厅」小剧院座位图方案。
 *
 * @returns 场馆 `Plan` 对象
 */
function buildTheaterPlan(): Plan {
  const plan = sample();
  plan.id = "plan-theater";
  plan.name = "星河剧院 · 演出厅（虚构演示）";
  return plan;
}

/**
 * 构造演示用体育场看台与内场站区组合方案。
 *
 * @returns 场馆 `Plan` 对象
 */
function buildStadiumPlan(): Plan {
  const bands = [
    { id: "vip", name: "内场 VIP", color: "#4f46e5" },
    { id: "b1", name: "一层看台", color: "#10b981" },
    { id: "stand", name: "内场站区", color: "#f59e0b" },
    { id: "b2", name: "二层看台", color: "#0ea5e9" },
  ];

  const stage = block("stage", "主舞台 STAGE", 0, -240, "vip", {
    w: 320,
    h: 72,
    color: "#1f2937",
  });

  const standingPit = block("standing", "内场摇滚站区", 0, -140, "stand", {
    w: 240,
    h: 74,
    capacity: 1000,
    color: "#f59e0b",
  });
  standingPit.id = "pit-stand";

  const infieldA = block("rows", "内场 A 区", -165, 65, "vip", {
    rows: 16,
    cols: 14,
    gap: 18,
    step: 20,
    letters: true,
  });
  infieldA.id = "infield-a";
  infieldA.seatNamespace = "infield-a";

  const infieldB = block("rows", "内场 B 区", 165, 65, "vip", {
    rows: 16,
    cols: 14,
    gap: 18,
    step: 20,
    letters: true,
  });
  infieldB.id = "infield-b";
  infieldB.seatNamespace = "infield-b";

  const stand101 = block("rows", "101 左侧看台", -390, -30, "b1", {
    rows: 14,
    cols: 12,
    rotation: -22,
    curve: 2,
    letters: true,
  });
  stand101.id = "stand-101";
  stand101.seatNamespace = "stand-101";

  const stand105 = block("rows", "105 正面看台", 0, 210, "b1", {
    rows: 12,
    cols: 22,
    curve: 3,
    letters: true,
    overrides: {
      "11-0": { accessible: true },
      "11-1": { companion: true },
      "11-2": { accessible: true },
      "11-3": { companion: true },
    },
  });
  stand105.id = "stand-105";
  stand105.seatNamespace = "stand-105";

  const stand102 = block("rows", "102 右侧看台", 390, -30, "b1", {
    rows: 14,
    cols: 12,
    rotation: 22,
    curve: 2,
    letters: true,
  });
  stand102.id = "stand-102";
  stand102.seatNamespace = "stand-102";

  const stand201 = block("rows", "201 高层看台（售罄）", -430, 175, "b2", {
    rows: 12,
    cols: 12,
    rotation: -14,
    letters: true,
  });
  stand201.id = "stand-201";
  stand201.seatNamespace = "stand-201";

  const stand205 = block("rows", "205 二层正面看台", 0, 340, "b2", {
    rows: 12,
    cols: 24,
    curve: 2,
    letters: true,
  });
  stand205.id = "stand-205";
  stand205.seatNamespace = "stand-205";

  const stand202 = block("rows", "202 二层右侧看台", 430, 175, "b2", {
    rows: 12,
    cols: 12,
    rotation: 14,
    letters: true,
  });
  stand202.id = "stand-202";
  stand202.seatNamespace = "stand-202";

  return {
    id: "plan-stadium",
    name: "东方体育中心体育场（虚构演示）",
    version: 1,
    metersPerUnit: 0.03,
    bands,
    areas: [
      {
        id: "infield",
        name: "内场",
        elevation: 0,
        blocks: [stage, standingPit, infieldA, infieldB],
      },
      {
        id: "bowl1",
        name: "一层看台",
        elevation: 3,
        blocks: [
          block("stage", "主舞台方向", 0, -240, "b1", { w: 280, h: 48, color: "#1f2937" }),
          stand101,
          stand105,
          stand102,
        ],
      },
      {
        id: "bowl2",
        name: "二层看台",
        elevation: 8,
        blocks: [
          block("stage", "主舞台方向", 0, -240, "b2", { w: 280, h: 48, color: "#1f2937" }),
          stand201,
          stand205,
          stand202,
        ],
      },
    ],
  };
}

/**
 * 基于确定性伪随机种子为场馆方案生成初始席位与站区库存快照。
 *
 * @param plan 场馆座位图方案
 * @param seed 伪随机种子
 * @param soldEntities 强制标记为已售罄的实体 ID 集合
 * @returns 初始库存数组
 */
function generateInventoryForPlan(
  plan: Plan,
  seed: number,
  soldEntities: Set<string> = new Set(),
): PlaceInventory[] {
  const doc = toVenueDocument(plan);
  const inv: PlaceInventory[] = [];

  for (const entity of doc.entities) {
    if (entity.kind === "standing") {
      inv.push({
        placeId: entity.id,
        status: "AVAILABLE",
        remaining: Math.max(12, Math.floor((entity.capacity ?? 100) * 0.17)),
      });
    }
  }

  doc.seats.forEach((seat, idx) => {
    if (soldEntities.has(seat.entityId)) {
      inv.push({ placeId: seat.id, status: "SOLD" });
      return;
    }
    if (seat.disabled) {
      inv.push({ placeId: seat.id, status: "UNAVAILABLE" });
      return;
    }
    if (seat.accessible || seat.companion) {
      inv.push({ placeId: seat.id, status: "AVAILABLE" });
      return;
    }
    const h = (idx * 17 + seed) % 23;
    const status =
      h === 3 || h === 9 || h === 17
        ? "SOLD"
        : h === 14
          ? "RESERVED"
          : "AVAILABLE";
    inv.push({ placeId: seat.id, status });
  });

  return inv;
}

/**
 * 将 PC 导出的座位图方案及可选场次/预留数据封装为 H5 可消费的 `DemoCatalog`。
 *
 * @param plan PC 座位图方案
 * @param showId 目标场次 ID（默认 `"pc-custom"`）
 * @param revision 场次版本号
 * @param pcShow 可选 PC 场次配置
 * @param pcHolds 可选售控区预留映射
 * @returns 标准化场次目录记录
 */
export function buildCustomCatalogFromPlan(
  plan: Plan,
  showId = "pc-custom",
  revision = 1,
  pcShow?: PcShowInput,
  pcHolds?: Record<string, { reason?: string }>,
): DemoCatalog {
  const toCents = (yuan: number) => Math.round(yuan * 100);
  const linksCents: Record<string, Record<string, number | null>> = {};

  if (pcShow) {
    for (const [bandId, map] of Object.entries(pcShow.links || {})) {
      const next: Record<string, number | null> = {};
      for (const [ticketId, val] of Object.entries(map || {})) {
        next[ticketId] = val === null ? null : toCents(val);
      }
      linksCents[bandId] = next;
    }
  } else {
    for (const b of plan.bands) {
      if (b.name.includes("贵宾") || b.id === "0" || b.id === "vip") {
        linksCents[b.id] = { adult: 88000 };
      } else if (b.name.includes("经济") || b.id === "2") {
        linksCents[b.id] = { adult: 38000, student: 26000, welfare: 0 };
      } else {
        linksCents[b.id] = { adult: null, student: null };
      }
    }
  }

  const doc = toVenueDocument(plan);
  const autoMode = doc.seats.length >= 1000 ? "zone-first" : "direct";

  const show: ShowConfig = {
    id: showId,
    planId: plan.id,
    name: pcShow?.name || "PC 设计同步场 · 19:30",
    title: `${plan.name || "PC 定制场馆"}`,
    city: pcShow?.city,
    venueName:
      pcShow?.venueName ||
      (pcShow?.name ? `${plan.name || "PC 设计器场馆"}` : "PC 设计器同步预览"),
    address: `PC 座位设计器实时同步 · ${doc.seats.length.toLocaleString()} 席`,
    mode: autoMode,
    startsAt: pcShow?.startsAt || "2027-02-01T19:30:00+08:00",
    timeZone: "Asia/Shanghai",
    allowMove: pcShow?.allowMove ?? true,
    sceneMode: pcShow?.sceneMode,
    formatTag: pcShow?.formatTag,
    durationMinutes: pcShow?.durationMinutes ?? null,
    requireRealName: pcShow?.requireRealName,
    limit: pcShow ? (pcShow.limit ?? null) : 6,
    saleGroups: pcShow?.saleGroups,
    preventSingles: pcShow ? !!pcShow.preventSingles : true,
    extra: pcShow?.extra
      ? { name: pcShow.extra.name, priceCents: toCents(pcShow.extra.price) }
      : { name: "演出定制纪念票根", priceCents: 2000 },
    tickets: pcShow?.tickets?.length
      ? pcShow.tickets.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          priceCents: toCents(t.price),
          perOrder: t.perOrder ?? null,
          minPerOrder: t.minPerOrder ?? null,
          quota: t.quota ?? null,
          saleStartAt: t.saleStartAt,
          saleEndAt: t.saleEndAt,
        }))
      : [
          { id: "adult", name: "全价票", description: "标准观众入场券", priceCents: 58000, perOrder: null, quota: null },
          { id: "student", name: "学生优待票", description: "凭本人有效学生证入场（限2张）", priceCents: 38000, perOrder: 2, quota: null },
          { id: "welfare", name: "公益免费票", description: "艺术普及公益席位（限1张）", priceCents: 0, perOrder: 1, quota: null },
        ],
    linksCents,
  };

  const initialInventory = generateInventoryForPlan(plan, 9);
  if (pcHolds && Object.keys(pcHolds).length > 0) {
    for (const item of initialInventory) {
      if (Object.prototype.hasOwnProperty.call(pcHolds, item.placeId)) {
        item.status = "RESERVED";
      }
    }
  }
  return {
    revision,
    plan,
    show,
    initialStockVersion: 1,
    initialInventory,
  };
}

/**
 * 构造演示用 Livehouse 站立摇滚池与二楼卡座方案。
 *
 * @returns 场馆 `Plan` 对象
 */
function buildLivehousePlan(): Plan {
  const bands = [
    { id: "pit", name: "前区站立摇滚池", color: "#f97316" },
    { id: "ga", name: "后区畅饮站区", color: "#14b8a6" },
    { id: "vip", name: "二楼卡座观演区", color: "#6366f1" },
  ];
  const stage = block("stage", "LIVE 舞台", 0, -210, "vip", {
    w: 360,
    h: 64,
    color: "#111827",
  });
  const pit = block("standing", "A 区前排摇滚池", 0, -90, "pit", {
    w: 320,
    h: 110,
    capacity: 500,
    color: "#f97316",
  });
  pit.id = "live-pit-a";
  const ga = block("standing", "B 区后排站区", 0, 50, "ga", {
    w: 360,
    h: 120,
    capacity: 700,
    color: "#14b8a6",
  });
  ga.id = "live-ga-b";
  const balcLeft = block("rows", "二楼左侧座舱", -380, 210, "vip", {
    rows: 4,
    cols: 10,
    letters: true,
    step: 22,
  });
  balcLeft.id = "live-balc-l";
  balcLeft.seatNamespace = "live-balc-l";
  const balcRight = block("rows", "二楼右侧座舱", 380, 210, "vip", {
    rows: 4,
    cols: 10,
    letters: true,
    step: 22,
  });
  balcRight.id = "live-balc-r";
  balcRight.seatNamespace = "live-balc-r";
  const balcCenter = block("rows", "二楼中区VIP", 0, 210, "vip", {
    rows: 4,
    cols: 20,
    letters: true,
    step: 22,
  });
  balcCenter.id = "live-balc-c";
  balcCenter.seatNamespace = "live-balc-c";

  return {
    version: 1,
    id: "plan-livehouse",
    name: "糖果 Livehouse（虚构演示）",
    metersPerUnit: 0.03,
    bands,
    areas: [
      {
        id: "live-f1",
        name: "一层站区 + 二楼座舱",
        elevation: 0,
        blocks: [stage, pit, ga, balcLeft, balcCenter, balcRight],
      },
    ],
  };
}

/**
 * 构造演示用万人体育馆多看台环形座位方案。
 *
 * @returns 场馆 `Plan` 对象
 */
function buildArenaPlan(): Plan {
  const bands = [
    { id: "svip", name: "内场前排 SVIP", color: "#db2777" },
    { id: "vip", name: "内场 VIP", color: "#4f46e5" },
    { id: "stand", name: "摇滚内场站区", color: "#f59e0b" },
    { id: "l1", name: "一层环形看台", color: "#10b981" },
    { id: "l2", name: "二层高区看台", color: "#0ea5e9" },
  ];
  const stage = block("stage", "四面主舞台", 0, -280, "svip", {
    w: 380,
    h: 72,
    color: "#0f172a",
  });
  const pit = block("standing", "延伸台摇滚站区", 0, -175, "stand", {
    w: 280,
    h: 78,
    capacity: 1500,
    color: "#f59e0b",
  });
  pit.id = "arena-pit";

  const makeBlock = (
    id: string,
    name: string,
    x: number,
    y: number,
    band: string,
    rows: number,
    cols: number,
    rotation = 0,
  ) => {
    const b = block("rows", name, x, y, band, {
      rows,
      cols,
      rotation,
      step: 21,
      curve: rotation === 0 ? 1 : 2,
      letters: true,
    });
    b.id = id;
    b.seatNamespace = id;
    return b;
  };

  const floor1Blocks = [
    stage,
    pit,
    makeBlock("ar-svip-a", "内场 SVIP A", -190, -20, "svip", 10, 14),
    makeBlock("ar-svip-b", "内场 SVIP B", 190, -20, "svip", 10, 14),
    makeBlock("ar-vip-a", "内场 VIP A", -190, 260, "vip", 12, 14),
    makeBlock("ar-vip-b", "内场 VIP B", 190, 260, "vip", 12, 14),
    makeBlock("ar-101", "101 东看台", -640, 20, "l1", 16, 16, -16),
    makeBlock("ar-102", "102 西看台", 640, 20, "l1", 16, 16, 16),
    makeBlock("ar-103", "103 南看台", 0, 620, "l1", 14, 28, 0),
    makeBlock("ar-104", "104 东南看台", -560, 490, "l1", 14, 16, -28),
    makeBlock("ar-105", "105 西南看台", 560, 490, "l1", 14, 16, 28),
  ];

  const floor2Blocks = [
    makeBlock("ar-201", "201 东上层", -580, 0, "l2", 14, 18, -14),
    makeBlock("ar-202", "202 西上层", 580, 0, "l2", 14, 18, 14),
    makeBlock("ar-203", "203 正中上层", 0, 380, "l2", 14, 30, 0),
    makeBlock("ar-204", "204 东南上层", -520, 360, "l2", 12, 14, -26),
    makeBlock("ar-205", "205 西南上层", 520, 360, "l2", 12, 14, 26),
  ];

  return {
    version: 1,
    id: "plan-arena",
    name: "梅赛德斯级体育馆（虚构演示）",
    metersPerUnit: 0.03,
    bands,
    areas: [
      { id: "ar-f1", name: "内场与一层看台", elevation: 0, blocks: floor1Blocks },
      { id: "ar-f2", name: "二层高区看台", elevation: 8, blocks: floor2Blocks },
    ],
  };
}

/**
 * 创建内置的全部演示场次目录映射（小剧院、体育场、Livehouse、万人馆等）。
 *
 * @returns `showId -> DemoCatalog` 映射表
 */
export function createDemoCatalogs(): Map<string, DemoCatalog> {
  const theaterPlan = buildTheaterPlan();
  const stadiumPlan = buildStadiumPlan();
  const livehousePlan = buildLivehousePlan();
  const arenaPlan = buildArenaPlan();

  const theaterShowA: ShowConfig = {
    id: "demo-a",
    planId: theaterPlan.id,
    name: "周五 · 19:30",
    title: "《夜色回响》室内乐跨界音乐会",
    venueName: "星河剧院 · 演出厅（虚构演示）",
    address: "黄浦区茂名南路 57 号 · 约 500 席",
    mode: "direct",
    sceneMode: "theater",
    startsAt: "2027-01-25T19:30:00+08:00",
    timeZone: "Asia/Shanghai",
    allowMove: true,
    limit: 6,
    preventSingles: true,
    extra: { name: "演出精装节目册", priceCents: 3000 },
    tickets: [
      { id: "adult", name: "全价票", description: "标准观众入场券", priceCents: 58000, perOrder: null, quota: null },
      { id: "student", name: "学生优待票", description: "凭本人有效学生证入场（限2张）", priceCents: 38000, perOrder: 2, quota: null },
      { id: "welfare", name: "公益免费票", description: "艺术普及公益席位（限1张）", priceCents: 0, perOrder: 1, quota: null },
    ],
    linksCents: {
      "0": { adult: 88000 },
      "1": { adult: null, student: null },
      "2": { adult: 38000, student: 26000, welfare: 0 },
    },
  };

  const theaterShowA2: ShowConfig = {
    ...theaterShowA,
    id: "demo-a-2",
    name: "周六 · 19:30",
    startsAt: "2026-12-26T19:30:00+08:00",
  };

  const stadiumShowB: ShowConfig = {
    id: "demo-b",
    planId: stadiumPlan.id,
    seriesId: "tour-star-ring-2026",
    city: "上海",
    venueId: "venue-sh-oriental",
    name: "周六场 · 19:00",
    title: "「星环轨迹」2026 巡回演唱会",
    venueName: "东方体育中心体育场（虚构演示）",
    address: "浦东新区泳耀路 300 号 · 大型看台分区",
    mode: "zone-first",
    sceneMode: "concert",
    startsAt: "2027-01-09T19:00:00+08:00",
    timeZone: "Asia/Shanghai",
    limit: 6,
    preventSingles: true,
    extra: { name: "官方应援荧光棒（现场自提）", priceCents: 12000 },
    tickets: [
      { id: "adult", name: "正价票", description: "实名制电子票", priceCents: 118000, perOrder: null, quota: null },
      { id: "student", name: "学生特惠", description: "指定二层看台享优惠（限2张）", priceCents: 38000, perOrder: 2, quota: null },
    ],
    linksCents: {
      vip: { adult: 168000 },
      b1: { adult: 118000 },
      stand: { adult: 68000 },
      b2: { adult: 48000, student: 38000 },
    },
  };

  const stadiumShowB2: ShowConfig = {
    ...stadiumShowB,
    id: "demo-b-2",
    name: "周日加场 · 19:00",
    startsAt: "2027-01-10T19:00:00+08:00",
  };

  const beijingTourShow: ShowConfig = {
    id: "demo-b-bj",
    planId: arenaPlan.id,
    seriesId: "tour-star-ring-2026",
    city: "北京",
    venueId: "venue-bj-arena",
    name: "周六场 · 19:30",
    title: "「星环轨迹」2026 巡回演唱会",
    venueName: "国家体育馆（虚构演示）",
    address: "朝阳区天辰东路 9 号 · 多层体育馆分区",
    mode: "zone-first",
    startsAt: "2027-01-23T19:30:00+08:00",
    timeZone: "Asia/Shanghai",
    limit: 4,
    preventSingles: true,
    extra: { name: "北京站限定纪念票夹", priceCents: 9800 },
    tickets: [
      { id: "adult", name: "实名正价票", description: "一证一票实名入场", priceCents: 128000, perOrder: null, quota: null },
      { id: "student", name: "二层学生特惠", description: "仅限二层看台（限2张）", priceCents: 38000, perOrder: 2, quota: null },
    ],
    linksCents: {
      svip: { adult: 218000 },
      vip: { adult: 168000 },
      stand: { adult: 88000 },
      l1: { adult: 108000 },
      l2: { adult: 58000, student: 38000 },
    },
  };

  const map = new Map<string, DemoCatalog>();
  map.set("demo-a", {
    revision: 7,
    plan: theaterPlan,
    show: theaterShowA,
    initialStockVersion: 10,
    initialInventory: generateInventoryForPlan(theaterPlan, 5),
  });
  map.set("demo-a-2", {
    revision: 7,
    plan: theaterPlan,
    show: theaterShowA2,
    initialStockVersion: 21,
    initialInventory: generateInventoryForPlan(theaterPlan, 11),
  });
  map.set("demo-b", {
    revision: 12,
    plan: stadiumPlan,
    show: stadiumShowB,
    initialStockVersion: 30,
    initialInventory: generateInventoryForPlan(stadiumPlan, 7, new Set(["stand-201"])),
  });
  map.set("demo-b-2", {
    revision: 12,
    plan: stadiumPlan,
    show: stadiumShowB2,
    initialStockVersion: 35,
    initialInventory: generateInventoryForPlan(stadiumPlan, 13, new Set(["stand-201"])),
  });
  map.set("demo-b-bj", {
    revision: 5,
    plan: arenaPlan,
    show: beijingTourShow,
    initialStockVersion: 42,
    initialInventory: generateInventoryForPlan(arenaPlan, 29, new Set(["ar-205"])),
  });
  const liveShow: ShowConfig = {
    id: "demo-live",
    planId: livehousePlan.id,
    name: "周五夜 · 20:30",
    title: "「霓虹脉冲」独立乐队专场 Live",
    venueName: "糖果 Livehouse（虚构演示）",
    address: "静安区愚园路 88 号 · 1,200 站立 + 160 卡座",
    mode: "direct",
    startsAt: "2027-01-15T20:30:00+08:00",
    timeZone: "Asia/Shanghai",
    limit: 6,
    preventSingles: false,
    extra: { name: "限定演出帆布袋", priceCents: 4800 },
    tickets: [
      { id: "early", name: "早鸟预售", description: "限量早鸟入场", priceCents: 18000, perOrder: 2, quota: 200 },
      { id: "adult", name: "正价票", description: "标准入场券", priceCents: 26000, perOrder: null, quota: null },
    ],
    linksCents: {
      pit: { early: 18000, adult: 26000 },
      ga: { adult: 19900 },
      vip: { adult: 42000 },
    },
  };

  const arenaShow: ShowConfig = {
    id: "demo-arena",
    planId: arenaPlan.id,
    name: "跨年场 · 19:30",
    title: "「光年之外」万人体育馆演唱会",
    venueName: "梅赛德斯级体育馆（虚构演示）",
    address: "浦东新区世博大道 1200 号 · 约 3,100 席 + 1,500 站区",
    mode: "zone-first",
    startsAt: "2026-12-31T19:30:00+08:00",
    timeZone: "Asia/Shanghai",
    allowMove: true,
    sceneMode: "concert",
    formatTag: "四面台巡演",
    durationMinutes: 150,
    requireRealName: true,
    limit: 4,
    preventSingles: true,
    extra: { name: "跨年场定制应援礼包", priceCents: 16800 },
    tickets: [
      { id: "adult", name: "实名正价票", description: "一证一票实名入场", priceCents: 128000, perOrder: null, quota: null },
      { id: "student", name: "二层学生特惠", description: "仅限二层看台", priceCents: 38000, perOrder: 2, quota: null },
    ],
    linksCents: {
      svip: { adult: 218000 },
      vip: { adult: 168000 },
      stand: { adult: 88000 },
      l1: { adult: 108000 },
      l2: { adult: 58000, student: 38000 },
    },
  };

  map.set("demo-live", {
    revision: 3,
    plan: livehousePlan,
    show: liveShow,
    initialStockVersion: 1,
    initialInventory: generateInventoryForPlan(livehousePlan, 17),
  });
  map.set("demo-arena", {
    revision: 5,
    plan: arenaPlan,
    show: arenaShow,
    initialStockVersion: 40,
    initialInventory: generateInventoryForPlan(arenaPlan, 23, new Set(["ar-205"])),
  });

  const cinemaPlan = createVenueTemplate("巨幕影厅");
  cinemaPlan.id = "plan-cinema";
  cinemaPlan.name = "万象影城 · 1号 IMAX 激光巨幕厅";
  const coupleBlock = cinemaPlan.areas[0].blocks.find((b) => b.name === "情侣座区");
  const couplePairs = coupleBlock
    ? pairAdjacentSeats(
        seats(coupleBlock).map((s) => ({
          id: s.id,
          block: coupleBlock.id,
          row: s.rowIndex,
          col: s.columnIndex,
          aisle: s.aisleBefore,
          rowLabel: String(s.row || "10"),
          seatLabel: String(s.num),
        })),
        { prefix: "情侣双人座" },
      ).groups
    : [];
  const [cVip, cStd, cEco] = cinemaPlan.bands.map((b) => b.id);
  const cinemaShow: ShowConfig = {
    id: "demo-cinema",
    planId: cinemaPlan.id,
    name: "周六 14:30 · IMAX 3D",
    title: "《星际漫游：地平线》IMAX 激光巨幕场",
    venueName: "万象影城 · 1号 IMAX 厅（虚构演示）",
    address: "徐汇区虹桥路 1 号 · 156 席（含后排情侣座 & 黄金观影区）",
    mode: "direct",
    startsAt: "2027-02-06T14:30:00+08:00",
    timeZone: "Asia/Shanghai",
    allowMove: true,
    sceneMode: "cinema",
    formatTag: "IMAX 3D",
    durationMinutes: 138,
    requireRealName: false,
    limit: 6,
    preventSingles: true,
    saleGroups: couplePairs,
    extra: { name: "IMAX 3D 眼镜 + 双人爆米花套餐", priceCents: 3900 },
    tickets: [
      { id: "std", name: "标准观影票", description: "含免费退改签", priceCents: 6900, perOrder: null, quota: null },
      { id: "student", name: "学生特惠票", description: "凭学生证核验（限2张）", priceCents: 4900, perOrder: 2, quota: null },
    ],
    linksCents: {
      [cVip]: { std: 8900 },
      [cStd]: { std: 6900, student: 4900 },
      [cEco]: { std: 5500, student: 3900 },
    },
  };
  map.set("demo-cinema", {
    revision: 1,
    plan: cinemaPlan,
    show: cinemaShow,
    initialStockVersion: 1,
    initialInventory: generateInventoryForPlan(cinemaPlan, 19),
  });

  map.set(
    "pc-custom",
    buildCustomCatalogFromPlan(pcDesignedRaw as unknown as Plan, "pc-custom", 2),
  );
  return map;
}
