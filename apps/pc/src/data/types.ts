import type { Plan } from "@itagan/venue-engine";
import type { AttendeeInfo, CounterSale, Show } from "../tickets/sales";
import type { Binding, Stock } from "../tickets/stock";

export class DataError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DataError";
  }
}

export type ShowStatus = "DRAFT" | "ON_SALE" | "PAUSED" | "CLOSED";

/** 不可变座位图版本摘要 */
export interface PlanVersionInfo {
  planId: string;
  versionNo: number;
  label?: string;
  seatCount: number;
  standingCapacity: number;
  disabledCount: number;
  createdAt: string;
}

/** 座位设计器草稿与已发布版本状态（与场次/交易零耦合） */
export interface PlanState {
  plan: Plan;
  draftRevision: number;
  latestVersionNo: number;
  versions: PlanVersionInfo[];
}

/** 显式绑定到明确座位图版本的场次记录 */
export interface ShowRecord extends Binding {
  planId: string;
  planVersion: number;
  showRevision: number;
  status: ShowStatus;
  persisted: boolean;
  map: Plan;
  show: Show;
}

/** 场次与发布工作台视图状态 */
export interface ShowWorkspace {
  planState: PlanState;
  shows: ShowRecord[];
}

export interface PublishConflictItem {
  placeId: string;
  reason:
    | "SOLD"
    | "HELD"
    | "LOCKED"
    | "STANDING_CAPACITY_BELOW_USED"
    | "TICKET_QUOTA_BELOW_USED";
  expiresInSec?: number;
}

export interface ApplyVersionReport {
  canApply: boolean;
  applied: boolean;
  showId: string;
  planId: string;
  planVersion: number;
  showRevision: number;
  summary: {
    added: number;
    removed: number;
    disabled: number;
    relabelled: number;
    bandChanged: number;
  };
  conflicts: PublishConflictItem[];
}

export type HoldChange = {
  placeIds: string[];
  action: "HOLD" | "RELEASE";
  reason?: string;
};
export type StockScope = "BUYER" | "COUNTER" | "CONTROL" | "PREVIEW";
export type LockInput = {
  items: { placeId: string; ticketId: string; qty: number }[];
};
export type OrderInput = {
  lockId: string;
  extraQty: number;
  counter?: CounterSale;
  attendees?: AttendeeInfo[];
};
export type SeatMove = {
  orderId: string;
  fromPlaceId: string;
  toPlaceId: string;
};

/** 库存与订单交易模块接口（只读场次生效快照） */
export interface StockApi {
  getStock(): Promise<Stock>;
  subscribe(invalidate: () => void): () => void;
  changeHolds(input: HoldChange): Promise<Stock>;
  createLock(input: LockInput): Promise<{ lockId: string; stock: Stock }>;
  releaseLock(lockId: string): Promise<Stock>;
  createOrder(input: OrderInput): Promise<Stock>;
  moveSeat(input: SeatMove): Promise<Stock>;
  refundOrder?(orderId: string, reason?: string): Promise<Stock>;
}

/** 座位设计模块接口（独立底座，不依赖任何场次或订单概念） */
export interface DesignerApi {
  listPlans(): Promise<Plan[]>;
  getPlanState(plan: Plan): Promise<PlanState>;
  savePlan(plan: Plan): Promise<Plan[]>;
  publishPlanVersion(
    plan: Plan,
    label?: string,
  ): Promise<{ plans: Plan[]; state: PlanState; version: PlanVersionInfo }>;
}

/** 场次编排与座位图版本发布衔接接口 */
export interface ShowPublishApi {
  getShowWorkspace(plan: Plan): Promise<ShowWorkspace>;
  saveShows(
    plan: Plan,
    shows: ShowRecord[],
    options?: { holdTags?: string[] },
  ): Promise<ShowWorkspace>;
  applyVersionToShow(
    planId: string,
    showId: string,
    input: {
      planVersion: number;
      expectedShowRevision: number;
      dryRun?: boolean;
      bandSyncMode?: "keep_overrides" | "from_version";
      holdTags?: string[];
    },
  ): Promise<{ report: ApplyVersionReport; show?: ShowRecord }>;
}

export interface DataApi extends DesignerApi, ShowPublishApi {
  readonly mode: "mock" | "http";
  forShow(binding: Binding, scope: StockScope): StockApi;
}
