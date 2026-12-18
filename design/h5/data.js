// Fictional demo datasets for EasyEvents H5 M0 Prototype
// Mode A: "theater" (Small Theater ~500 seats -> Direct seat picking)
// Mode B: "stadium" (Large Stadium ~30,000 seats -> Macro stand/zone overview -> Local stand seat map)

function buildSeatGrid({
  floorId,
  zoneId,
  zoneName,
  bandId,
  startX,
  startY,
  rows,
  cols,
  dx = 26,
  dy = 28,
  aisleAfterCol = null,
  curve = 0,
  soldSeed = 0,
  accessibleRow = null,
}) {
  const seats = [];
  for (let r = 0; r < rows; r++) {
    const rowLabel = String(r + 1);
    for (let c = 0; c < cols; c++) {
      const gap = aisleAfterCol && c >= aisleAfterCol ? 16 : 0;
      const mid = (cols - 1) / 2;
      const offset = c - mid;
      const archY = curve ? (offset * offset * curve) : 0;
      const x = startX + c * dx + gap;
      const y = startY + r * dy + archY;
      const seatNum = c + 1;
      const id = `${zoneId}-r${r + 1}-c${seatNum}`;

      // Deterministic pseudo-random sold/reserved distribution
      const hash = (r * 31 + c * 17 + soldSeed) % 19;
      let status = "available";
      if (hash === 2 || hash === 7 || hash === 13) status = "sold";
      else if (hash === 11) status = "reserved";

      let accessible = null;
      if (accessibleRow === r + 1) {
        if (c === 0 || c === 2) {
          accessible = "wheelchair";
          status = "available";
        } else if (c === 1 || c === 3) {
          accessible = "companion";
          status = "available";
        }
      }

      seats.push({
        id,
        floorId,
        zoneId,
        zoneName,
        bandId,
        rowLabel,
        seatLabel: String(seatNum),
        x: Math.round(x),
        y: Math.round(y),
        status,
        accessible, // "wheelchair" | "companion" | null
        pairId:
          accessible === "companion"
            ? `${zoneId}-r${r + 1}-c${seatNum - 1}`
            : accessible === "wheelchair"
              ? `${zoneId}-r${r + 1}-c${seatNum + 1}`
              : null,
      });
    }
  }
  return seats;
}

export function createDemoVenues() {
  // =========================================================================
  // 1. SMALL THEATER (Direct Seat Mode)
  // =========================================================================
  const theaterSeats1F = [
    ...buildSeatGrid({
      floorId: "f1",
      zoneId: "vip-center",
      zoneName: "1F 正厅 VIP 区",
      bandId: "vip",
      startX: 95,
      startY: 130,
      rows: 4,
      cols: 12,
      dx: 24,
      dy: 26,
      aisleAfterCol: 6,
      curve: 0.45,
      soldSeed: 3,
    }),
    ...buildSeatGrid({
      floorId: "f1",
      zoneId: "first-tier",
      zoneName: "1F 正厅一等座",
      bandId: "t1",
      startX: 70,
      startY: 255,
      rows: 5,
      cols: 14,
      dx: 24,
      dy: 26,
      aisleAfterCol: 7,
      curve: 0.35,
      soldSeed: 8,
      accessibleRow: 5,
    }),
  ];

  const theaterSeats2F = buildSeatGrid({
    floorId: "f2",
    zoneId: "balcony",
    zoneName: "2F 楼座二等座",
    bandId: "t2",
    startX: 82,
    startY: 145,
    rows: 5,
    cols: 13,
    dx: 24,
    dy: 28,
    aisleAfterCol: 6,
    curve: 0.3,
    soldSeed: 5,
  });

  const theater = {
    key: "theater",
    mode: "direct", // Direct seat picking
    title: "《夜色回响》室内乐跨界音乐会",
    tag: "小剧院 · 直接选座",
    venueName: "上海兰心大戏院（虚构演示）",
    address: "黄浦区茂名南路 57 号 · 约 500 席",
    priceRange: "¥0 - ¥880",
    limit: 6,
    preventSingles: true,
    extra: { id: "prog", name: "演出精装节目册", priceCents: 3000 },
    sessions: [
      { id: "th-1", name: "周五 · 19:30", date: "12月25日", status: "ok", label: "有票" },
      { id: "th-2", name: "周六 · 19:30", date: "12月26日", status: "low", label: "仅剩少量" },
      { id: "th-3", name: "周日 · 14:30", date: "12月27日", status: "out", label: "已售罄" },
    ],
    bands: [
      { id: "vip", name: "VIP 席", baseCents: 88000, color: "#4F46E5" },
      { id: "t1", name: "一等座", baseCents: 58000, color: "#10B981" },
      { id: "t2", name: "二等座", baseCents: 38000, color: "#0EA5E9" },
    ],
    tickets: [
      { id: "adult", name: "全价票", desc: "标准观众票", perOrder: null, priceCents: 58000 },
      { id: "student", name: "学生优待票", desc: "需凭本人有效学生证入场（限2张）", perOrder: 2, priceCents: 38000 },
      { id: "welfare", name: "公益免费票", desc: "艺术普及公益席位（限1张）", perOrder: 1, priceCents: 0 },
    ],
    // null inherits band baseCents, missing key = unlinked
    linksCents: {
      vip: { adult: 88000 },
      t1: { adult: 58000, student: 38000 },
      t2: { adult: 38000, student: 26000, welfare: 0 },
    },
    floors: [
      { id: "f1", name: "1F 正厅" },
      { id: "f2", name: "2F 楼座" },
    ],
    standingZones: [],
    seats: [...theaterSeats1F, ...theaterSeats2F],
  };

  // =========================================================================
  // 2. LARGE STADIUM (Macro Zone Overview -> Local Stand Seat Map)
  // =========================================================================
  const stadiumZones = [
    {
      id: "pit-stand",
      floorId: "infield",
      name: "内场摇滚站区",
      kind: "standing",
      bandId: "stand",
      x: 145,
      y: 120,
      w: 210,
      h: 72,
      capacity: 400,
      remaining: 68,
      soldOut: false,
    },
    {
      id: "infield-a",
      floorId: "infield",
      name: "内场 A 区",
      kind: "stand",
      bandId: "vip",
      x: 120,
      y: 204,
      w: 125,
      h: 92,
      rows: 7,
      cols: 10,
      soldOut: false,
    },
    {
      id: "infield-b",
      floorId: "infield",
      name: "内场 B 区",
      kind: "stand",
      bandId: "vip",
      x: 255,
      y: 204,
      w: 125,
      h: 92,
      rows: 7,
      cols: 10,
      soldOut: false,
    },
    {
      id: "stand-101",
      floorId: "bowl1",
      name: "101 看台",
      kind: "stand",
      bandId: "b1",
      x: 34,
      y: 130,
      w: 72,
      h: 110,
      rows: 8,
      cols: 8,
      soldOut: false,
    },
    {
      id: "stand-102",
      floorId: "bowl1",
      name: "102 看台",
      kind: "stand",
      bandId: "b1",
      x: 394,
      y: 130,
      w: 72,
      h: 110,
      rows: 8,
      cols: 8,
      soldOut: false,
    },
    {
      id: "stand-105",
      floorId: "bowl1",
      name: "105 正面看台",
      kind: "stand",
      bandId: "b1",
      x: 120,
      y: 312,
      w: 260,
      h: 66,
      rows: 6,
      cols: 14,
      soldOut: false,
    },
    {
      id: "stand-201",
      floorId: "bowl2",
      name: "201 高层看台",
      kind: "stand",
      bandId: "b2",
      x: 34,
      y: 252,
      w: 72,
      h: 116,
      rows: 8,
      cols: 8,
      soldOut: true,
    },
    {
      id: "stand-205",
      floorId: "bowl2",
      name: "205 二层看台",
      kind: "stand",
      bandId: "b2",
      x: 120,
      y: 390,
      w: 260,
      h: 62,
      rows: 6,
      cols: 14,
      soldOut: false,
    },
  ];

  // Generate local seat maps for each seated stadium stand
  const stadiumSeats = [];
  for (const z of stadiumZones) {
    if (z.kind !== "stand" || z.soldOut) continue;
    const grid = buildSeatGrid({
      floorId: z.floorId,
      zoneId: z.id,
      zoneName: z.name,
      bandId: z.bandId,
      startX: 72,
      startY: 135,
      rows: z.rows,
      cols: z.cols,
      dx: 26,
      dy: 28,
      aisleAfterCol: Math.floor(z.cols / 2),
      curve: 0.22,
      soldSeed: z.id.length * 7 + z.rows,
      accessibleRow: z.id === "stand-105" ? 1 : null,
    });
    stadiumSeats.push(...grid);
  }

  const stadium = {
    key: "stadium",
    mode: "zone-first", // Macro zone overview first
    title: "「星环轨迹」2026 巡回演唱会",
    tag: "体育场 30,000 席 · 先看台后选座",
    venueName: "东方体育中心体育场（虚构演示）",
    address: "浦东新区泳耀路 300 号 · 大型看台分区",
    priceRange: "¥480 - ¥1680",
    limit: 6,
    preventSingles: true,
    extra: { id: "lightstick", name: "官方应援荧光棒（现场自提）", priceCents: 12000 },
    sessions: [
      { id: "st-1", name: "周六场 · 19:00", date: "01月09日", status: "ok", label: "热卖中" },
      { id: "st-2", name: "周日加场 · 19:00", date: "01月10日", status: "low", label: "余票紧张" },
    ],
    bands: [
      { id: "vip", name: "内场 VIP", baseCents: 168000, color: "#4F46E5" },
      { id: "b1", name: "一层看台", baseCents: 118000, color: "#10B981" },
      { id: "stand", name: "内场站区", baseCents: 68000, color: "#F59E0B" },
      { id: "b2", name: "二层看台", baseCents: 48000, color: "#0EA5E9" },
    ],
    tickets: [
      { id: "adult", name: "正价票", desc: "实名制电子票", perOrder: null, priceCents: 118000 },
      { id: "student", name: "学生特惠", desc: "指定看台享优惠（限2张）", perOrder: 2, priceCents: 38000 },
    ],
    linksCents: {
      vip: { adult: 168000 },
      b1: { adult: 118000 },
      stand: { adult: 68000 },
      b2: { adult: 48000, student: 38000 },
    },
    floors: [
      { id: "all", name: "全场概览" },
      { id: "infield", name: "内场" },
      { id: "bowl1", name: "一层看台" },
      { id: "bowl2", name: "二层看台" },
    ],
    standingZones: stadiumZones.filter((z) => z.kind === "standing"),
    zones: stadiumZones,
    seats: stadiumSeats,
  };

  return { theater, stadium };
}
