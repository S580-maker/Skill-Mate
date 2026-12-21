// The Discover search, category and filters, kept per account and tab so a
// reload restores them. Same storage key and shape as journey-state.js.
import { popularCategories } from "../../lib/marketplace-utils";
import { readAtLoad, store } from "../bookings/journey";
import { serviceCategories } from "./catalog";
import type { Filters } from "./state";

export type Discovery = { query: string; category: string; filters: Filters; expanded: boolean };
const SORTS = ["price-low", "price-high", "rating", "newest"];

export function saveDiscovery(userId: string, value: Discovery) { store(userId, "discovery", value); }

// Null when nothing was narrowed. Stored values are checked before use.
export function readDiscovery(userId: string): Discovery | null {
  const saved = readAtLoad(userId, "discovery") as { query?: unknown; category?: unknown; filters?: Record<string, unknown>; expanded?: unknown } | null;
  if (!saved || typeof saved.query !== "string") return null;
  const raw = saved.filters ?? {};
  const oneOf = (value: unknown, allowed: string[]) => typeof value === "string" && allowed.includes(value) ? value : "";
  const amount = (value: unknown) => typeof value === "string" && Number.isFinite(Number(value)) ? value.slice(0, 20) : "";
  const filters: Filters = {
    min: amount(raw.min), max: amount(raw.max), delivery: oneOf(raw.delivery, ["online", "in_person"]),
    verified: raw.verified === true, scheduled: raw.scheduled === true, sort: oneOf(raw.sort, SORTS),
  };
  const category = oneOf(saved.category, [...serviceCategories, ...popularCategories]) || "All";
  const query = saved.query.slice(0, 200);
  if (!query.trim() && category === "All" && !Object.values(filters).some(Boolean)) return null;
  return { query, category, filters, expanded: saved.expanded === true };
}
