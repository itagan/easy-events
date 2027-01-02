import type { Pool, RowDataPacket } from "mysql2/promise";
import { closePool, getPool } from "./db";

/** 单条幂等数据库增量迁移定义 */
export interface SchemaMigrationSpec {
  id: string;
  table: string;
  kind: "column" | "constraint";
  name: string;
  sql: string;
}

/** 存量库升级所需的全部幂等列与约束迁移清单（与 `schema.sql` 保持一致） */
export const SCHEMA_MIGRATIONS: readonly SchemaMigrationSpec[] = [
  {
    id: "shows.prevent_singles_mode",
    table: "shows",
    kind: "column",
    name: "prevent_singles_mode",
    sql: "ALTER TABLE shows ADD COLUMN prevent_singles_mode ENUM('off', 'warn', 'block') NULL AFTER prevent_singles",
  },
  {
    id: "orders.refund_reason",
    table: "orders",
    kind: "column",
    name: "refund_reason",
    sql: "ALTER TABLE orders ADD COLUMN refund_reason VARCHAR(255) NULL AFTER status",
  },
  {
    id: "orders.refunded_at",
    table: "orders",
    kind: "column",
    name: "refunded_at",
    sql: "ALTER TABLE orders ADD COLUMN refunded_at DATETIME(3) NULL AFTER refund_reason",
  },
  {
    id: "inventory_places.chk_inv_capacity",
    table: "inventory_places",
    kind: "constraint",
    name: "chk_inv_capacity",
    sql: "ALTER TABLE inventory_places ADD CONSTRAINT chk_inv_capacity CHECK (capacity >= 0)",
  },
  {
    id: "inventory_places.chk_inv_held",
    table: "inventory_places",
    kind: "constraint",
    name: "chk_inv_held",
    sql: "ALTER TABLE inventory_places ADD CONSTRAINT chk_inv_held CHECK (held >= 0)",
  },
  {
    id: "inventory_places.chk_inv_locked",
    table: "inventory_places",
    kind: "constraint",
    name: "chk_inv_locked",
    sql: "ALTER TABLE inventory_places ADD CONSTRAINT chk_inv_locked CHECK (locked >= 0)",
  },
  {
    id: "inventory_places.chk_inv_sold",
    table: "inventory_places",
    kind: "constraint",
    name: "chk_inv_sold",
    sql: "ALTER TABLE inventory_places ADD CONSTRAINT chk_inv_sold CHECK (sold >= 0)",
  },
  {
    id: "inventory_places.chk_inv_total",
    table: "inventory_places",
    kind: "constraint",
    name: "chk_inv_total",
    sql: "ALTER TABLE inventory_places ADD CONSTRAINT chk_inv_total CHECK (held + locked + sold <= capacity)",
  },
];

/**
 * 纯函数：根据当前库已存在的 `table.column` 与 `table.constraint` 集合，
 * 计算尚未执行的幂等 `ALTER TABLE` 迁移语句列表。
 *
 * @param existingColumns 已有列集合（格式 `table.column`，小写）
 * @param existingConstraints 已有约束集合（格式 `table.constraint`，小写）
 * @returns 待执行的迁移条目数组
 */
export function planSchemaMigrations(
  existingColumns: ReadonlySet<string>,
  existingConstraints: ReadonlySet<string>,
): SchemaMigrationSpec[] {
  const pending: SchemaMigrationSpec[] = [];
  for (const spec of SCHEMA_MIGRATIONS) {
    const key = `${spec.table}.${spec.name}`.toLowerCase();
    if (spec.kind === "column") {
      if (!existingColumns.has(key)) pending.push(spec);
    } else if (!existingConstraints.has(key)) {
      pending.push(spec);
    }
  }
  return pending;
}

/**
 * 读取目标库 `INFORMATION_SCHEMA` 并幂等补齐缺失的列与 `CHECK` 约束。
 *
 * @param db 可选 MySQL 连接池（缺省使用全局单例）
 * @returns 本次实际执行的迁移 ID 列表
 */
export async function migrateSchema(db: Pool = getPool()): Promise<string[]> {
  const [colRows] = await db.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()`,
  );
  const existingColumns = new Set(
    colRows.map((r) => `${String(r.table_name)}.${String(r.column_name)}`.toLowerCase()),
  );

  const [constraintRows] = await db.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS table_name, CONSTRAINT_NAME AS constraint_name
     FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE()`,
  );
  const existingConstraints = new Set(
    constraintRows.map((r) =>
      `${String(r.table_name)}.${String(r.constraint_name)}`.toLowerCase(),
    ),
  );

  const pending = planSchemaMigrations(existingColumns, existingConstraints);
  const applied: string[] = [];
  for (const spec of pending) {
    await db.query(spec.sql);
    applied.push(spec.id);
  }
  return applied;
}

const isMain =
  process.argv[1]?.endsWith("src/migrate.ts") ||
  process.argv[1]?.endsWith("migrate.js");
if (isMain) {
  migrateSchema()
    .then(async (applied) => {
      if (applied.length === 0) {
        console.log("Database schema is already up to date (0 migrations applied)");
      } else {
        console.log(`Applied ${applied.length} migrations:`, applied.join(", "));
      }
      await closePool();
    })
    .catch(async (err) => {
      console.error("Failed to migrate database schema:", err);
      await closePool();
      process.exit(1);
    });
}
