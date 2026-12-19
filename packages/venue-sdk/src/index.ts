// Pure entry. Do not re-export either browser adapter here.
export {
  readPlan,
  toVenueDocument,
  identityError,
  seatId,
  sample,
  findStandingOverlaps,
  summarizeVenueEntities,
  findContiguousSeats,
  createSeatStateStore,
  type Plan,
  type Block,
  type VenueDocument,
  type VenueEntity,
  type VenueSeat,
  type Position3,
  type StandingOverlapIssue,
  type VenueEntitySummary,
  type ContiguousSeatOptions,
  type SeatVisualState,
  type SeatStateStore,
} from "@ep/venue-model";
export { createViewer } from "@ep/venue-model/viewer";
