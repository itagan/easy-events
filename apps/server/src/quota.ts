import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { WireShow } from "./routes/plans";

// Writers hold the show row and sweep expired locks before calling this.
// A consumed lock is counted through its order exactly once.
export async function ticketUsage(conn: PoolConnection, showId: string) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT item.ticket_id, SUM(item.qty) AS used
     FROM (
       SELECT items_json FROM orders WHERE show_id = ?
       UNION ALL
       SELECT items_json FROM locks WHERE show_id = ? AND consumed = 0
     ) AS purchases
     JOIN JSON_TABLE(purchases.items_json, '$[*]' COLUMNS (
       ticket_id TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PATH '$.ticketId',
       qty BIGINT PATH '$.qty'
     )) AS item
     GROUP BY item.ticket_id`,
    [showId, showId],
  );
  return new Map(rows.map((row) => [String(row.ticket_id), Number(row.used)]));
}

export async function remainingTickets(conn: PoolConnection, show: WireShow) {
  const limited = show.tickets.filter((t) => t.quota != null);
  if (!limited.length) return {};
  const usage = await ticketUsage(conn, show.id);
  return Object.fromEntries(
    limited.map((t) => [t.id, Math.max(0, t.quota! - (usage.get(t.id) ?? 0))]),
  );
}
