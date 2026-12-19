import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";

const __dirname = dirname(fileURLToPath(import.meta.url));

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error(
        "DATABASE_URL is not set. Copy apps/server/.env.example to apps/server/.env and configure MySQL credentials.",
      );
    }
    pool = mysql.createPool({
      uri: url,
      waitForConnections: true,
      connectionLimit: 10,
      timezone: "Z",
    });
  }
  return pool;
}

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

export function schemaStatements(): string[] {
  const sql = readFileSync(resolve(__dirname, "../schema.sql"), "utf8");
  return sql
    .replace(/^[ \t]*--(?:[ \t].*)?$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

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

export function parseJson<T>(v: unknown): T {
  return typeof v === "string" ? (JSON.parse(v) as T) : (v as T);
}

/**
 * Releases expired, unconsumed locks inside an existing transaction and increments stock_version.
 */
export async function sweepExpiredLocks(
  conn: PoolConnection,
  showId: string,
): Promise<number> {
  const [expired] = await conn.query<LockRow[]>(
    `SELECT lock_id, show_id, items_json
     FROM locks
     WHERE show_id = ? AND consumed = 0 AND expires_at <= UTC_TIMESTAMP(3)
     FOR UPDATE`,
    [showId],
  );
  if (!expired.length) return 0;

  for (const lock of expired) {
    const items = parseJson<{ placeId: string; qty: number }[]>(lock.items_json);
    const sorted = [...items].sort((a, b) => a.placeId.localeCompare(b.placeId));
    for (const item of sorted) {
      await conn.query(
        `UPDATE inventory_places
         SET locked = GREATEST(0, locked - ?)
         WHERE show_id = ? AND place_id = ?`,
        [item.qty, showId, item.placeId],
      );
    }
    await conn.query(`DELETE FROM locks WHERE lock_id = ?`, [lock.lock_id]);
  }

  await conn.query(
    `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
    [showId],
  );
  return expired.length;
}
