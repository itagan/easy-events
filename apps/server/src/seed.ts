import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { getPool, withTx } from "./db";
import { syncShowSnapshot, syncVenuePlaces, type WireShow } from "./repo";

async function seed() {
  const plan = sample();
  plan.id = "plan-theater";
  plan.name = "星河剧院 · 演出厅";
  const doc = toVenueDocument(plan);

  const shows: WireShow[] = [
    {
      id: "demo-a",
      name: "周五 · 19:30",
      limit: 6,
      currency: "CNY",
      timeZone: "Asia/Shanghai",
      startsAt: "2026-12-25T19:30:00+08:00",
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
    },
    {
      id: "demo-a-2",
      name: "周六 · 19:30",
      limit: 6,
      currency: "CNY",
      timeZone: "Asia/Shanghai",
      startsAt: "2026-12-26T19:30:00+08:00",
      preventSingles: true,
      tickets: [
        { id: "adult", name: "全价票", priceCents: 58000, perOrder: null, quota: null },
        { id: "student", name: "学生优待票", priceCents: 38000, perOrder: 2, quota: null },
      ],
      linksCents: {
        "0": { adult: 88000 },
        "1": { adult: null, student: null },
        "2": { adult: 38000 },
      },
    },
  ];

  await withTx(async (conn) => {
    await conn.query(
      `INSERT INTO workspaces (plan_id, name, layout_json, revision)
       VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      [plan.id, plan.name, JSON.stringify(plan)],
    );
    await syncVenuePlaces(conn, plan.id, doc);

    for (const s of shows) {
      await syncShowSnapshot(conn, s.id, plan.id, plan, doc, s, 1, { isSeed: true });
    }
  });

  console.log(`Seeded plan ${plan.id} with ${shows.length} shows and ${doc.seats.length} seats each.`);
  await getPool().end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
