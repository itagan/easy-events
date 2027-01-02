import type { VenueDocument } from "@itagan/venue-engine";
import type { PlaceInventory } from "../domain/cart";
import type { ShowConfig } from "../domain/pricing";
import type { SeriesSummary, ShowSummary } from "../fixtures/demos";

export class BuyerApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: {
      placeIds?: string[];
      currentRevision?: number;
      retryable?: boolean;
      requestId?: string;
    },
  ) {
    super(message);
    this.name = "BuyerApiError";
  }
}

export interface CatalogSnapshot {
  showId: string;
  revision: number;
  document: VenueDocument;
  show: ShowConfig;
  /** 可选：来自图纸方案的物理禁用席位主题色 */
  disabledSeatColor?: string;
}

export interface InventorySnapshot {
  showId: string;
  revision: number;
  stockVersion: number;
  incremental?: boolean;
  ticketRemaining?: Record<string, number>;
  places: PlaceInventory[];
}

export interface LockItem {
  placeId: string;
  ticketId: string;
  qty: number;
  unitCents: number;
  lineCents: number;
}

export interface LockReceipt {
  lockId: string;
  showId: string;
  revision: number;
  stockVersion: number;
  items: LockItem[];
  subtotalCents: number;
  serverTime: string;
  expiresAt: string;
}

export interface OrderAttendee {
  name: string;
  idNo: string;
  placeId?: string;
}

export interface OrderReceipt {
  orderId: string;
  showId: string;
  lockId: string;
  revision: number;
  version: number;
  items: LockItem[];
  attendees?: OrderAttendee[];
  extraQty: number;
  extraCents: number;
  totalCents: number;
  createdAt: string;
  simulated: boolean;
}

export interface InventoryPushEvent {
  showId: string;
  stockVersion: number;
  action: "LOCKED" | "RELEASED" | "SOLD" | "RESET";
  placeIds: string[];
  at: string;
}

export interface BuyerApi {
  readonly mode: "mock" | "http";
  subscribeInventory?(
    showId: string,
    onEvent: (event: InventoryPushEvent) => void,
    onStatus?: (connected: boolean) => void,
  ): () => void;
  listShows(planId: string, signal?: AbortSignal): Promise<ShowSummary[]>;
  listSeriesShows?(
    seriesId: string,
    signal?: AbortSignal,
    city?: string,
  ): Promise<{ series: SeriesSummary; items: ShowSummary[] }>;
  getCatalog(showId: string, signal?: AbortSignal): Promise<CatalogSnapshot>;
  getInventory(
    showId: string,
    signal?: AbortSignal,
    sinceVersion?: number,
  ): Promise<InventorySnapshot>;
  createLock(
    showId: string,
    input: {
      revision: number;
      items: { placeId: string; ticketId: string; qty: number }[];
      idempotencyKey: string;
    },
    signal?: AbortSignal,
  ): Promise<LockReceipt>;
  getLock(showId: string, lockId: string, signal?: AbortSignal): Promise<LockReceipt>;
  releaseLock(showId: string, lockId: string): Promise<void>;
  createOrder(
    showId: string,
    input: {
      lockId: string;
      extraQty: number;
      attendees?: OrderAttendee[];
      idempotencyKey: string;
    },
    signal?: AbortSignal,
  ): Promise<OrderReceipt>;
  getOrder(showId: string, orderId: string, signal?: AbortSignal): Promise<OrderReceipt>;
  moveSeat(
    showId: string,
    orderId: string,
    input: {
      orderVersion: number;
      fromPlaceId: string;
      toPlaceId: string;
      idempotencyKey: string;
    },
    signal?: AbortSignal,
  ): Promise<OrderReceipt>;
}
