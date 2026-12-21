// "Campus requests": the board, the student's own posts and their replies.
// Ported from renderBoard in marketplace-growth.js.
import { useState } from "react";
import { useDashboard } from "../Dashboard";
import { currency, GridState } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import { isOpen, untilLabel, type CampusRequest } from "./data";
import { useRequests, type BoardView } from "./state";

const budgetLabel = (item: CampusRequest) => item.budget ? `Budget ${currency(item.budget)}` : "Budget to discuss";

function OfferButton({ item }: { item: CampusRequest }) {
  const { profile } = useDashboard();
  const { replies, reply } = useRequests();
  const responded = replies.some(entry => entry.request_id === item.id && entry.responder_id === profile.id);
  return <button className="button button-primary button-small" type="button" data-reply-request={item.id} disabled={responded} onClick={() => reply(item.id)}>{responded ? "Response sent" : "Offer to help"}</button>;
}

// An online request shown among the services on Discover.
export function FeaturedRequestCard({ item }: { item: CampusRequest }) {
  return (
    <article className="request-card featured-request-card"><span className="featured-request-badge">Online request</span><small>{item.category} · {item.campus}</small><h2>{item.title}</h2><p>{item.description}</p>
      <div className="request-meta"><span>{budgetLabel(item)}</span><span>{item.delivery_method === "both" ? "Online or in person" : "Online"}</span><span>{untilLabel(item)}</span></div>
      <small>Posted by {item.requester_name || "a student"}</small><div className="request-actions"><OfferButton item={item} /></div></article>
  );
}

function RequestCard({ item }: { item: CampusRequest }) {
  const { profile } = useDashboard();
  const { replies, report, close, message } = useRequests();
  const [busy, setBusy] = useState(false);
  const own = item.requester_id === profile.id;
  const open = isOpen(item);
  const shown = replies.filter(reply => reply.request_id === item.id && (own || reply.responder_id === profile.id));
  const wait = (work: Promise<void>) => { setBusy(true); void work.finally(() => setBusy(false)); };
  return (
    <article className="request-card"><small>{item.category} · {item.campus}</small><h2>{item.title}</h2><p>{item.description}</p>
      <div className="request-meta"><span>{budgetLabel(item)}</span><span>{item.delivery_method === "online" ? "Online" : item.delivery_method === "in_person" ? "In person" : "Either"}</span><span>{open ? untilLabel(item) : item.status === "removed" ? "Removed" : item.status === "closed" ? "Closed" : "Expired"}</span></div>
      <small>Posted by {own ? "you" : item.requester_name || "a student"}</small>
      <div className="request-actions">{open && (own
        ? <button className="button button-outline button-small" type="button" data-close-request={item.id} disabled={busy} onClick={() => wait(close(item.id))}>Close request</button>
        : <><OfferButton item={item} /><button className="subtle-button" type="button" data-report-request={item.id} onClick={() => report(item.id)}>Report</button></>)}</div>
      {shown.map(reply => (
        <div className="request-response" key={reply.id}><strong>{own ? reply.responder_name || "Student" : "Your response"}</strong><p>{reply.message}</p><small>{reply.price ? `Suggested price: ${currency(reply.price)}` : "Price to discuss"}</small>
          {own && <button className="subtle-button" type="button" data-request-chat={item.id} disabled={busy} onClick={() => wait(message(reply))}>Message student</button>}</div>))}
    </article>
  );
}

export function Requests() {
  const { profile } = useDashboard();
  const { blocked } = useMarketplace();
  const { load, refreshing, refreshFailed, requests, replies, view, setView, hasMore, loadMore, refresh, post } = useRequests();
  const visible = requests.filter(item => view === "mine" ? item.requester_id === profile.id
    : view === "responses" ? replies.some(reply => reply.request_id === item.id && reply.responder_id === profile.id)
      : isOpen(item) && item.campus === profile.university && !blocked.includes(item.requester_id));
  return (
    <>
      <div className="view-heading"><div><p className="eyebrow">Help starts here</p><h1>Campus requests</h1><p>Tell your campus what you need, or offer your skills to another student.</p></div><button className="button button-primary" id="request-post-open" type="button" onClick={post}>Post a request</button></div>
      <div className="request-board-toolbar"><label>Show<select id="request-board-filter" value={view} onChange={event => setView(event.target.value as BoardView)}><option value="campus">Open requests on my campus</option><option value="mine">My requests</option><option value="responses">Requests I replied to</option></select></label><button className="subtle-button" id="request-board-refresh" type="button" disabled={refreshing} onClick={() => void refresh()}>Refresh</button></div>
      <p className="growth-feedback" id="request-board-feedback" role="status" aria-live="polite" data-state={refreshFailed ? "error" : "info"}>{refreshing ? "Loading campus requests…" : refreshFailed ? "Campus requests could not load. Try Refresh in a moment."
        : "Requests expire at the end of their chosen day in Ghana time. Keep personal and payment details out of public posts."}</p>
      <div className="request-board-grid" id="request-board-grid">
        {load.state !== "ready" ? <GridState variant="requests" load={load} retry={() => void refresh()} />
          : visible.length ? visible.map(item => <RequestCard key={item.id} item={item} />)
            : <div className="empty-card"><strong>No requests here yet</strong><small>Need help? Post a clear task with your deadline and budget so students know how to help.</small><button className="button button-primary" type="button" data-new-request onClick={post}>Post a request</button></div>}
        {load.state === "ready" && hasMore && <button className="button button-outline" type="button" data-more-requests disabled={refreshing} onClick={loadMore}>Load more requests</button>}
      </div>
    </>
  );
}
