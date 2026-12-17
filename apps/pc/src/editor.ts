import { ref, computed, onBeforeUnmount, type Ref } from "vue";
import { type Plan, uid } from "@ep/venue-model";
import {
  createEditor,
  validate,
  clone,
  type StateFactory,
  type Cell,
} from "@ep/venue-core";
import { openLibrary, PlanConflict, withLibraryLock } from "./mock";
export { tools, names } from "@ep/venue-core";
// The domain model contains only plain data. Vue refs never enter saved plans.
const state: StateFactory = { ref: <T>(v: T) => ref(v) as Ref<T>, computed };
export type VueBindings<T> = {
  [K in keyof T]: T[K] extends Cell<infer V> ? Ref<V> : T[K];
};
export function editor(snapshot?: Plan, apply?: (p: Plan) => void) {
  const api = openLibrary();
  const library = ref(api.list());
  const conflict = ref(false);
  const menu = ref(false),
    gallery = ref(false),
    message = ref("");
  let timer = 0;
  function notify(s: string) {
    message.value = s;
    clearTimeout(timer);
    timer = window.setTimeout(() => (message.value = ""), 3000);
  }
  const core = createEditor(snapshot ?? library.value[0], { state, notify });
  const { plan, area } = core;
  core.on("toolChange", () => (menu.value = false));
  onBeforeUnmount(() => {
    clearTimeout(timer);
    core.destroy();
  });
  function open(p: Plan, fresh = false) {
    conflict.value = false;
    core.open(p, fresh);
    gallery.value = false;
  }
  function dropArea() {
    if (confirm("删除区域「" + area.value.name + "」及其全部内容？"))
      core.dropArea();
  }
  function create(copy?: Plan) {
    const p = clone(copy || plan.value);
    p.id = uid();
    p.name = copy ? copy.name + " 副本" : "新建座位图";
    if (!copy)
      p.areas = [{ id: uid(), name: "正厅", elevation: 0, blocks: [] }];
    open(p, true);
  }
  function persist(asCopy = false) {
    const error = validate(plan.value);
    if (error) throw Error(error);
    const next = clone(plan.value);
    if (snapshot) {
      apply?.(next);
      core.markSaved();
      return;
    }
    if (asCopy) next.id = uid();
    try {
      library.value = api.save(next);
    } catch (e) {
      if (e instanceof PlanConflict) {
        conflict.value = true;
        throw e;
      }
      throw Error("保存失败，请检查浏览器存储空间");
    }
    if (asCopy) open(next);
    conflict.value = false;
    core.markSaved();
    notify("已保存到本机浏览器");
  }

  async function saveEditor(asCopy: boolean) {
    const editing = plan.value;
    try {
      if (snapshot) return persist();
      await withLibraryLock(() => {
        if (plan.value === editing) persist(asCopy);
      });
    } catch (e) {
      notify((e as Error).message);
    }
  }

  return {
    ...(core as VueBindings<typeof core>),
    open,
    dropArea,
    conflict,
    save: () => saveEditor(false),
    saveCopy: () => saveEditor(true),
    persistMap: () => persist(),
    create,
    library,
    menu,
    gallery,
    message,
  };
}
export type Editor = ReturnType<typeof editor>;
