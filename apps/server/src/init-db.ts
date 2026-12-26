import { initSchema, getPool } from "./db";

/**
 * 命令行入口：执行幂等数据库 Schema 初始化并退出进程。
 */
async function main() {
  await initSchema();
  console.log("MySQL schema initialized successfully");
  await getPool().end();
}

main().catch((err) => {
  console.error("Failed to initialize MySQL schema:", err);
  process.exit(1);
});
