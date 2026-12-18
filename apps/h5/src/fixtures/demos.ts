import { sample, toVenueDocument, type Plan } from "@ep/venue-sdk";
import { block } from "@ep/venue-sdk/layout";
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

export interface ShowSummary {
  id: string;
  planId: string;
  name: string;
  title: string;
  venueName: string;
  startsAt?: string;
  timeZone?: string;
  statusLabel: string;
  soldOut?: boolean;
  revision: number;
}

function buildTheaterPlan(): Plan {
  const plan = sample();
  plan.id = "plan-theater";
  plan.name = "上海兰心大戏院（虚构演示）";
  return plan;
}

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

  const infieldA = block("rows", "内场 A 区", -115, -15, "vip", {
    rows: 16,
    cols: 14,
    gap: 18,
    step: 20,
    letters: true,
  });
  infieldA.id = "infield-a";
  infieldA.seatNamespace = "infield-a";

  const infieldB = block("rows", "内场 B 区", 115, -15, "vip", {
    rows: 16,
    cols: 14,
    gap: 18,
    step: 20,
    letters: true,
  });
  infieldB.id = "infield-b";
  infieldB.seatNamespace = "infield-b";

  const stand101 = block("rows", "101 左侧看台", -280, -30, "b1", {
    rows: 14,
    cols: 12,
    rotation: -22,
    curve: 2,
    letters: true,
  });
  stand101.id = "stand-101";
  stand101.seatNamespace = "stand-101";

  const stand105 = block("rows", "105 正面看台", 0, 175, "b1", {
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

  const stand102 = block("rows", "102 右侧看台", 280, -30, "b1", {
    rows: 14,
    cols: 12,
    rotation: 22,
    curve: 2,
    letters: true,
  });
  stand102.id = "stand-102";
  stand102.seatNamespace = "stand-102";

  const stand201 = block("rows", "201 高层看台（售罄）", -240, 210, "b2", {
    rows: 12,
    cols: 12,
    rotation: -14,
    letters: true,
  });
  stand201.id = "stand-201";
  stand201.seatNamespace = "stand-201";

  const stand205 = block("rows", "205 二层正面看台", 0, 285, "b2", {
    rows: 12,
    cols: 24,
    curve: 2,
    letters: true,
  });
  stand205.id = "stand-205";
  stand205.seatNamespace = "stand-205";

  const stand202 = block("rows", "202 二层右侧看台", 240, 210, "b2", {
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

export function buildCustomCatalogFromPlan(
  plan: Plan,
  showId = "pc-custom",
  revision = 1,
  pcShow?: PcShowInput,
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

  const show: ShowConfig = {
    id: showId,
    planId: plan.id,
    name: pcShow?.name || "PC 设计同步场 · 19:30",
    title: `${plan.name || "PC 定制场馆"}`,
    venueName: `${plan.name || "PC 设计器场馆"}（同步预览）`,
    address: "PC 座位设计器实时同步 · 支持站区与弧形选座",
    mode: "direct",
    startsAt: pcShow?.startsAt || "2026-12-28T19:30:00+08:00",
    timeZone: "Asia/Shanghai",
    limit: pcShow ? (pcShow.limit ?? null) : 6,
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
          quota: t.quota ?? null,
        }))
      : [
          { id: "adult", name: "全价票", description: "标准观众入场券", priceCents: 58000, perOrder: null, quota: null },
          { id: "student", name: "学生优待票", description: "凭本人有效学生证入场（限2张）", priceCents: 38000, perOrder: 2, quota: null },
          { id: "welfare", name: "公益免费票", description: "艺术普及公益席位（限1张）", priceCents: 0, perOrder: 1, quota: null },
        ],
    linksCents,
  };

  return {
    revision,
    plan,
    show,
    initialStockVersion: 1,
    initialInventory: generateInventoryForPlan(plan, 9),
  };
}

export function createDemoCatalogs(): Map<string, DemoCatalog> {
  const theaterPlan = buildTheaterPlan();
  const stadiumPlan = buildStadiumPlan();

  const theaterShowA: ShowConfig = {
    id: "demo-a",
    planId: theaterPlan.id,
    name: "周五 · 19:30",
    title: "《夜色回响》室内乐跨界音乐会",
    venueName: "上海兰心大戏院（虚构演示）",
    address: "黄浦区茂名南路 57 号 · 约 500 席",
    mode: "direct",
    startsAt: "2026-12-25T19:30:00+08:00",
    timeZone: "Asia/Shanghai",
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
    name: "周六场 · 19:00",
    title: "「星环轨迹」2026 巡回演唱会",
    venueName: "东方体育中心体育场（虚构演示）",
    address: "浦东新区泳耀路 300 号 · 大型看台分区",
    mode: "zone-first",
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
  map.set(
    "pc-custom",
    buildCustomCatalogFromPlan(pcDesignedRaw as unknown as Plan, "pc-custom", 2),
  );
  return map;
}
