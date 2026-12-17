import { computed, onBeforeUnmount, shallowRef, ref } from "vue";
import type { Editor } from "@ep/venue-core";
import type { Plan } from "@ep/venue-model";
import {
  exclusive,
  readStock,
  stockKey,
  showKey,
  type Binding,
  type Stock,
} from "./stock";
export function useStock(binding: Binding) {
  const { map, show } = binding;
  const key = stockKey(show.id);
  const stock = shallowRef(readStock(show.id)),
    now = ref(Date.now());
  const expired = computed(() =>
    Object.values(stock.value.locks).some((l) => l.expires <= now.value),
  );
  const refresh = () => {
    stock.value = readStock(show.id);
  };
  function sync(e: StorageEvent) {
    if (e.key === key || !e.key) refresh();
  }
  const timer = window.setInterval(() => {
    now.value = Date.now();
    if (expired.value) refresh();
  }, 1000);
  window.addEventListener("storage", sync);
  onBeforeUnmount(() => {
    clearInterval(timer);
    window.removeEventListener("storage", sync);
  });
  async function write(change: (data: Stock) => void, release = false) {
    await exclusive(map.id, () => {
      const records: Binding[] = JSON.parse(
        localStorage.getItem(showKey(map.id)) || "[]",
      );
      const saved = records.find((r) => r.show.id === show.id);
      if (
        !release &&
        (!saved ||
          JSON.stringify(saved.show) !== JSON.stringify(show) ||
          JSON.stringify(saved.map) !== JSON.stringify(map))
      )
        throw Error("配置尚未保存或其他页面已更新，请保存或重新打开场次");
      const data = readStock(show.id);
      change(data);
      localStorage.setItem(key, JSON.stringify(data));
      now.value = Date.now();
      stock.value = data;
    });
  }
  return { stock, now, write, refresh };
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
