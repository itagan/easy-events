import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { getPool, withTx } from "./db";
import { syncShowSnapshot, syncVenuePlaces, type WireShow } from "./repo";

/**
 * 写入本地开发与联调所需的虚构场馆、巡演场次与测试账户种子数据。
 */
async function seed() {
  const plan = sample();
  plan.id = "plan-theater";
  plan.name = "星河剧院 · 演出厅";
  const doc = toVenueDocument(plan);

  const bjPlan = sample();
  bjPlan.id = "plan-theater-bj";
  bjPlan.name = "长安大戏院 · 演艺厅";
  const bjDoc = toVenueDocument(bjPlan);

  const seriesId = "tour-demo-2026";
  const shows: { planId: string; layout: typeof plan; venueDoc: typeof doc; show: WireShow }[] = [
    {
      planId: plan.id,
      layout: plan,
      venueDoc: doc,
      show: {
        id: "demo-a",
        seriesId,
        city: "上海",
        venueId: "venue-sh-galaxy",
        venueName: "星河剧院 · 演出厅",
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
    },
    {
      planId: plan.id,
      layout: plan,
      venueDoc: doc,
      show: {
        id: "demo-a-2",
        seriesId,
        city: "上海",
        venueId: "venue-sh-galaxy",
        venueName: "星河剧院 · 演出厅",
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
    },
    {
      planId: bjPlan.id,
      layout: bjPlan,
      venueDoc: bjDoc,
      show: {
        id: "demo-bj",
        seriesId,
        city: "北京",
        venueId: "venue-bj-changan",
        venueName: "长安大戏院 · 演艺厅",
        name: "周六 · 19:30",
        limit: 4,
        currency: "CNY",
        timeZone: "Asia/Shanghai",
        startsAt: "2027-01-09T19:30:00+08:00",
        preventSingles: true,
        tickets: [
          { id: "adult", name: "全价票", priceCents: 68000, perOrder: null, quota: null },
          { id: "student", name: "学生优待票", priceCents: 42000, perOrder: 2, quota: null },
        ],
        linksCents: {
          "0": { adult: 98000 },
          "1": { adult: null, student: null },
          "2": { adult: 42000 },
        },
      },
    },
  ];

  await withTx(async (conn) => {
    await conn.query(
      `INSERT INTO series (series_id, title, subtitle)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), subtitle = VALUES(subtitle)`,
      [seriesId, "《夜色回响》全国巡回音乐会", "多城市巡演 · 跨城绑定独立场馆底图"],
    );

    for (const p of [
      { id: plan.id, name: plan.name, layout: plan, venueDoc: doc },
      { id: bjPlan.id, name: bjPlan.name, layout: bjPlan, venueDoc: bjDoc },
    ]) {
      await conn.query(
        `INSERT INTO workspaces (plan_id, name, layout_json, revision)
         VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE name = VALUES(name)`,
        [p.id, p.name, JSON.stringify(p.layout)],
      );
      await syncVenuePlaces(conn, p.id, p.venueDoc);
    }

    for (const entry of shows) {
      await syncShowSnapshot(
        conn,
        entry.show.id,
        entry.planId,
        entry.layout,
        entry.venueDoc,
        entry.show,
        1,
        { isSeed: true },
      );
    }
  });

  console.log(`Seeded series ${seriesId} with ${shows.length} shows across 2 plans.`);
  await getPool().end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
