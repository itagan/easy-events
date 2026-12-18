export type InventoryEventAction = "LOCKED" | "RELEASED" | "SOLD" | "RESET";

export interface InventoryPatchEvent {
  showId: string;
  stockVersion: number;
  action: InventoryEventAction;
  placeIds: string[];
  at: string;
}

type Listener = (event: InventoryPatchEvent) => void;

const channels = new Map<string, Set<Listener>>();

export function subscribeInventory(showId: string, listener: Listener): () => void {
  let set = channels.get(showId);
  if (!set) {
    set = new Set();
    channels.set(showId, set);
  }
  set.add(listener);
  return () => {
    const current = channels.get(showId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) channels.delete(showId);
  };
}

export function publishInventoryEvent(
  showId: string,
  action: InventoryEventAction,
  stockVersion: number,
  placeIds: string[],
): void {
  const listeners = channels.get(showId);
  if (!listeners || listeners.size === 0) return;
  const event: InventoryPatchEvent = {
    showId,
    stockVersion,
    action,
    placeIds,
    at: new Date().toISOString(),
  };
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // Isolate slow/closed listener errors from sibling subscribers
    }
  }
}

export function getSubscriberCount(showId: string): number {
  return channels.get(showId)?.size ?? 0;
}
