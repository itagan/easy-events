// Pure entry. Do not re-export either browser adapter here.
export {
  toVenueDocument,
  identityError,
  seatId,
  sample,
  findStandingOverlaps,
  summarizeVenueEntities,
  findContiguousSeats,
  type Plan,
  type Block,
  type VenueDocument,
  type VenueEntity,
  type VenueSeat,
  type Position3,
  type StandingOverlapIssue,
  type VenueEntitySummary,
  type ContiguousSeatOptions,
} from "@ep/venue-model";
export { createViewer } from "@ep/venue-model/viewer";
