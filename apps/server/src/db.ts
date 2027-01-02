import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";

const __dirname = dirname(fileURLToPath(import.meta.url));

let pool: Pool | null = null;

const SWEEP_CHUNK_SIZE = 500;

/**
 * 获取或懒初始化 MySQL 连接池单例。
 *
 * @returns `mysql2/promise` 连接池
 */
export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error(
        "DATABASE_URL is not set. Copy apps/server/.env.example to apps/server/.env and configure MySQL credentials.",
      );
    }
    const maxConn = Number(process.env.DB_CONNECTION_LIMIT || 20);
    pool = mysql.createPool({
      uri: url,
      waitForConnections: true,
      connectionLimit: Number.isInteger(maxConn) && maxConn > 0 ? maxConn : 20,
      timezone: "Z",
    });
  }
  return pool;
}

/**
 * 关闭 MySQL 连接池并清空单例引用（用于优雅停机）。
 */
export async function closePool(): Promise<void> {
  if (!pool) return;
  const active = pool;
  pool = null;
  await active.end();
}

/**
 * 轻量探测 MySQL 连通性（用于 `/healthz` 就绪探针）。
 */
export async function pingDatabase(): Promise<void> {
  await getPool().query("SELECT 1");
}

/**
 * 查询当前存在已过期未消费临时锁的去重 `show_id` 列表（复用 `idx_locks_show_exp` 索引）。
 *
 * @param db 连接池或事务连接
 * @param limit 单轮最多返回的场次数
 * @returns 存在过期锁的场次 ID 数组
 */
export async function listShowsWithExpiredLocks(
  db: Pool | PoolConnection,
  limit = 50,
): Promise<string[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT DISTINCT show_id
     FROM locks
     WHERE consumed = 0 AND expires_at <= UTC_TIMESTAMP(3)
     LIMIT ?`,
    [Math.max(1, Math.min(500, Math.trunc(limit)))],
  );
  return rows.map((r) => String(r.show_id));
}

/**
 * 在数据库事务内执行回调，成功自动提交，异常自动回滚并释放连接。
 *
 * @param fn 接收事务连接的异步业务函数
 * @returns 业务回调返回值
 */
export async function withTx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const res = await fn(conn);
    await conn.commit();
    return res;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * 读取并按 `;` 拆分 `schema.sql` 中的可执行 DDL 语句列表。
 *
 * @returns DDL SQL 语句数组
 */
export function schemaStatements(): string[] {
  const sql = readFileSync(resolve(__dirname, "../schema.sql"), "utf8");
  return sql
    .replace(/^[ \t]*--(?:[ \t].*)?$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * 按顺序执行全部 `schema.sql` 建表与索引语句（幂等初始化）。
 */
export async function initSchema(): Promise<void> {
  const p = getPool();
  for (const stmt of schemaStatements()) {
    await p.query(stmt);
  }
}

export interface LockRow extends RowDataPacket {
  lock_id: string;
  show_id: string;
  items_json: string | { placeId: string; ticketId: string; qty: number }[];
}

/**
 * 过期锁回收结果（供事务提交后精确广播 `RELEASED` SSE 事件）。
 */
export interface SweepExpiredLocksResult {
  /** 本次实际清理的过期锁数量 */
  sweptCount: number;
  /** 被释放库存的去重 `placeId` 列表 */
  placeIds: string[];
  /** 若发生清理且递增了版本号，则返回新的 `stock_version` */
  stockVersion?: number;
}

/**
 * 兼容 MySQL JSON 列已解析对象或原始 JSON 字符串两种形态的安全解析函数。
 *
 * @param v 数据库字段值
 * @returns 类型化对象
 */
export function parseJson<T>(v: unknown): T {
  return typeof v === "string" ? (JSON.parse(v) as T) : (v as T);
}

/**
 * 无锁快速探测指定场次是否存在已过期的未消费临时锁（用于读接口免锁快路径）。
 *
 * @param db 连接池或事务连接
 * @param showId 场次唯一 ID
 * @returns 存在过期锁返回 `true`
 */
export async function hasExpiredLocks(
  db: Pool | PoolConnection,
  showId: string,
): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT 1 FROM locks
     WHERE show_id = ? AND consumed = 0 AND expires_at <= UTC_TIMESTAMP(3)
     LIMIT 1`,
    [showId],
  );
  return rows.length > 0;
}

/**
 * 在已持有 `shows` 行锁的事务内批量回收过期未消费锁，消除逐锁逐席 N+1 更新，
 * 并返回被释放的 `placeId` 与递增后的 `stockVersion` 以便提交后广播 SSE 事件。
 *
 * @param conn 事务连接
 * @param showId 场次唯一 ID
 * @returns 回收统计与受影响位置明细
 */
export async function sweepExpiredLocks(
  conn: PoolConnection,
  showId: string,
): Promise<SweepExpiredLocksResult> {
  const [expired] = await conn.query<LockRow[]>(
    `SELECT lock_id, show_id, items_json
     FROM locks
     WHERE show_id = ? AND consumed = 0 AND expires_at <= UTC_TIMESTAMP(3)
     FOR UPDATE`,
    [showId],
  );
  if (!expired.length) {
    return { sweptCount: 0, placeIds: [] };
  }

  const releaseQtyByPlace = new Map<string, number>();
  const lockIds: string[] = [];
  for (const lock of expired) {
    lockIds.push(String(lock.lock_id));
    const items = parseJson<{ placeId: string; qty: number }[]>(lock.items_json);
    for (const item of items) {
      const qty = Number(item.qty) || 0;
      if (qty <= 0) continue;
      releaseQtyByPlace.set(
        item.placeId,
        (releaseQtyByPlace.get(item.placeId) ?? 0) + qty,
      );
    }
  }

  const sortedPlaceIds = [...releaseQtyByPlace.keys()].sort((a, b) =>
    a.localeCompare(b),
  );
  for (let i = 0; i < sortedPlaceIds.length; i += SWEEP_CHUNK_SIZE) {
    const batch = sortedPlaceIds.slice(i, i + SWEEP_CHUNK_SIZE);
    const whenClauses = batch.map(() => "WHEN ? THEN ?").join(" ");
    const whenParams: (string | number)[] = [];
    for (const pid of batch) {
      whenParams.push(pid, releaseQtyByPlace.get(pid)!);
    }
    const placeholders = batch.map(() => "?").join(",");
    await conn.query(
      `UPDATE inventory_places
       SET locked = GREATEST(0, locked - CASE place_id ${whenClauses} ELSE 0 END)
       WHERE show_id = ? AND place_id IN (${placeholders})`,
      [...whenParams, showId, ...batch],
    );
  }

  for (let i = 0; i < lockIds.length; i += SWEEP_CHUNK_SIZE) {
    const batch = lockIds.slice(i, i + SWEEP_CHUNK_SIZE);
    await conn.query(`DELETE FROM locks WHERE lock_id IN (?)`, [batch]);
  }

  await conn.query(
    `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
    [showId],
  );
  const [verRows] = await conn.query<RowDataPacket[]>(
    `SELECT stock_version FROM shows WHERE show_id = ?`,
    [showId],
  );
  return {
    sweptCount: expired.length,
    placeIds: sortedPlaceIds,
    stockVersion: verRows.length ? Number(verRows[0].stock_version) : undefined,
  };
}
