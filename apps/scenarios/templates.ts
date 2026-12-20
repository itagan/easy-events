import { block, uid } from "@itagan/venue-engine/layout";
import { type Plan, type Block } from "@itagan/venue-engine";

export const venueTemplates = [
  "镜框剧场",
  "宴会厅",
  "音乐俱乐部",
  "会议厅",
  "三面舞台",
  "扇形看台",
] as const;
export type VenueTemplate = (typeof venueTemplates)[number];

export function createVenueTemplate(name: VenueTemplate): Plan {
  const bands = ["贵宾席", "标准席", "经济席"].map((name, i) => ({
    id: uid(),
    name,
    color: ["#de853a", "#21877e", "#7480c2"][i],
  }));
  const [vip, regular, upper] = bands.map((b) => b.id);
  const areas: Plan["areas"] = [];
  function floor(name: string, elevation: number, blocks: Block[]) {
    areas.push({ id: uid(), name, elevation, blocks });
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
  if (name === "扇形看台") {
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
