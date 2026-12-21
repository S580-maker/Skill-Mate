// "My listings": the provider summary, profile card and the student's own
// services with Edit and Pause/Activate. Ported from renderListings, the
// provider part of renderAll and the #listing-list handler in user.js, and
// the #view-provider markup in index.html.
import { useEffect, useRef, useState } from "react";
import { useAccount } from "../account/state";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { initialsFor } from "../initials";
import { getCategoryIcon } from "../marketplace/catalog";
import type { MarketService } from "../marketplace/data";
import { useBookings } from "../bookings/state";
import { coverUrl, currency, detailLabel, GridState, priceLabel } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import { Availability } from "./Availability";
import { Portfolio } from "./Portfolio";
import { ServiceEditor, type OwnListing, type ServiceEditorHandle } from "./ServiceEditor";

function ProfileAvatar({ name, avatarUrl }: { name: string; avatarUrl: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="profile-avatar profile-avatar-large">
      {avatarUrl && !failed
        ? <img src={avatarUrl} alt="" width={48} height={48} loading="lazy" decoding="async" onError={() => setFailed(true)} />
        : initialsFor(name)}
    </div>
  );
}

function ListingCard({ service, toggling, onEdit, onToggle }: { service: OwnListing; toggling: boolean; onEdit(): void; onToggle(): void }) {
  const { client } = useMarketplace();
  const cover = coverUrl(client, service.coverImagePath);
  return (
    <article className="listing-card">
      {cover ? <img className="service-list-cover" src={cover} alt="" loading="lazy" /> : <span className="service-list-icon">{getCategoryIcon(service.category)}</span>}
      <div className="listing-copy">
        <div className="listing-title"><strong>{service.title}</strong>
          <span className={`listing-status ${service.active ? "listing-active" : "listing-paused"}`}>{service.pending ? "Saving..." : service.active ? "Active" : "Paused"}</span></div>
        <small>{service.category} {service.groups ? "· Open to groups" : ""}</small>
        <p>{service.description}</p>
        <small>{detailLabel(service)}</small>
      </div>
      <strong className="listing-price">{priceLabel(service)}</strong>
      <div className="listing-actions">
        <button className="button button-small button-outline" type="button" data-edit-service={service.id} disabled={service.pending} onClick={onEdit}>Edit</button>
        <button className="subtle-button" type="button" data-toggle-service={service.id} disabled={service.pending || toggling} aria-busy={toggling || undefined} onClick={onToggle}>{service.active ? "Pause" : "Activate"}</button>
      </div>
    </article>
  );
}

export function MyListings() {
  const { profile } = useDashboard();
  const { load, client, ownServices, putOwnService, refresh } = useMarketplace();
  const { run, showToast } = useActions();
  const { editProfile, serviceRequests } = useAccount();
  const editor = useRef<ServiceEditorHandle>(null);
  // Another section asked for a new listing: open the editor once the data is here.
  const handledRequests = useRef(serviceRequests);
  useEffect(() => {
    if (load.state !== "ready" || handledRequests.current === serviceRequests) return;
    handledRequests.current = serviceRequests;
    editor.current?.open();
  }, [load.state, serviceRequests]);
  // Optimistic copies of listings that are being saved, by id.
  const [pending, setPending] = useState<Record<string, OwnListing>>({});
  const [toggling, setToggling] = useState<Set<string>>(new Set());

  const listings: OwnListing[] = [
    ...Object.values(pending).filter(item => !ownServices.some(service => service.id === item.id)),
    ...ownServices.map(service => pending[service.id] || service),
  ];
  const onSaved = (item: OwnListing | null, id: string) => setPending(current => {
    const next = { ...current };
    if (item) next[id] = item; else delete next[id];
    return next;
  });

  const toggle = (service: MarketService) => {
    if (!client || toggling.has(service.id) || pending[service.id]) return;
    const active = !service.active;
    setToggling(ids => new Set(ids).add(service.id));
    void run(async () => {
      putOwnService({ ...service, active });
      try {
        const { data, error } = await client.from("services").update({ is_active: active })
          .eq("id", service.id).eq("provider_id", profile.id).select("id");
        if (error) throw error;
        if (!data?.length) {
          throw Object.assign(new Error("This service could not be updated. Refresh and try again."), {
            userMessage: "This service could not be updated. Refresh and try again.",
          });
        }
      } catch (error) {
        putOwnService(service);
        throw error;
      }
      showToast(active ? "Service is active." : "Service paused. It won’t appear in search.");
      await refresh();
    }, "Could not update this service.").finally(() => setToggling(ids => { const next = new Set(ids); next.delete(service.id); return next; }));
  };

  const data = load.state === "ready" ? load.data : null;
  const ownReviews = data ? data.reviews.filter(review => review.providerId === profile.id) : [];
  const rating = ownReviews.length ? (ownReviews.reduce((sum, review) => sum + Number(review.rating), 0) / ownReviews.length).toFixed(1) : "New";
  const bookings = useBookings();
  const month = new Date().toISOString().slice(0, 7);
  const requestCount = bookings.bookings.filter(booking => bookings.isOwn(booking) && booking.status === "Pending" && !booking.providerAcceptedAt).length;
  // Paid, customer-verified work this month, as the legacy summary counted it.
  const monthEarnings = bookings.bookings.filter(booking => bookings.isOwn(booking) && booking.status === "Completed" && booking.paymentStatus === "paid"
    && booking.providerEarningsStatus === "eligible_for_payout" && booking.date.slice(0, 7) === month)
    .reduce((sum, booking) => sum + booking.paymentServiceAmountMinor / 100, 0);
  const tags = [...new Set(ownServices.map(service => service.category))].slice(0, 3);
  const add = () => editor.current?.open();

  return (
    <>
      <div className="view-heading"><div><p className="eyebrow">Your skills, your business</p><h1>My listings</h1><p>Manage the work you offer to your campus community.</p></div>
        <button className="button button-primary" type="button" data-open="service-modal" disabled={!data} onClick={add}>＋ Add a service</button></div>
      <div className="provider-summary">
        <div className="provider-stat"><span>Active listings</span><strong id="active-listings-count">{ownServices.filter(service => service.active).length}</strong><small>Services visible to students</small></div>
        <div className="provider-stat"><span>Active requests</span><strong id="provider-request-count">{bookings.load.state === "ready" ? requestCount : "—"}</strong><small>Bookings to review</small></div>
        <div className="provider-stat"><span>Your rating</span><strong>{rating} ★</strong><small>From {ownReviews.length} student reviews</small></div>
        <div className="provider-stat"><span>This month</span><strong id="provider-earnings">{bookings.load.state === "ready" ? currency(monthEarnings) : "—"}</strong><small>Completed bookings</small></div>
      </div>
      <article className="panel provider-profile-panel">
        <div className="provider-profile-main"><ProfileAvatar name={profile.name} avatarUrl={profile.avatarUrl} />
          <div><span className={`verified-pill${profile.verified ? " is-verified" : ""}`}>{profile.verified ? "✓ Campus verified" : "Campus verification pending"}</span>
            <h2>{profile.name}</h2><p>{profile.bio || "Student service provider"} · {profile.university || "Campus not set"}</p>
            <div className="profile-tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div></div></div>
        <button className="button button-outline" type="button" data-open="profile-modal" onClick={editProfile}>Edit profile</button>
      </article>
      <Availability />
      <div className="section-heading"><div><h2>Your listings</h2><p>Update your services and availability.</p></div></div>
      <div className="listing-list" id="listing-list">
        {!data ? <GridState /> : listings.length
          ? listings.map(service => <ListingCard key={service.id} service={service} toggling={toggling.has(service.id)}
            onEdit={() => editor.current?.open(service)} onToggle={() => toggle(service)} />)
          : <div className="empty-card"><strong>Your first service starts here</strong><small>List a skill to help students find and book you.</small>
            <button className="button button-primary button-small" type="button" data-open="service-modal" onClick={add}>Add a service</button></div>}
      </div>
      <Portfolio />
      <ServiceEditor ref={editor} onSaved={onSaved} />
    </>
  );
}
