import { ref, computed, onBeforeUnmount, type Ref } from "vue";
import { type Plan, uid } from "@ep/venue-model";
import {
  createEditor,
  validate,
  clone,
  type StateFactory,
  type Cell,
} from "@ep/venue-core";
import { api } from "./mock";
export { tools, names } from "@ep/venue-core";
// The domain model contains only plain data. Vue refs never enter saved plans.
const state: StateFactory = { ref: <T>(v: T) => ref(v) as Ref<T>, computed };
export type VueBindings<T> = {
  [K in keyof T]: T[K] extends Cell<infer V> ? Ref<V> : T[K];
};
export function editor(snapshot?: Plan, apply?: (p: Plan) => void) {
  const library = ref(api.list());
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
  function save() {
    const error = validate(plan.value);
    if (error) {
      notify(error);
      return false;
    }
    if (snapshot) {
      apply?.(clone(plan.value));
      core.markSaved();
      return true;
    }
    const all = [
      clone(plan.value),
      ...library.value.filter((p) => p.id !== plan.value.id),
    ];
    try {
      api.save(all);
      library.value = all;
      core.markSaved();
      notify("已保存到本机浏览器");
      return true;
    } catch {
      notify("保存失败，请检查浏览器存储空间");
      return false;
    }
  }

  return {
    ...(core as VueBindings<typeof core>),
    open,
    dropArea,
    save,
    create,
    library,
    menu,
    gallery,
    message,
  };
}
export type Editor = ReturnType<typeof editor>;
