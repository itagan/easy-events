import type { Plan } from "@itagan/venue-engine";
import type { AttendeeInfo, CounterSale } from "../tickets/sales";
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

// Opaque to the UI. Only pass a revision back to the adapter that issued it.
export type Workspace = { bindings: Binding[]; revision: string | null };
export type SaveResult = { plans: Plan[]; workspace: Workspace };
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

// Stock is the PC view model. A remote adapter assembles it from authorized reads.
export interface StockApi {
  getStock(): Promise<Stock>;
  subscribe(invalidate: () => void): () => void;
  changeHolds(input: HoldChange): Promise<Stock>;
  createLock(input: LockInput): Promise<{ lockId: string; stock: Stock }>;
  releaseLock(lockId: string): Promise<Stock>;
  createOrder(input: OrderInput): Promise<Stock>;
  moveSeat(input: SeatMove): Promise<Stock>;
}
export interface DataApi {
  readonly mode: "mock" | "http";
  listPlans(): Promise<Plan[]>;
  savePlan(plan: Plan): Promise<Plan[]>;
  getWorkspace(plan: Plan): Promise<Workspace>;
  saveWorkspace(plan: Plan, workspace: Workspace): Promise<SaveResult>;
  forShow(binding: Binding, scope: StockScope): StockApi;
}
