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
import {
  useData,
  DataError,
  type PlanState,
  type PlanVersionInfo,
} from "./data";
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
 * 创建独立座位设计器响应式状态容器（仅负责画布编辑、图库草稿保存与不可变版本定版，与场次/订单彻底解耦）。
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
   * 显示临时状态提示并在 3 秒后自动清空。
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
   * 保存纯座位图草稿（不触发任何场次更新或库存占用检查）。
   */
  async function persist(asCopy: boolean) {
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
      const plans = await api.savePlan(next);
      library.value = plans;
      if (plan.value === editing) {
        if (asCopy) open(next);
        conflict.value = false;
        if (!asCopy) core.markSaved(savePoint);
        notify(api.mode === "http" ? "已保存到服务器" : "已保存到本机浏览器");
      }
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
   */
  async function saveEditor(asCopy: boolean) {
    try {
      await persist(asCopy);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  /**
   * 将当前座位图草稿保存并定版为不可变座位图版本（`v1, v2...`），供场次绑定或切换。
   */
  async function publishVersion(
    label?: string,
  ): Promise<{ state: PlanState; version: PlanVersionInfo }> {
    if (saving.value) throw Error("正在保存，请稍后重试");
    const error = validate(plan.value);
    if (error) throw Error(error);
    const editing = plan.value;
    const savePoint = core.captureSavePoint();
    const next = clone(editing);
    saving.value = true;
    try {
      const result = await api.publishPlanVersion(next, label);
      library.value = result.plans;
      if (plan.value === editing) {
        conflict.value = false;
        core.markSaved(savePoint);
      }
      return { state: result.state, version: result.version };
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
  return {
    ...(core as VueBindings<typeof core>),
    /** 展开对象会读取访问器，必须继续透传当前编辑修订、编辑基准和变化范围。 */
    get geometryRevision() {
      return core.geometryRevision;
    },
    get editBase() {
      return core.editBase;
    },
    get lastChange() {
      return core.lastChange;
    },
    open,
    dropArea,
    conflict,
    save: () => saveEditor(false),
    saveCopy: () => saveEditor(true),
    publishVersion,
    saving,
    create,
    library,
    menu,
    gallery,
    message,
  };
}
export type Editor = ReturnType<typeof editor>;
