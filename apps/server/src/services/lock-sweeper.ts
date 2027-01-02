import type { RowDataPacket } from "mysql2/promise";
import { getPool, listShowsWithExpiredLocks, sweepExpiredLocks, withTx } from "../db";
import { emitSweptLockEvent } from "./idempotency";

/** 默认后台过期锁巡检周期（30 秒） */
export const DEFAULT_LOCK_SWEEP_INTERVAL_MS = 30_000;

/** 过期锁巡检执行结果摘要 */
export interface SweepAllResult {
  showsChecked: number;
  sweptLocks: number;
}

/**
 * 执行一轮全站过期临时锁扫描与事务内回收，并在提交后精确广播 `RELEASED` SSE 事件。
 *
 * @param maxShows 单轮最多处理的场次数
 * @returns 巡检场次数与回收锁总数
 */
export async function sweepAllExpiredLocksOnce(maxShows = 50): Promise<SweepAllResult> {
  const pool = getPool();
  const showIds = await listShowsWithExpiredLocks(pool, maxShows);
  let sweptLocks = 0;

  for (const showId of showIds) {
    const swept = await withTx(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        "SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE",
        [showId],
      );
      if (!rows.length) {
        return { sweptCount: 0, placeIds: [] as string[] };
      }
      return sweepExpiredLocks(conn, showId);
    });
    sweptLocks += swept.sweptCount;
    emitSweptLockEvent(showId, swept);
  }

  return { showsChecked: showIds.length, sweptLocks };
}

/**
 * 启动后台定期过期锁巡检任务（带重入保护且调用 `.unref()` 不阻塞进程退出）。
 *
 * @param options 巡检间隔（毫秒）与异常回调
 * @returns 用于优雅停机的 `stop()` 函数
 */
export function startExpiredLockSweeper(options?: {
  intervalMs?: number;
  onError?: (err: unknown) => void;
}): () => void {
  const intervalMs = options?.intervalMs ?? DEFAULT_LOCK_SWEEP_INTERVAL_MS;
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    return () => {};
  }

  let stopped = false;
  let running = false;
  const timer = setInterval(() => {
    if (stopped || running) return;
    running = true;
    sweepAllExpiredLocksOnce()
      .catch((err) => {
        options?.onError?.(err);
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
