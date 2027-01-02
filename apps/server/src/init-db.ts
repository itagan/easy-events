import { closePool, initSchema } from "./db";
import { migrateSchema } from "./migrate";

/**
 * 命令行入口：执行幂等数据库 Schema 初始化及存量增量迁移并退出进程。
 */
async function main() {
  await initSchema();
  const applied = await migrateSchema();
  if (applied.length > 0) {
    console.log(`Applied ${applied.length} migrations:`, applied.join(", "));
  }
  console.log("MySQL schema initialized successfully");
  await closePool();
}

main().catch(async (err) => {
  console.error("Failed to initialize MySQL schema:", err);
  await closePool();
  process.exit(1);
});
