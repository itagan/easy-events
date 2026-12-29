import type { PoolConnection, RowDataPacket } from "mysql2/promise";

// Writers hold the show row and sweep expired locks before calling this.
// Confirmed orders count via normalized order_items; refunded/cancelled orders do not occupy quota.
/**
 * 在事务连接上统计指定场次各票种已被未过期临时锁座与有效成交订单占用的数量。
 *
 * @param conn 数据库连接
 * @param showId 场次唯一 ID
 * @returns `ticketId -> 已占用张数` 映射
 */
export async function ticketUsage(conn: PoolConnection, showId: string) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT purchases.ticket_id, SUM(purchases.qty) AS used
     FROM (
       SELECT oi.ticket_id, oi.qty
       FROM order_items oi
       JOIN orders o ON o.order_id = oi.order_id
       WHERE o.show_id = ? AND o.status = 'CONFIRMED'
       UNION ALL
       SELECT item.ticket_id, item.qty
       FROM locks l
       JOIN JSON_TABLE(l.items_json, '$[*]' COLUMNS (
         ticket_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci PATH '$.ticketId',
         qty BIGINT PATH '$.qty'
       )) AS item
       WHERE l.show_id = ? AND l.consumed = 0
     ) AS purchases
     GROUP BY purchases.ticket_id`,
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
