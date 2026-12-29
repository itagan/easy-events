import { sample } from "@ep/scenarios/fixtures";
import { getPool, withTx } from "./db";
import {
  checkedVenueDocument,
  materializeShowSnapshotInTx,
  publishPlanVersionInTx,
  savePlanDraftInTx,
  type WireShow,
} from "./repo";

/**
 * 写入本地开发与联调所需的场馆草稿、不可变图纸版本 v1 与绑定场次种子数据。
 */
async function seed() {
  const plan = sample();
  plan.id = "plan-theater";
  plan.name = "星河剧院 · 演出厅";
  const doc = checkedVenueDocument(plan);

  const bjPlan = sample();
  bjPlan.id = "plan-theater-bj";
  bjPlan.name = "长安大戏院 · 演艺厅";
  const bjDoc = checkedVenueDocument(bjPlan);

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

    const versionByPlan = new Map<string, number>();
    for (const p of [plan, bjPlan]) {
      const [existing] = await conn.query(
        `SELECT draft_revision, latest_version_no FROM venue_plans WHERE plan_id = ? FOR UPDATE`,
        [p.id],
      );
      const rows = existing as { draft_revision: number; latest_version_no: number }[];
      if (!rows.length) {
        const saved = await savePlanDraftInTx(conn, p, 0);
        const ver = await publishPlanVersionInTx(conn, p.id, saved.draftRevision, "初始种子版本");
        versionByPlan.set(p.id, ver.versionNo);
      } else {
        versionByPlan.set(p.id, Math.max(1, Number(rows[0].latest_version_no)));
      }
    }

    for (const entry of shows) {
      await materializeShowSnapshotInTx(conn, {
        showId: entry.show.id,
        planId: entry.planId,
        planVersion: versionByPlan.get(entry.planId) ?? 1,
        status: "ON_SALE",
        map: entry.layout,
        doc: entry.venueDoc,
        show: entry.show,
        showRevision: 1,
        isCreate: true,
      });
    }
  });

  console.log(`Seeded series ${seriesId} with ${shows.length} shows bound to published plan versions.`);
  await getPool().end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
