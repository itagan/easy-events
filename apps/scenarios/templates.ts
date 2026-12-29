import { block, uid } from "@itagan/venue-engine/layout";
import { type Plan, type Block } from "@itagan/venue-engine";

export const venueTemplates = [
  "镜框剧场",
  "巨幕影厅",
  "演唱会体育馆",
  "宴会厅",
  "音乐俱乐部",
  "会议厅",
  "三面舞台",
  "扇形看台",
] as const;
export type VenueTemplate = (typeof venueTemplates)[number];

/**
 * 根据模板名称创建带唯一 ID 的场馆座位图方案。
 *
 * @param name 预设场馆模板名称
 * @returns 可直接加载编辑的场馆方案对象
 */
export function createVenueTemplate(name: VenueTemplate): Plan {
  const bands = ["贵宾席", "标准席", "经济席"].map((label, i) => ({
    id: uid(),
    name: label,
    color: ["#de853a", "#21877e", "#7480c2"][i],
  }));
  const [vip, regular, upper] = bands.map((b) => b.id);
  const areas: Plan["areas"] = [];
  function floor(floorName: string, elevation: number, blocks: Block[]) {
    areas.push({ id: uid(), name: floorName, elevation, blocks });
  }
  const stage = (y: number, w = 270, h = 54) =>
    block("stage", "主舞台", 0, y, regular, { w, h });
  const rows = (
    section: string,
    x: number,
    y: number,
    n: number,
    cols: number,
    options: Partial<Block> = {},
  ) =>
    block("rows", section, x, y, regular, {
      section,
      rows: n,
      cols,
      letters: true,
      ...options,
    });
  if (name === "巨幕影厅") {
    const mainOverrides: Block["overrides"] = {
      "0-0": { accessible: true },
      "0-1": { companion: true },
    };
    for (let r = 4; r <= 7; r++) {
      for (let c = 3; c <= 12; c++) {
        mainOverrides[`${r}-${c}`] = { band: vip };
      }
    }
    floor("1号巨幕厅", 0, [
      block("stage", "IMAX 巨幕", 0, -176, regular, {
        w: 380,
        h: 22,
        height: 6.5,
        objectType: "银幕",
        color: "#0f2f33",
      }),
      block("stage", "安全出口", -212, -132, regular, {
        w: 38,
        h: 20,
        height: 2.4,
        objectType: "安全出口",
        color: "#08776d",
      }),
      block("stage", "安全出口", 212, -132, regular, {
        w: 38,
        h: 20,
        height: 2.4,
        objectType: "安全出口",
        color: "#08776d",
      }),
      rows("观影席", 0, 6, 9, 16, {
        layout: "arc",
        curve: 16,
        aisles: "3,13",
        rise: 0.28,
        letters: false,
        rowMode: "number",
        rowBands: { 0: upper, 1: upper },
        overrides: mainOverrides,
      }),
      rows("情侣座区", 0, 152, 1, 12, {
        section: "观影席",
        band: vip,
        gap: 24,
        start: 10,
        letters: false,
        rowMode: "number",
        aisles: "2,4,6,8,10",
        z: 2.52,
        rise: 0.28,
      }),
    ]);
  } else if (name === "演唱会体育馆") {
    floor("内场", 0, [
      block("stage", "主舞台", 0, -172, regular, {
        w: 268,
        h: 48,
        height: 1.5,
        objectType: "舞台",
      }),
      block("stage", "T型延伸台", 0, -92, regular, {
        w: 52,
        h: 112,
        height: 1.2,
        objectType: "延伸台",
        color: "#154b50",
      }),
      rows("内场左区", -118, -76, 6, 7, {
        band: vip,
        rise: 0.04,
      }),
      rows("内场右区", 118, -76, 6, 7, {
        band: vip,
        rise: 0.04,
      }),
      block("stage", "FOH 调音控台", 0, 4, regular, {
        w: 76,
        h: 30,
        height: 1.9,
        objectType: "控台",
        color: "#2c4251",
      }),
      rows("内场后区", 0, 86, 5, 14, {
        aisles: "7",
        rise: 0.05,
        rowBands: { 0: vip, 1: vip },
      }),
      block("stage", "安全出口", -214, 154, regular, {
        w: 40,
        h: 20,
        height: 2.4,
        objectType: "安全出口",
        color: "#08776d",
      }),
      block("stage", "安全出口", 214, 154, regular, {
        w: 40,
        h: 20,
        height: 2.4,
        objectType: "安全出口",
        color: "#08776d",
      }),
    ]);
    floor("看台层", 4.2, [
      block("stage", "主舞台朝向", 0, -162, regular, {
        w: 180,
        h: 28,
        height: 1.5,
        objectType: "舞台",
        color: "#64748b",
      }),
      rows("北看台", 0, 168, 5, 18, {
        layout: "arc",
        curve: 26,
        aisles: "6,12",
        band: regular,
        rise: 0.38,
        rowBands: { 3: upper, 4: upper },
      }),
      rows("西看台", -220, -34, 5, 12, {
        rotation: 90,
        band: regular,
        rise: 0.38,
        rowBands: { 3: upper, 4: upper },
      }),
      rows("东看台", 220, -34, 5, 12, {
        rotation: -90,
        band: regular,
        rise: 0.38,
        rowBands: { 3: upper, 4: upper },
      }),
    ]);
  } else if (name === "扇形看台") {
    floor("露天剧场", 0, [
      stage(-154, 190, 60),
      rows("扇形区", 0, 82, 8, 12, {
        layout: "fan",
        fanAngle: 102,
        aisles: "4,8",
        rise: 0.25,
        rowBands: { 0: vip, 1: vip, 6: upper, 7: upper },
      }),
    ]);
  } else if (name === "会议厅") {
    floor("主厅", 0, [
      stage(-145),
      ...[-1, 1].map((side) =>
        rows(side < 0 ? "左席" : "右席", side * 98, 16, 10, 8, {
          section: "主厅",
          first: side < 0 ? 1 : 9,
          rowBands: { 0: vip, 1: vip },
        }),
      ),
    ]);
  } else if (name === "镜框剧场") {
    floor("池座", 0, [
      stage(-160, 330),
      rows("池座", 0, 32, 11, 20, {
        layout: "arc",
        curve: 32,
        aisles: "5,15",
        rowBands: { 0: vip, 1: vip, 2: vip },
      }),
    ]);
    floor("楼座", 4.5, [
      stage(-110),
      rows("楼座", 0, 42, 5, 22, {
        layout: "arc",
        curve: 36,
        aisles: "6,16",
        band: upper,
        rise: 0.32,
      }),
    ]);
  } else if (name === "宴会厅") {
    const blocks = [stage(-185)];
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++)
        blocks.push(
          block(
            "table",
            r * 4 + c + 1 + " 号桌",
            (c - 1.5) * 118,
            r * 112 - 74,
            r === 0 ? vip : regular,
            { cols: 10, w: 56, h: 56, tableShape: "circle" },
          ),
        );
    floor("宴会厅", 0, blocks);
  } else if (name === "音乐俱乐部") {
    floor("主厅", 0, [
      stage(-136),
      block("standing", "前场", 0, -40, vip, { w: 336, h: 82, capacity: 120 }),
      block("standing", "后场", 0, 94, regular, {
        w: 336,
        h: 145,
        capacity: 240,
      }),
    ]);
    floor("夹层", 3.6, [
      stage(-88),
      rows("夹层", 0, 30, 3, 16, { band: upper, aisles: "8", rise: 0.24 }),
    ]);
  } else {
    floor("主厅", 0, [
      stage(-64, 148, 224),
      rows("正面", 0, 150, 5, 14, { aisles: "7", rowBands: { 0: vip } }),
      ...[-1, 1].map((side) =>
        rows(side < 0 ? "左翼" : "右翼", side * 165, -64, 6, 12, {
          rotation: -side * 90,
          rowBands: { 0: vip },
        }),
      ),
    ]);
  }
  return { id: uid(), name, version: 1, metersPerUnit: 0.03, bands, areas };
}
