import type { PoolConnection, RowDataPacket } from "mysql2/promise";

// Writers hold the show row and sweep expired locks before calling this.
// A consumed lock is counted through its order exactly once.
/**
 * 在事务连接上统计指定场次各票种已被有效锁座与已成交订单占用的数量。
 *
 * @param conn 数据库连接
 * @param showId 场次唯一 ID
 * @returns `ticketId -> 已占用张数` 映射
 */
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

/**
 * 计算指定场次各限量票种的当前剩余可售配额（不限量票种不计入返回值）。
 *
 * @param conn 数据库连接
 * @param showId 场次唯一 ID
 * @returns `ticketId -> 剩余张数` 映射
 */
export async function remainingTickets(conn: PoolConnection, showId: string) {
  const [limited] = await conn.query<RowDataPacket[]>(
    `SELECT ticket_id, quota FROM show_tickets WHERE show_id = ? AND quota IS NOT NULL`,
    [showId],
  );
  if (!limited.length) return {};
  const usage = await ticketUsage(conn, showId);
  return Object.fromEntries(
    limited.map((t) => {
      const id = String(t.ticket_id);
      return [id, Math.max(0, Number(t.quota) - (usage.get(id) ?? 0))];
    }),
  );
}
