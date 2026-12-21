// Marketplace state shared by Discover and Saved: the loaded data, the
// selected category, the search text, the filters and saving a provider.
// Ported from renderMarketplace, the search handlers and handleCardAction
// (save) in user.js.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { campusRank, expandListings, matchesCategory, popularCategories, sortByCampus } from "../../lib/marketplace-utils";
import { compareServices, matchesFilters, type ServiceFilters } from "../../lib/marketplace-growth-utils";
import { matches, normalize } from "../../lib/smart-search";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { serviceCategories } from "./catalog";
import { readDiscovery, type Discovery } from "./discovery";
import { loadMarketplace, setProviderSaved, type Listing, type MarketService, type Marketplace, type MarketplaceClient, type OwnSchedule, type PortfolioItem } from "./data";
import type { StudentProfile } from "../session";

export type Entry = Listing;
type Load = { state: "loading" } | { state: "failed" } | { state: "ready"; data: Marketplace };

export type Filters = ServiceFilters & { sort: string };
export const emptyFilters: Filters = { min: "", max: "", delivery: "", verified: false, scheduled: false, sort: "" };

export function searchScore(provider: Entry, query: string): number {
  const normalizedQuery = normalize(query);
  const fields: [unknown, number][] = [
    [provider.service, 12],
    [provider.category, 9],
    [provider.name, 7],
    [[provider.description, provider.course, provider.campus].join(" "), 2],
  ];
  return fields.reduce((score, [value, weight]) => {
    const text = normalize(value);
    if (text.includes(normalizedQuery)) return score + weight * 2;
    return score + normalizedQuery.split(" ").filter(term => text.split(" ").some(word => word.startsWith(term))).length * weight;
  }, 0);
}

// What the student searches and filters by. Kept apart from the marketplace
// data, so typing re-renders only the search and its results.
type DiscoveryValue = {
  query: string; setQuery(value: string): void;
  category: string; setCategory(value: string): void;
  // What this tab restored at load, if anything.
  restored: Discovery | null;
  filters: Filters; setFilters(value: Filters | ((current: Filters) => Filters)): void;
  results(target: "marketplace" | "recent" | "saved"): Entry[];
  visible(): Entry[]; recent(): Entry[]; savedList(): Entry[];
  // "Recently added" mode: the sort filter set to newest.
  newestFirst: boolean; setNewestFirst(on: boolean): void;
  suggestions(): Entry[];
};
type MarketplaceValue = {
  load: Load;
  retry(): void;
  entries: Entry[];
  saved: string[]; savingIds: Set<string>; toggleSaved(providerId: string): void;
  savedCount: number;
  reviewSummary(provider: Listing): { rating: string; count: number };
  client: MarketplaceClient | null;
  campus: string;
  // Students the user has blocked: hidden from lists, chats and booking.
  blocked: string[];
  // The student's own listings (active and paused), newest first.
  ownServices: MarketService[];
  // Replaces or adds one of the student's listings in the loaded data.
  putOwnService(service: MarketService): void;
  // Reloads in the background after a saved change. A failed reload keeps
  // the change: it only tells the student to reload.
  // Pass the profile when it has just changed. Resolves whether it reloaded.
  refresh(me?: StudentProfile): Promise<boolean>;
  // Optimistic changes to the block list and to the student's own hours.
  setBlocked(update: (ids: string[]) => string[]): void;
  putOwnSchedule(schedule: OwnSchedule | null): void;
  // The student's own portfolio, newest first, and a setter for optimistic changes.
  ownPortfolio: PortfolioItem[];
  setOwnPortfolio(update: (items: PortfolioItem[]) => PortfolioItem[]): void;
  // The provider whose profile dialog is open, if any.
  profileTarget: { providerId: string; serviceId?: string } | null;
  openProfile(providerId: string, serviceId?: string): void;
  closeProfile(): void;
  // A provider's active services, as the profile dialog lists them.
  providerServices(providerId: string): MarketService[];
};
const DiscoveryContext = createContext<DiscoveryValue | null>(null);
export function useDiscovery(): DiscoveryValue {
  const value = useContext(DiscoveryContext);
  if (!value) throw new Error("useDiscovery must be used inside <MarketplaceProvider>.");
  return value;
}
const MarketplaceContext = createContext<MarketplaceValue | null>(null);
export function useMarketplace(): MarketplaceValue {
  const value = useContext(MarketplaceContext);
  if (!value) throw new Error("useMarketplace must be used inside <MarketplaceProvider>.");
  return value;
}

const EMPTY: string[] = [];

const NO_PORTFOLIO: PortfolioItem[] = [];

export function MarketplaceProvider({ children }: { children: ReactNode }) {
  const { profile, env } = useDashboard();
  const { run, showToast: toast } = useActions();
  const client = (env.skillflexSupabase as unknown as MarketplaceClient | null | undefined) ?? null;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  // The search, category and filters last used in this tab.
  const [restored] = useState(() => readDiscovery(profile.id));
  const [query, setQuery] = useState(restored?.query ?? "");
  const [category, setCategoryState] = useState(restored?.category ?? "All");
  const [filters, setFilters] = useState(restored?.filters ?? emptyFilters);
  const [saved, setSaved] = useState<string[]>([]);
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const savedRef = useRef(saved);
  savedRef.current = saved;
  // Editing the profile must not reload the marketplace from scratch; saves call refresh().
  const profileRef = useRef(profile);
  profileRef.current = profile;

  // Reads can overlap each other and saves. The newest read wins, a read that
  // began before a local change is repeated, and hearts still being saved stay.
  const reads = useRef({ started: 0, applied: 0, changedAt: 0 });
  const savingHearts = useRef(new Map<string, boolean>());
  const noteChange = useCallback(() => { reads.current.changedAt = reads.current.started; }, []);
  const read = useCallback(async (me?: StudentProfile) => {
    if (!client) throw new Error("Supabase is not available.");
    for (;;) {
      const request = ++reads.current.started;
      const fresh = await loadMarketplace(client, me ?? profileRef.current);
      if (request < reads.current.applied) return;
      if (request <= reads.current.changedAt) continue;
      reads.current.applied = request;
      const hearts = new Set(fresh.saved);
      savingHearts.current.forEach((on, id) => { if (on) hearts.add(id); else hearts.delete(id); });
      setSaved([...hearts]);
      setLoad({ state: "ready", data: fresh });
      return;
    }
  }, [client]);

  useEffect(() => {
    if (!client) { setLoad({ state: "failed" }); return; }
    let current = true;
    setLoad({ state: "loading" });
    read().catch(error => {
      console.error("Skill Flex marketplace failed to load.", error);
      if (current) setLoad({ state: "failed" });
    });
    return () => { current = false; };
  }, [client, profile.id, attempt, read]);

  const data = load.state === "ready" ? load.data : null;
  const entries = useMemo(() => data ? expandListings(data.providers, data.services as Parameters<typeof expandListings>[1]) as Entry[] : [], [data]);
  const campus = profile.university || "";

  const setCategory = useCallback((value: string) => {
    setCategoryState([...serviceCategories, ...popularCategories].includes(value) ? value : "All");
  }, []);

  const reviewSummary = useCallback((provider: Listing) => {
    const reviews = (data?.reviews || []).filter(review => review.providerId === provider.id);
    const total = reviews.reduce((sum, review) => sum + Number(review.rating), 0);
    return { rating: reviews.length ? (total / reviews.length).toFixed(1) : "New", count: reviews.length };
  }, [data]);

  const results = useCallback((target: "marketplace" | "recent" | "saved") => {
    if (!data) return [];
    const search = target === "saved" ? "" : query.trim();
    const matching = entries.filter(provider => {
      if (data.blocked.includes(provider.id)) return false;
      if (target === "saved") return saved.includes(provider.id);
      if (campusRank(provider, campus) === null) return false;
      if (!matchesCategory(provider.category, category)) return false;
      return matchesFilters(provider, filters, data.scheduled.has(provider.id)) && matches(provider, search);
    });
    let visible = sortByCampus(matching, campus, (left, right) => (
      (target !== "saved" && compareServices(left, right, filters.sort)) || (search
        ? searchScore(right, search) - searchScore(left, search)
        : Number(right.bookings || 0) - Number(left.bookings || 0))
    ));
    const newestFirst = target === "recent" || filters.sort === "newest";
    if (newestFirst && target !== "saved") visible.sort((left, right) => (Date.parse(right.createdAt || "") || 0) - (Date.parse(left.createdAt || "") || 0));
    if (target === "recent") visible = visible.slice(0, 2);
    return visible;
  }, [data, entries, query, category, filters, saved, campus]);

  const suggestions = useCallback(() => {
    if (!data) return [];
    const search = query.trim();
    return sortByCampus(entries.filter(provider => !data.blocked.includes(provider.id)
      && campusRank(provider, campus) !== null
      && matchesCategory(provider.category, category)
      && matches(provider, search)), campus,
    (left, right) => searchScore(right, search) - searchScore(left, search)).slice(0, 6);
  }, [data, entries, query, category, campus]);

  const toggleSaved = useCallback((providerId: string) => {
    if (savingIds.has(providerId)) {
      toast("This provider is already being saved. Please wait.");
      return;
    }
    if (!client || !data) return;
    const saving = !savedRef.current.includes(providerId);
    const flip = (on: boolean) => setSaved(list => on ? [...new Set([...list, providerId])] : list.filter(id => id !== providerId));
    savingHearts.current.set(providerId, saving);
    flip(saving);
    setSavingIds(ids => new Set(ids).add(providerId));
    void run(async () => {
      try {
        await setProviderSaved(client, profile.id, data.services, providerId, saving);
        savingHearts.current.delete(providerId);
        noteChange();
      } catch (error) {
        savingHearts.current.delete(providerId);
        flip(!saving);
        throw error;
      }
      toast(saving ? "Provider saved to your shortlist." : "Provider removed from saved.");
    }, "Could not update your saved providers.", { loadingMessage: saving ? "Saving provider…" : "Updating saved providers…" })
      .finally(() => setSavingIds(ids => { const next = new Set(ids); next.delete(providerId); return next; }));
  }, [client, data, noteChange, profile.id, run, savingIds, toast]);

  const newestFirst = filters.sort === "newest";
  const setNewestFirst = useCallback((on: boolean) => {
    setFilters(current => (current.sort === "newest") === on ? current : { ...current, sort: on ? "newest" : "" });
  }, []);
  const ownServices = useMemo(() => data ? data.services.filter(service => service.providerId === profile.id)
    .sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0)) : [], [data, profile.id]);
  const putOwnService = useCallback((service: MarketService) => {
    noteChange();
    setLoad(current => current.state !== "ready" ? current : { state: "ready", data: { ...current.data,
      services: [service, ...current.data.services.filter(item => item.id !== service.id)] } });
  }, [noteChange]);
  const refresh = useCallback(async (me?: StudentProfile) => {
    if (!client) return false;
    try {
      await read(me);
      return true;
    } catch (error) {
      console.error("Change saved, but account data could not be refreshed.", error);
      toast("Your change was saved. Some details could not refresh; reload to sync them.", "error");
      return false;
    }
  }, [client, read, toast]);
  const setBlocked = useCallback((update: (ids: string[]) => string[]) => {
    noteChange();
    setLoad(current => current.state !== "ready" ? current : { state: "ready", data: { ...current.data, blocked: update(current.data.blocked) } });
  }, [noteChange]);
  const putOwnSchedule = useCallback((schedule: OwnSchedule | null) => {
    noteChange();
    setLoad(current => {
      if (current.state !== "ready") return current;
      const scheduled = new Map(current.data.scheduled);
      if (schedule?.is_published) scheduled.set(profile.id, schedule.timezone); else scheduled.delete(profile.id);
      return { state: "ready", data: { ...current.data, ownSchedule: schedule, scheduled } };
    });
  }, [noteChange, profile.id]);
  const ownPortfolio = data?.ownPortfolio ?? NO_PORTFOLIO;
  const setOwnPortfolio = useCallback((update: (items: PortfolioItem[]) => PortfolioItem[]) => {
    noteChange();
    setLoad(current => current.state !== "ready" ? current : { state: "ready", data: { ...current.data, ownPortfolio: update(current.data.ownPortfolio) } });
  }, [noteChange]);
  const [profileTarget, setProfileTarget] = useState<{ providerId: string; serviceId?: string } | null>(null);
  const openProfile = useCallback((providerId: string, serviceId?: string) => setProfileTarget({ providerId, serviceId }), []);
  const closeProfile = useCallback(() => setProfileTarget(null), []);
  const providerServices = useCallback((providerId: string) =>
    (data?.services || []).filter(service => service.providerId === providerId && service.active), [data]);
  const savedCount = data ? entries.filter(provider => saved.includes(provider.id) && !data.blocked.includes(provider.id)).length : 0;
  const retry = useCallback(() => setAttempt(count => count + 1), []);
  const blocked = data?.blocked ?? EMPTY;
  const value = useMemo<MarketplaceValue>(() => ({
    load, retry, entries, saved, savingIds, toggleSaved, savedCount, reviewSummary, client, campus, blocked,
    ownServices, putOwnService, refresh, setBlocked, putOwnSchedule, ownPortfolio, setOwnPortfolio,
    profileTarget, openProfile, closeProfile, providerServices,
  }), [load, retry, entries, saved, savingIds, toggleSaved, savedCount, reviewSummary, client, campus, blocked,
    ownServices, putOwnService, refresh, setBlocked, putOwnSchedule, ownPortfolio, setOwnPortfolio,
    profileTarget, openProfile, closeProfile, providerServices]);
  const discovery = useMemo<DiscoveryValue>(() => ({
    query, setQuery, category, setCategory, filters, setFilters, restored, results, suggestions, newestFirst, setNewestFirst,
    visible: () => results("marketplace"), recent: () => results("recent"), savedList: () => results("saved"),
  }), [query, category, setCategory, filters, restored, results, suggestions, newestFirst, setNewestFirst]);
  return <MarketplaceContext.Provider value={value}><DiscoveryContext.Provider value={discovery}>{children}</DiscoveryContext.Provider></MarketplaceContext.Provider>;
}
