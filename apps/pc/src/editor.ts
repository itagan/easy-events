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
import { BLOCK_KIND_NAMES } from "./components/EditorToolbarLayout/constant";
import { confirmAction } from "./utils/confirm";
export {
  TOOL_DESCRIPTORS,
  resolveToolDescriptors,
} from "@itagan/venue-engine/core";
// The domain model contains only plain data. Vue refs never enter saved plans.
const state: StateFactory = { ref: <T>(v: T) => ref(v) as Ref<T>, computed };
export type VueBindings<T> = {
  [K in keyof T]: T[K] extends Cell<infer V> ? Ref<V> : T[K];
};
/**
 * 创建 PC 编辑器响应式状态容器，封装场馆内核、图库管理、并发保存与票务联动。
 */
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
  /**
   * 显示临时状态提示并在 2.8 秒后自动清空。
   *
   * @param s 提示消息文本
   */
  function notify(s: string) {
    message.value = s;
    clearTimeout(timer);
    timer = window.setTimeout(() => (message.value = ""), 3000);
  }
  const core = createEditor(snapshot ?? library.value[0], {
    state,
    notify,
    defaultBlockNames: BLOCK_KIND_NAMES,
  });
  const { plan, area } = core;
  core.on("toolChange", () => (menu.value = false));
  onBeforeUnmount(() => {
    clearTimeout(timer);
    core.destroy();
  });
  /**
   * 打开指定座位图或模板并重置编辑器当前工作状态。
   *
   * @param p 目标座位图对象
   * @param fresh 是否作为全新未保存草稿打开
   */
  function open(p: Plan, fresh = false) {
    conflict.value = false;
    core.open(p, fresh);
    gallery.value = false;
  }
  /**
   * 删除当前选中的区域（楼层），删除前弹出二次确认。
   */
  async function dropArea() {
    if (await confirmAction("删除区域「" + area.value.name + "」及其全部内容？"))
      core.dropArea();
  }
  /**
   * 创建空白座位图或基于已有图克隆副本。
   *
   * @param copy 可选的源座位图
   */
  function create(copy?: Plan) {
    const p = clone(copy || plan.value);
    p.id = uid();
    p.name = copy ? copy.name + " 副本" : "新建座位图";
    if (!copy)
      p.areas = [{ id: uid(), name: "正厅", elevation: 0, blocks: [] }];
    open(p, true);
  }
  /**
   * 统一执行座位图与可选工作区的并发安全持久化保存。
   *
   * @param asCopy 是否另存为新图
   * @param workspace 可选的关联票务工作区数据
   */
  async function persist(asCopy: boolean, workspace?: Workspace) {
    if (saving.value) throw Error("正在保存，请稍后重试");
    const error = validate(plan.value);
    if (error) throw Error(error);
    const editing = plan.value;
    const savePoint = core.captureSavePoint();
    const next = clone(editing);
    if (snapshot) {
      apply?.(next);
      core.markSaved(savePoint);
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
        if (!asCopy) core.markSaved(savePoint);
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
  /**
   * 保存当前编辑器中的座位图草稿或另存为副本。
   *
   * @param asCopy 是否另存为新图
   */
  async function saveEditor(asCopy: boolean) {
    try {
      await persist(asCopy);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  /**
   * 原子保存座位图及关联票务工作区并返回最新服务端/本地快照。
   *
   * @param workspace 待保存的票务工作区
   * @returns 持久化后的最新工作区
   */
  async function saveWorkspace(workspace: Workspace): Promise<Workspace> {
    const saved = await persist(false, workspace);
    if (!saved) throw Error("未能保存场次");
    return saved;
  }
  return {
    ...(core as VueBindings<typeof core>),
    /** 展开对象会读取访问器，必须继续透传当前编辑修订、编辑基准和变化范围。 */
    get geometryRevision() { return core.geometryRevision; },
    get editBase() { return core.editBase; },
    get lastChange() { return core.lastChange; },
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
