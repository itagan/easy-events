import { ref, type ComputedRef } from "vue";
import { showToast } from "vant";
import type { MockAttendee } from "./type";

/** 模拟观演人列表在浏览器本地存储中的键名 */
const ATTENDEES_STORAGE_KEY = "ep.h5.mock_attendees.v1";

/** 初始默认演示观演人列表 */
const DEFAULT_ATTENDEES: MockAttendee[] = [
  { id: "att-1", name: "张*明", idNo: "3101**********1234" },
  { id: "att-2", name: "李*华", idNo: "3101**********5678" },
];

/**
 * 校验未知值是否为合法的模拟观演人条目。
 *
 * @param item 待校验对象
 * @returns 是否满足 `MockAttendee` 结构
 */
function isValidAttendee(item: unknown): item is MockAttendee {
  if (!item || typeof item !== "object") return false;
  const record = item as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.idNo === "string"
  );
}

/**
 * 从本地存储读取演示观演人列表；读取失败或数据损坏时回退至默认列表。
 *
 * @returns 观演人数组副本
 */
function loadStoredAttendees(): MockAttendee[] {
  try {
    const raw = localStorage.getItem(ATTENDEES_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ATTENDEES];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isValidAttendee)) {
      return parsed;
    }
  } catch {
    /** 忽略无痕模式或存储配额异常，回退到默认演示数据 */
  }
  return [...DEFAULT_ATTENDEES];
}

/**
 * 将演示观演人列表持久化到本地存储。
 *
 * @param list 待保存的观演人列表
 */
function saveStoredAttendees(list: MockAttendee[]): void {
  try {
    localStorage.setItem(ATTENDEES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    /** 忽略存储写入异常，保持内存态可用 */
  }
}

/**
 * 管理核单页模拟实名观演人列表、勾选状态与新增表单的局部组合式函数。
 *
 * @param requiredCount 当前订单所需的观演人数量上限（用于新增时自动勾选）
 * @returns 观演人状态与操作方法
 */
export function useAttendees(requiredCount: ComputedRef<number>) {
  /** 可选模拟观演人列表 */
  const mockAttendees = ref<MockAttendee[]>(loadStoredAttendees());
  /** 当前已勾选的观演人 ID 列表（默认保留第一位） */
  const selectedAttendees = ref<string[]>([mockAttendees.value[0].id]);
  /** 是否展开新增观演人表单 */
  const addingAttendee = ref(false);
  /** 新增观演人姓名输入值 */
  const newAttName = ref("");
  /** 新增观演人证件后四位输入值 */
  const newAttIdLast4 = ref("");

  /**
   * 校验并新增一名脱敏模拟实名观演人；若当前已选人数不足则自动勾选。
   */
  function addMockAttendee(): void {
    const name = newAttName.value.trim();
    const tail = newAttIdLast4.value.trim().slice(-4);
    if (!name) {
      showToast("请输入观演人姓名（演示可填昵称）");
      return;
    }
    const maskedName =
      name.length > 1 ? `${name[0]}*${name.slice(-1)}` : `${name}*`;
    const id = `att-${Date.now()}`;
    mockAttendees.value.push({
      id,
      name: maskedName,
      idNo: `3101**********${tail || "0000"}`,
    });
    saveStoredAttendees(mockAttendees.value);
    if (selectedAttendees.value.length < requiredCount.value) {
      selectedAttendees.value = [...selectedAttendees.value, id];
    }
    newAttName.value = "";
    newAttIdLast4.value = "";
    addingAttendee.value = false;
    showToast("已添加模拟观演人");
  }

  /**
   * 切换指定观演人的勾选状态；至少保留一名观演人。
   *
   * @param id 目标观演人 ID
   */
  function toggleAttendee(id: string): void {
    if (selectedAttendees.value.includes(id)) {
      if (selectedAttendees.value.length > 1) {
        selectedAttendees.value = selectedAttendees.value.filter((x) => x !== id);
      }
    } else {
      selectedAttendees.value = [...selectedAttendees.value, id];
    }
  }

  return {
    mockAttendees,
    selectedAttendees,
    addingAttendee,
    newAttName,
    newAttIdLast4,
    addMockAttendee,
    toggleAttendee,
  };
}
