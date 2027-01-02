import type { Pool, PoolConnection } from "mysql2/promise";

/** 通用 MySQL 可查询对象（连接池或事务连接） */
export type Queryable = Pool | PoolConnection;

/** 场次生命周期状态枚举 */
export type ShowStatus = "DRAFT" | "ON_SALE" | "PAUSED" | "CLOSED";

/** 符合 OpenAPI 契约的票种传输结构 */
export interface WireTicket {
  id: string;
  name: string;
  description?: string;
  perOrder?: number | null;
  minPerOrder?: number | null;
  quota: number | null;
  saleStartAt?: string;
  saleEndAt?: string;
  priceCents: number;
}

/** 现场售票窗口规则传输结构 */
export interface WireOffice {
  discount: boolean;
  override: boolean;
  instructions: string;
  start?: string;
  end?: string;
  only?: string[];
}

/** 符合 OpenAPI 契约的场次配置传输结构 */
export interface WireShow {
  id: string;
  seriesId?: string;
  city?: string;
  venueId?: string;
  venueName?: string;
  name: string;
  limit: number | null;
  currency: string;
  timeZone: string;
  startsAt?: string;
  allowMove?: boolean;
  sceneMode?: "auto" | "concert" | "cinema" | "theater" | "general";
  formatTag?: string;
  durationMinutes?: number | null;
  requireRealName?: boolean;
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  preventSingles?: boolean;
  /** 三态防孤座策略（`off` 关闭 / `warn` 仅提示 / `block` 服务端强拦截） */
  preventSinglesMode?: "off" | "warn" | "block";
  extra?: { name: string; priceCents: number };
  office?: WireOffice;
  tickets: WireTicket[];
  linksCents: Record<string, Record<string, number | null>>;
}

/** 不可变座位图版本摘要 */
export interface PlanVersionSummary {
  planId: string;
  versionNo: number;
  label?: string;
  seatCount: number;
  standingCapacity: number;
  disabledCount: number;
  createdAt: string;
}

/** 场次已固化的物理位置快照行 */
export interface ShowPlaceRow {
  placeId: string;
  kind: "seat" | "standing";
  floorId: string;
  floorName: string;
  entityId: string;
  sectionName: string | null;
  name: string | null;
  rowLabel: string | null;
  seatLabel: string | null;
  rowIndex: number | null;
  columnIndex: number | null;
  aisleBefore: boolean;
  accessible: boolean;
  companion: boolean;
  disabled: boolean;
  tags: string[];
  capacity: number;
}

/** 锁座核价与订单快照所需的配价上下文 */
export interface ShowPricing {
  placeBandMap: Map<string, string>;
  bandNameMap: Map<string, string>;
  linksCents: Record<string, Record<string, number | null>>;
  tickets: WireTicket[];
  ticketNameMap: Map<string, string>;
  resolveUnitCents: (bandId: string, ticketId: string) => number | null;
}

/** 场馆渲染文档摘要统计指标 */
export interface DocumentMetrics {
  seatCount: number;
  standingCapacity: number;
  disabledCount: number;
}
