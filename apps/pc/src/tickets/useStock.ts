import { computed, onBeforeUnmount, shallowRef, ref } from "vue";
import {
  useData,
  type HoldChange,
  type LockInput,
  type OrderInput,
  type SeatMove,
  type StockScope,
} from "../data";
import { emptyStock, type Binding, type Stock } from "./stock";

/**
 * 管理单场次实时库存订阅、锁座到期轮询及并发安全的写入提交。
 *
 * @param binding 场次与座位图绑定
 * @param scope 访问范围（售控或购票）
 * @returns 响应式库存状态与增删改操作方法
 */
export function useStock(binding: Binding, scope: StockScope) {
  const api = useData().forShow(binding, scope);
  const stock = shallowRef(emptyStock()),
    now = ref(Date.now());
  const error = ref(""),
    ready = ref(false);
  const expired = computed(() =>
    Object.values(stock.value.locks).some((l) => l.expires <= now.value),
  );
  let generation = 0,
    disposed = false,
    reading = false,
    writing = false,
    invalidated = false;
  /**
   * 应用最新库存快照并清除错误状态。
   *
   * @param data 最新库存快照
   */
  function apply(data: Stock) {
    if (disposed) return;
    stock.value = data;
    now.value = Date.now();
    error.value = "";
    ready.value = true;
  }

  /**
   * 拉取最新库存快照；若正在写入则标记脏读，待写入完成后自动补刷。
   */
  async function refresh() {
    if (disposed) return;
    if (writing) {
      invalidated = true;
      return;
    }
    const request = ++generation;
    reading = true;
    try {
      const result = await api.getStock();
      if (generation === request) apply(result);
    } catch (e) {
      if (!disposed && generation === request)
        error.value = (e as Error).message;
    } finally {
      if (request === generation) reading = false;
    }
  }
  /**
   * 串行提交库存写操作，避免在途迟到读请求覆盖最新写入结果，并在完成后重放待刷新通知。
   *
   * @param run 实际发起写请求的异步回调
   * @returns 写请求返回结果
   */
  async function commit<T extends Stock | { stock: Stock }>(
    run: () => Promise<T>,
  ) {
    if (writing) throw Error("库存正在更新，请稍后重试");
    writing = true;
    reading = false;
    generation++;
    try {
      const result = await run();
      apply("stock" in result ? result.stock : result);
      return result;
    } catch (e) {
      invalidated = true;
      throw e;
    } finally {
      writing = false;
      if (invalidated) {
        invalidated = false;
        await refresh();
      }
    }
  }
  const unsubscribe = api.subscribe(refresh);
  const timer = window.setInterval(() => {
    now.value = Date.now();
    if (!reading && expired.value && !error.value) void refresh();
  }, 1000);
  void refresh();
  onBeforeUnmount(() => {
    disposed = true;
    generation++;
    clearInterval(timer);
    unsubscribe();
  });
  return {
    stock,
    now,
    error,
    ready,
    refresh,
    changeHolds: (input: HoldChange) => commit(() => api.changeHolds(input)),
    createLock: async (input: LockInput) =>
      (await commit(() => api.createLock(input))).lockId,
    releaseLock: (id: string) => commit(() => api.releaseLock(id)),
    createOrder: (input: OrderInput) => commit(() => api.createOrder(input)),
    moveSeat: async (input: SeatMove) => {
      await commit(() => api.moveSeat(input));
    },
  };
}
