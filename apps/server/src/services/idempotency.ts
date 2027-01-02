import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { parseJson, type SweepExpiredLocksResult } from "../db";
import { ApiError } from "../errors";
import { publishInventoryEvent } from "../events";

/**
 * 在事务内加锁查询幂等键缓存记录；
 * - 未命中返回 `null`；
 * - 命中且 `payloadHash` 一致时返回历史响应 JSON；
 * - 命中但 `payloadHash` 不一致时抛出 `409 IDEMPOTENCY_CONFLICT`。
 *
 * @param conn 数据库事务连接
 * @param scopeKey 含路由、用户与幂等键的唯一作用域键
 * @param payloadHash 当前请求规范化载荷 SHA-256 摘要
 * @param conflictMessage 冲突错误提示文案
 * @returns 历史响应对象或 `null`
 */
export async function lookupIdempotencyInTx<T = Record<string, unknown>>(
  conn: PoolConnection,
  scopeKey: string,
  payloadHash: string,
  conflictMessage = "幂等键与请求内容不一致",
): Promise<T | null> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT payload_hash, response_json FROM idempotency_keys WHERE scope_key = ? FOR UPDATE`,
    [scopeKey],
  );
  if (!rows.length) return null;
  if (String(rows[0].payload_hash) !== payloadHash) {
    throw new ApiError(409, "IDEMPOTENCY_CONFLICT", conflictMessage);
  }
  return parseJson<T>(rows[0].response_json);
}

/**
 * 在事务内持久化幂等键对应的成功响应快照。
 *
 * @param conn 数据库事务连接
 * @param scopeKey 唯一作用域键
 * @param payloadHash 载荷 SHA-256 摘要
 * @param status HTTP 状态码
 * @param response 待缓存响应对象
 */
export async function saveIdempotencyInTx(
  conn: PoolConnection,
  scopeKey: string,
  payloadHash: string,
  status: number,
  response: unknown,
): Promise<void> {
  await conn.query(
    `INSERT INTO idempotency_keys (scope_key, payload_hash, status, response_json)
     VALUES (?, ?, ?, ?)`,
    [scopeKey, payloadHash, status, JSON.stringify(response)],
  );
}

/**
 * 在事务提交后广播过期临时锁回收产生的 `RELEASED` SSE 事件。
 *
 * @param showId 场次唯一 ID
 * @param swept 过期锁回收结果
 */
export function emitSweptLockEvent(
  showId: string,
  swept: SweepExpiredLocksResult | undefined,
): void {
  if (swept && swept.sweptCount > 0 && swept.stockVersion !== undefined) {
    publishInventoryEvent(showId, "RELEASED", swept.stockVersion, swept.placeIds);
  }
}
