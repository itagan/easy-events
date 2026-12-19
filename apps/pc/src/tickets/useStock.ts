import { computed, onBeforeUnmount, shallowRef, ref } from "vue";
import type { Editor } from "@itagan/venue-engine/core";
import type { Plan } from "@itagan/venue-engine";
import {
  useData,
  type HoldChange,
  type LockInput,
  type OrderInput,
  type SeatMove,
  type StockScope,
} from "../data";
import { emptyStock, type Binding, type Stock } from "./stock";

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
  function apply(data: Stock) {
    if (disposed) return;
    stock.value = data;
    now.value = Date.now();
    error.value = "";
    ready.value = true;
  }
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
  // A late read must never undo a successful mutation. Replay notifications received in flight.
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
// Paint only the scene's private copy. The saved band IDs and overrides never change.
export function paintStock(
  ed: Editor,
  map: Plan,
  status: (id: string, band: string) => string,
  colors: Record<string, string>,
) {
  ed.plan.value.bands = [
    ...map.bands,
    ...Object.entries(colors).map(([id, color]) => ({ id, name: id, color })),
  ];
  for (const { b, list } of ed.shapes.value) {
    const source = map.areas[ed.index.value].blocks.find((v) => v.id === b.id)!;
    const next = { ...source.overrides };
    for (const seat of list) {
      const band =
        source.overrides[seat.key]?.band ||
        source.rowBands?.[seat.rowIndex] ||
        source.band;
      const code = status(seat.id, band);
      if (code) next[seat.key] = { ...next[seat.key], band: code };
    }
    b.overrides = next;
    if (b.kind === "standing")
      b.band = status(b.id, source.band) || source.band;
  }
}
