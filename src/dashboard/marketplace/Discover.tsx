// Discover: search, categories, filters, featured and recent services.
// Markup generated from index.html (#view-home); behaviour from user.js
// (renderMarketplace, search handlers) and marketplace-growth.js (filters).
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { featuredOnlineRequests } from "../../lib/marketplace-growth-utils";
import { useAccount } from "../account/state";
import { ActivityCounts } from "../activity/Activity";
import { record } from "../bookings/journey";
import { useDashboard } from "../Dashboard";
import { initialsFor } from "../initials";
import type { EditorClient } from "../provider/ServiceEditor";
import { FeaturedRequestCard } from "../requests/Requests";
import { useRequests } from "../requests/state";
import { saveDiscovery } from "./discovery";
import { CategoryModal, CategoryStrip, GridState, ProviderCard, SearchSuggestions } from "./parts";
import { emptyFilters, useDiscovery, useMarketplace } from "./state";

export function Discover() {
  const { profile, navigate, page } = useDashboard();
  const market = { ...useMarketplace(), ...useDiscovery() };
  const { load, query, setQuery, category, newestFirst, setNewestFirst, filters, setFilters, restored } = market;
  const client = market.client as unknown as EditorClient | null;
  const { requests, post } = useRequests();
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(restored?.expanded ?? false);
  const searchInput = useRef<HTMLInputElement>(null);
  const suggestionsBox = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const categoryDialog = useRef<HTMLDialogElement>(null);
  const search = query.trim();
  const visible = market.visible();
  const recent = market.recent();
  // Up to two online requests join the services until the student narrows the list.
  const { min, max, delivery, verified, scheduled, sort } = filters;
  const featured = search || category !== "All" || newestFirst || min || max || delivery || verified || scheduled || sort ? []
    : featuredOnlineRequests(requests, { campus: profile.university, ownId: profile.id, blocked: market.blocked });
  const serviceCount = `${visible.length} ${visible.length === 1 ? "service" : "services"}`;
  const shortcut = typeof navigator !== "undefined" && navigator.platform?.toLowerCase().includes("mac") ? "⌘ K" : "Ctrl K";
  const { openSafety, createService } = useAccount();
  const go = (target: string) => (event: MouseEvent) => { event.preventDefault(); navigate(target, { focusHeading: true }); };

  useBodyClass("search-open", searchOpen);
  // Ctrl/⌘ K focuses search from any section; Escape and outside clicks close suggestions.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (page !== "home") navigate("home");
        searchInput.current?.focus();
      }
      if (event.key === "Escape" && document.body.classList.contains("search-open")) setSearchOpen(false);
    };
    const onClick = (event: globalThis.MouseEvent) => {
      if (!(event.target as Element).closest?.(".discover-search")) setSearchOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("click", onClick); };
  }, [page, navigate]);

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query) changeQuery("");
      else event.currentTarget.blur();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const items = [...(suggestionsBox.current?.querySelectorAll<HTMLElement>("[data-search-suggestion]") ?? [])];
      if (!items.length) return;
      event.preventDefault();
      items[event.key === "ArrowDown" ? 0 : items.length - 1].focus();
    }
  }
  // Typing from another section returns to Discover shortly after.
  const jumpTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(jumpTimer.current), []);
  function changeQuery(value: string) {
    setQuery(value);
    window.clearTimeout(jumpTimer.current);
    if (value.trim()) jumpTimer.current = window.setTimeout(() => { if (page !== "home") navigate("home"); }, 180);
  }
  // The list stays open while focus is in the box, the clear button or the list.
  function onSearchBlur() {
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active === searchInput.current || active?.id === "search-clear" || suggestionsBox.current?.contains(active)) return;
      setSearchOpen(false);
    }, 0);
  }
  function submitSearch() {
    setSearchOpen(false);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function pickSuggestion(term: string) {
    changeQuery(term);
    searchInput.current?.focus();
  }
  function viewAllRecent() {
    setNewestFirst(true);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start" });
  }
  // Searching or choosing a category leaves "Recently added".
  // A restored search keeps its restored sort order.
  const narrowed = useRef({ search, category });
  useEffect(() => {
    if (narrowed.current.search === search && narrowed.current.category === category) return;
    narrowed.current = { search, category };
    if (search || category !== "All") setNewestFirst(false);
  }, [search, category, setNewestFirst]);
  useEffect(() => { saveDiscovery(profile.id, { query, category, filters, expanded: filtersOpen }); }, [profile.id, query, category, filters, filtersOpen]);
  useEffect(() => record(client, "discover"), [client]);
  useEffect(() => {
    if (!search) return;
    const timer = window.setTimeout(() => record(client, "search"), 700);
    return () => window.clearTimeout(timer);
  }, [client, search]);

  const grid = load.state !== "ready" ? <GridState /> : visible.length || featured.length
    ? <>{visible.map(provider => <ProviderCard key={`${provider.id}:${provider.serviceId}`} provider={provider} />)}{featured.map(item => <FeaturedRequestCard key={item.id} item={item} />)}</>
    : <div className="empty-card"><span aria-hidden="true">⌕</span><strong>No services found</strong><small>Try another skill or browse all categories.</small><button className="button button-outline" type="button" data-clear-search onClick={() => { setQuery(""); market.setCategory("All"); setFilters(emptyFilters); }}>Explore services</button></div>;
  const recentGrid = load.state !== "ready" ? null : recent.length
    ? recent.map(provider => <ProviderCard key={`${provider.id}:${provider.serviceId}`} provider={provider} />)
    : <p className="recent-empty">No recently published services to show yet.</p>;

  return (
    <>
      <div className="discover-intro discover-welcome">
        <skillflex-illustration name="onboarding" className="dashboard-welcome-illustration"><img src="/assets/illustrations/storyset/onboarding.svg" width="500" height="500" alt="" loading="lazy" /></skillflex-illustration>
        <p className="eyebrow" hidden><span className="demo-pill" hidden>Student marketplace</span><time id="marketplace-date" hidden></time></p>
        <h1>Find Skills &amp; Services<br />from <span>Students Like You</span></h1>
        <p>Get help, collaborate, and make campus life easier.</p>
        <div className="discover-search">
          <label className="search-box"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg><input ref={searchInput} id="global-search" type="search" value={query} onChange={event => { changeQuery(event.target.value); setSearchOpen(true); }} onFocus={() => setSearchOpen(true)} onBlur={onSearchBlur} onKeyDown={onSearchKeyDown} placeholder="Search for services (e.g., tutoring, design, editing...)" aria-label="Search services, skills, or providers" aria-describedby="search-status" aria-controls="search-suggestions" aria-expanded={searchOpen} /><button className="search-clear" id="search-clear" type="button" aria-label="Clear search" title="Clear search" hidden={!query} onClick={() => { changeQuery(""); searchInput.current?.focus(); }}>&times;</button><kbd>{shortcut}</kbd></label><button type="button" className="button marketplace-search-submit" id="marketplace-search-submit" onClick={submitSearch}>Search</button>
          <SearchSuggestions open={searchOpen} container={suggestionsBox} onPick={pickSuggestion} onEscape={() => { searchInput.current?.focus(); searchInput.current?.blur(); }} />
        </div>
      </div>
      <div className="discovery-layout"><div className="discovery-main">
      <div className="marketplace-category-controls">
        <button className={filtersOpen ? "marketplace-filter-trigger is-active" : "marketplace-filter-trigger"} id="marketplace-filter-trigger" type="button" aria-label={`${filtersOpen ? "Hide" : "Show"} service filters`} title={`${filtersOpen ? "Hide" : "Show"} service filters`} aria-expanded={filtersOpen} aria-controls="marketplace-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10m-7 5h4" /><circle cx="8" cy="7" r="1.5" /><circle cx="15" cy="12" r="1.5" /><circle cx="12" cy="17" r="1.5" /></svg>
        </button>
        <div className="category-strip" id="category-strip" aria-label="Filter by service category"><CategoryStrip dialog={categoryDialog} /></div>
      </div>
      <form className="marketplace-tools" id="marketplace-filters" aria-label="Filter services" hidden={!filtersOpen} onSubmit={event => event.preventDefault()}>
        <label>Min price (GH&#8373;)<input name="min" value={min} onChange={event => setFilters({ ...filters, min: event.target.value })} type="number" min="0" step="1" placeholder="Any" /></label>
        <label>Max price (GH&#8373;)<input name="max" value={max} onChange={event => setFilters({ ...filters, max: event.target.value })} type="number" min="0" step="1" placeholder="Any" /></label>
        <label>Delivery<select name="delivery" value={delivery} onChange={event => setFilters({ ...filters, delivery: event.target.value })}><option value="">Any delivery</option><option value="online">Online</option><option value="in_person">In person</option></select></label>
        <label>Sort by<select name="sort" value={sort} onChange={event => setFilters({ ...filters, sort: event.target.value })}><option value="">Best match</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option><option value="rating">Highest rated</option><option value="newest">Newest first</option></select></label>
        <label className="filter-toggle"><input name="verified" type="checkbox" checked={verified} onChange={event => setFilters({ ...filters, verified: event.target.checked })} /> Campus verified</label>
        <label className="filter-toggle"><input name="scheduled" type="checkbox" checked={scheduled} onChange={event => setFilters({ ...filters, scheduled: event.target.checked })} /> Published hours</label>
        <button className="subtle-button" type="button" data-clear-filters onClick={() => setFilters(emptyFilters)}>Clear filters</button>
      </form>
      <div className="marketplace-heading"><div><h2 id="marketplace-heading" tabIndex={-1} ref={heading}>{search ? "Search results" : newestFirst ? "Recently Added" : category === "All" ? "Featured Services" : category}</h2><p id="marketplace-description">{search || category !== "All" ? "Find the right student for what you need." : newestFirst ? "Newest listings first. Services without publication dates appear last." : featured.length ? "Popular services and online requests from students on your campus." : "Popular services from talented students on your campus."}</p></div><span id="marketplace-result-count" aria-live="polite">{featured.length ? `${serviceCount} · ${featured.length} online ${featured.length === 1 ? "request" : "requests"}` : serviceCount}</span></div>
      <p className="search-status" id="search-status" aria-live="polite" hidden={!search}>{search ? `${visible.length} ${visible.length === 1 ? "service" : "services"} found for “${search}”. Related skills and common typos are included.` : ""}</p>
      <div className="discovery-resume" id="discovery-resume" role="status" hidden={!restored}>{restored && "Your search and filters were restored for this tab."}</div>
      <div className="marketplace-grid" id="marketplace-grid">{grid}</div>
      <section className="recent-services" id="recent-services" aria-labelledby="recent-heading"><div className="marketplace-heading"><div><h2 id="recent-heading">Recently added</h2><p>New services from students around campus.</p></div><button className="subtle-button" type="button" id="recent-view-all" onClick={viewAllRecent}>View all</button></div><div className="marketplace-grid" id="recent-grid">{recentGrid}</div></section>
      <aside className="request-board-entry"><div><h2>Need help finding a service?</h2><p>Post your task and let students on your campus offer to help.</p></div><button className="button button-primary" type="button" data-new-request onClick={post}>Post what you need</button></aside>
      <section className="safety-note"><span className="safety-note-icon">✓</span><span><strong>Made for students. Built around trust.</strong><small>See campus badges, keep booking records, and report or block when needed. <button type="button" data-open="safety-modal" onClick={openSafety}>Read our safety tips</button></small></span></section>
      </div><aside className="marketplace-activity" aria-label="My activity">
        <section className="welcome-card"><span className="activity-avatar" data-activity-avatar aria-hidden="true">{initialsFor(profile.name || "Student")}</span><p className="eyebrow">Your campus, connected</p><h2>Welcome back, <span data-student-name>{profile.name?.trim().split(/\s+/)[0] || "student"}</span></h2><p>Discover services, book help, or offer your own skills.</p><span className="activity-campus" data-student-campus>{profile.university || "Campus not set"}</span></section>
        <section className="activity-card"><div className="activity-card-heading"><h2>Your activity</h2><a href="#activity" data-page-link="activity" onClick={go("activity")} aria-label="View all activity"></a></div><ActivityCounts /></section>
        <section className="offer-skill-card"><span className="offer-icon" aria-hidden="true">&#10023;</span><h2>Offer Your Skill</h2><p>Turn what you're good at into opportunities for other students.</p><button type="button" className="button" data-open="service-modal" onClick={createService}>Create a Service</button></section>
      </aside></div>
      <CategoryModal dialog={categoryDialog} />
    </>
  );
}

function useBodyClass(name: string, on: boolean) {
  useEffect(() => {
    document.body.classList.toggle(name, on);
    return () => document.body.classList.remove(name);
  }, [name, on]);
}
