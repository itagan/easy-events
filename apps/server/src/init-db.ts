import { initSchema, getPool } from "./db";

async function main() {
  await initSchema();
  console.log("MySQL schema initialized successfully");
  await getPool().end();
}

main().catch((err) => {
  console.error("Failed to initialize MySQL schema:", err);
  process.exit(1);
});
