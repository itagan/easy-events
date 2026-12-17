import { sample, type Plan } from "@ep/venue-model";
const key = "ep.plans.v1";
export const api = {
  list(): Plan[] {
    return JSON.parse(localStorage.getItem(key) || "null") ?? [sample()];
  },
  save(plans: Plan[]) {
    localStorage.setItem(key, JSON.stringify(plans));
  },
};
