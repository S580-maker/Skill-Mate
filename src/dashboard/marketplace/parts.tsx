// Marketplace building blocks: provider card, category chips and icons,
// search suggestions, and the loading and failure states of a grid.
// Ported from renderMarketplace, renderServiceCategories and
// renderSearchSuggestions in user.js.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { popularCategories, safeImageUrl } from "../../lib/marketplace-utils";
import { deliveryLabels } from "../../lib/service-form-utils";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { categoryOutlinePaths, getCategoryIcon, serviceCategories } from "./catalog";
import { useBookingRequest } from "../bookings/BookingRequest";
import { useMessages } from "../messages/state";
import type { MarketplaceClient } from "./data";
import type { Entry } from "./state";
import { useMarketplace } from "./state";

export function currency(amount: number | string): string {
  return `GH₵ ${Number(amount).toLocaleString("en-GH")}`;
}

export function priceLabel(service: Pick<Entry, "priceType" | "minimumPrice" | "price">): string {
  if (service.priceType === "range" && service.minimumPrice !== null
      && service.minimumPrice !== undefined && service.minimumPrice !== ""
      && Number.isFinite(Number(service.minimumPrice))) {
    return `${currency(service.minimumPrice)}–${currency(service.price)}`;
  }
  return currency(service.price);
}

export function detailLabel(service: Pick<Entry, "deliveryMethod" | "estimatedDelivery">): string {
  return [deliveryLabels[service.deliveryMethod || ""], service.estimatedDelivery].filter(Boolean).join(" · ");
}

const COVER_PATH = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

// Public URL of a stored service cover. Only paths the app itself writes
// (<user id>/<uuid>.<ext>) are turned into URLs. From serviceCoverUrl in user.js.
export function coverUrl(client: MarketplaceClient | null, path: string | null | undefined): string {
  return client && path && COVER_PATH.test(path) ? client.storage.from("service-covers").getPublicUrl(path).data.publicUrl : "";
}

function CategoryIcon({ category }: { category: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: categoryOutlinePaths(category) }} />;
}

export function Avatar({ provider }: { provider: Entry }) {
  const image = safeImageUrl(provider.avatarUrl);
  const [failed, setFailed] = useState(false);
  return (
    <span className={`provider-avatar avatar-${provider.color}${provider.verified ? " is-verified" : ""}`}>
      <span>{provider.initials}</span>
      {image && !failed && <img src={image} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />}
    </span>
  );
}

// Buttons for messages open features that move to
// React in later steps; until then they explain that in a toast.
function useLaterFeature() {
  const { showToast } = useActions();
  return () => showToast("This opens in a later step of the React dashboard.");
}

export function ProviderCard({ provider }: { provider: Entry }) {
  const { profile } = useDashboard();
  const { client, saved, savingIds, toggleSaved, reviewSummary, openProfile } = useMarketplace();
  const later = useLaterFeature();
  const showProfile = () => openProfile(provider.id, provider.serviceId);
  const { openBooking } = useBookingRequest();
  const { openWith } = useMessages();
  const [coverFailed, setCoverFailed] = useState(false);
  const own = provider.id === profile.id;
  const isSaved = saved.includes(provider.id);
  const saving = savingIds.has(provider.id);
  const cover = coverUrl(client, provider.coverImagePath);
  const image = safeImageUrl(cover || provider.portfolio.find(item => item.image)?.image);
  const reviews = reviewSummary(provider);
  const detail = detailLabel(provider);
  return (
    <article className="provider-card">
      <div className={`provider-card-cover cover-${provider.color}`}>
        <button type="button" className="listing-cover-button" aria-label={`View ${provider.service} details`} onClick={showProfile}>
          <span className="cover-fallback"><span aria-hidden="true"><CategoryIcon category={provider.category} /></span><strong>{provider.category}</strong><small>Student service</small></span>
          {image && !coverFailed && <img className="service-marketplace-cover" src={image} alt="" loading="lazy" decoding="async" onError={() => setCoverFailed(true)} />}
        </button>
        {own
          ? <span className="own-listing-label">Your listing</span>
          : <button className={`save-button${isSaved ? " is-saved" : ""}${saving ? " is-saving" : ""}`} type="button" aria-pressed={isSaved} disabled={saving} aria-busy={saving || undefined}
              aria-label={saving ? "Saving provider" : isSaved ? "Remove saved provider" : "Save provider"} onClick={() => toggleSaved(provider.id)}>{isSaved ? "♥" : "♡"}</button>}
      </div>
      <div className="provider-card-body">
        <div className="listing-category-row"><p className="service-category">{provider.category}</p><span className={reviews.count ? "rating" : "rating is-new"}>{reviews.count ? <>★ {reviews.rating}<small> ({reviews.count})</small></> : "New provider"}</span></div>
        <h3><button type="button" onClick={showProfile}>{provider.service}</button></h3><p className="provider-description">{provider.description}</p>
        <div className="provider-card-person"><button className="provider-profile-trigger" type="button" aria-label={`View ${provider.name}’s provider profile`} onClick={showProfile}><Avatar provider={provider} /></button><span><strong>{provider.name}</strong><small>{provider.verified && <><i className="verified-dot">✓</i> Campus verified · </>}{provider.campus}</small></span></div>
        {detail && <p className="service-delivery-label">{detail}</p>}
        <div className="provider-card-footer"><span className="price"><small>Price</small>{priceLabel(provider)}</span>
          {own ? <span className="own-listing-label">Your listing</span> : <span className="card-actions">
            <button type="button" className="icon-button card-message" aria-label={`Message ${provider.name}`} onClick={() => void openWith(provider.id, provider.name)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-12 7.7L3 21l1.8-6A8.5 8.5 0 1 1 21 11.5Z" /><path d="M8 11h8" /></svg></button>
            <button type="button" className="button button-small button-primary" onClick={() => openBooking(provider.id, provider.serviceId)}>{provider.priceType === "range" ? "Request a quote" : "Request booking"}</button>
          </span>}
        </div>
      </div>
    </article>
  );
}

function CategoryChip({ category }: { category: string }) {
  const { category: current, setCategory } = useMarketplace();
  return (
    <button className={`category-chip ${category === current ? "selected" : ""}`} data-category={category} type="button" aria-pressed={category === current}
      onClick={event => {
        const fromDialog = event.currentTarget.closest("dialog");
        // Commit first so the strip shows the new category, then close: closing
        // returns focus to "More", which moves on to the category's chip if it has one.
        flushSync(() => setCategory(category));
        if (fromDialog) {
          fromDialog.close();
          document.querySelector<HTMLElement>(`.category-strip [data-category="${CSS.escape(category)}"]`)?.focus({ preventScroll: true });
        }
      }}>
      <CategoryIcon category={category} /> <span>{category === "All" ? "All Services" : category}</span>
    </button>
  );
}

export function CategoryStrip({ dialog }: { dialog: React.RefObject<HTMLDialogElement | null> }) {
  const { category } = useMarketplace();
  const popular = popularCategories.includes(category);
  return (
    <>
      {popularCategories.map(item => <CategoryChip key={item} category={item} />)}
      <button className={`category-chip more-categories ${popular ? "" : "selected"}`} type="button" aria-haspopup="dialog" aria-controls="category-modal"
        onClick={() => dialog.current?.showModal()}>{popular ? "More" : category} <span aria-hidden="true">＋</span></button>
    </>
  );
}

export function CategoryModal({ dialog }: { dialog: React.RefObject<HTMLDialogElement | null> }) {
  return (
    <dialog ref={dialog} className="app-modal category-modal" id="category-modal" aria-labelledby="category-modal-title"
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="modal-frame">
        <button className="modal-close" type="button" aria-label="Close categories" onClick={() => dialog.current?.close()}>×</button>
        <p className="eyebrow">Find your kind of help</p><h2 id="category-modal-title">All categories</h2>
        <div id="all-categories" className="all-categories">{["All", ...serviceCategories].map(item => <CategoryChip key={item} category={item} />)}</div>
      </div>
    </dialog>
  );
}

const popularSearches = ["Laptop help", "Braids", "Tutoring", "Design", "Lunch"];

export function SearchSuggestions({ open, onPick, onEscape, container }: {
  open: boolean; onPick(term: string): void; onEscape(): void; container: React.RefObject<HTMLDivElement | null>;
}) {
  const { query, suggestions } = useMarketplace();
  const search = query.trim();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-search-suggestion]")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      onEscape();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  };
  const pick = (term: string) => ({
    "data-search-suggestion": term,
    // Keep focus in the search box while choosing with a pointer.
    onPointerDown: (event: React.PointerEvent) => event.preventDefault(),
    onClick: () => onPick(term),
  });
  let content = null;
  if (open && !search) {
    content = <><p className="search-suggestions-heading">Popular searches</p><div className="search-popular-list">{popularSearches.map(term => <button key={term} className="search-popular" type="button" {...pick(term)}>{term}</button>)}</div><p className="search-suggestions-hint">Search services, skills, or a provider name</p></>;
  } else if (open && search.replace(/\s/g, "").length < 2) {
    content = <p className="search-suggestions-empty">Type at least 2 letters to find a service.</p>;
  } else if (open) {
    const matches = suggestions();
    content = matches.length
      ? <><p className="search-suggestions-heading">{matches.length} matching {matches.length === 1 ? "service" : "services"}</p>{matches.map(provider => (
        <button key={`${provider.id}:${provider.serviceId}`} className="search-suggestion" type="button" {...pick(provider.service)}>
          <span className="search-suggestion-icon" aria-hidden="true">{getCategoryIcon(provider.category)}</span>
          <span className="search-suggestion-copy"><strong>{provider.service}</strong><small>{provider.category} · {provider.name}</small></span>
          <span className="search-suggestion-arrow" aria-hidden="true">↗</span>
        </button>))}</>
      : <p className="search-suggestions-empty">No matching services yet. Try a broader skill or category.</p>;
  }
  return <div ref={container} className="search-suggestions" id="search-suggestions" role="group" aria-label="Search suggestions" hidden={!content} onKeyDown={onKeyDown}>{content}</div>;
}

// Skeleton cards while loading, and the shared failure panel with Retry.
// Loading skeleton or failure (with Retry) for a list. Defaults to the
// marketplace data; other features pass their own load state and retry.
export function GridState({ variant = "cards", load: ownLoad, retry: ownRetry }: { variant?: string; load?: { state: string }; retry?: () => void }) {
  const market = useMarketplace();
  const load = ownLoad ?? market.load;
  const retry = ownRetry ?? market.retry;
  const { env } = useDashboard();
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (load.state === "failed" && failure.current) {
      env.skillflexLoading?.showError(failure.current, {
        title: "We couldn’t load this",
        message: "Your Skill Flex data didn’t load. Check your connection and try again.",
        onRetry: retry,
      });
    }
  }, [load.state, env, retry]);
  if (load.state === "failed") return <div ref={failure} />;
  return <div aria-busy="true" dangerouslySetInnerHTML={{ __html: env.skillflexLoading?.markup?.({ variant, count: 3, label: "Loading your account data" }) ?? "" }} />;
}
