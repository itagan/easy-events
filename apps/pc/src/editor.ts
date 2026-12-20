import { ref, computed, onBeforeUnmount, type Ref } from "vue";
import { type Plan } from "@itagan/venue-engine";
import { uid } from "@itagan/venue-engine/layout";
import {
  createEditor,
  validate,
  clone,
  type StateFactory,
  type Cell,
} from "@itagan/venue-engine/core";
import { useData, DataError, type Workspace } from "./data";
import { confirmAction } from "./utils/confirm";
export { tools, names } from "@itagan/venue-engine/core";
// The domain model contains only plain data. Vue refs never enter saved plans.
const state: StateFactory = { ref: <T>(v: T) => ref(v) as Ref<T>, computed };
export type VueBindings<T> = {
  [K in keyof T]: T[K] extends Cell<infer V> ? Ref<V> : T[K];
};
export function editor(
  initial: Plan[],
  snapshot?: Plan,
  apply?: (p: Plan) => void,
) {
  const api = useData();
  const library = ref(initial);
  const saving = ref(false);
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
  async function dropArea() {
    if (await confirmAction("删除区域「" + area.value.name + "」及其全部内容？"))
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
  async function persist(asCopy: boolean, workspace?: Workspace) {
    if (saving.value) throw Error("正在保存，请稍后重试");
    const error = validate(plan.value);
    if (error) throw Error(error);
    const editing = plan.value;
    const next = clone(editing);
    if (snapshot) {
      apply?.(next);
      core.markSaved();
      return;
    }
    if (asCopy) next.id = uid();
    saving.value = true;
    try {
      const result = workspace
        ? await api.saveWorkspace(next, workspace)
        : { plans: await api.savePlan(next) };
      library.value = result.plans;
      if (plan.value === editing) {
        if (asCopy) open(next);
        conflict.value = false;
        if (JSON.stringify(plan.value) === JSON.stringify(next))
          core.markSaved();
        if (!workspace)
          notify(api.mode === "http" ? "已保存到服务器" : "已保存到本机浏览器");
      }
      return "workspace" in result ? result.workspace : undefined;
    } catch (e) {
      if (
        e instanceof DataError &&
        (e.code === "PLAN_CONFLICT" || e.code === "REVISION_CONFLICT") &&
        plan.value === editing
      )
        conflict.value = true;
      throw e;
    } finally {
      saving.value = false;
    }
  }
  async function saveEditor(asCopy: boolean) {
    try {
      await persist(asCopy);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function saveWorkspace(workspace: Workspace): Promise<Workspace> {
    const saved = await persist(false, workspace);
    if (!saved) throw Error("未能保存场次");
    return saved;
  }
  return {
    ...(core as VueBindings<typeof core>),
    open,
    dropArea,
    conflict,
    save: () => saveEditor(false),
    saveCopy: () => saveEditor(true),
    saving,
    saveWorkspace,
    create,
    library,
    menu,
    gallery,
    message,
  };
}
export type Editor = ReturnType<typeof editor>;
