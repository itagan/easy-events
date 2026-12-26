/**
 * 每个场次和配置修订最多保留一个请求。切换后旧任务只能结束自己的等待，
 * 不得清除新任务或继续补拉。数据写入仍由 Store 的会话序号保护。
 */
export function createInventoryRefresh(scope: () => string, fetch: () => Promise<void>) {
  type Job = { key: string; again: boolean; promise: Promise<void> };
  let active: Job | undefined;

  /**
   * 批量合并提示事件。等待中的调用者共享完成信号，直到最后一次补拉结束。
   */
  return function refresh(): Promise<void> {
    const key = scope();
    if (active?.key === key) {
      active.again = true;
      return active.promise;
    }
    const job: Job = { key, again: false, promise: Promise.resolve() };
    active = job;
    job.promise = (async () => {
      try {
        do {
          job.again = false;
          await fetch();
        } while (job.again && active === job && scope() === key);
      } finally {
        if (active === job) active = undefined;
      }
    })();
    return job.promise;
  };
}
