// "Bookings": sent and received bookings with filters, the review reminder,
// the review dialog and checkout. Ported from renderBookingActivity,
// bookingsForActiveFilter, openBookingReview and the review reminder in
// user.js and marketplace-growth.js, and the #view-bookings markup.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { filterBookings } from "../../lib/marketplace-utils";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { useMarketplace } from "../marketplace/state";
import { useMessages } from "../messages/state";
import { useNegotiation } from "../negotiation/state";
import { useBookingRequest } from "./BookingRequest";
import { BookingCard, type CardActions } from "./BookingCard";
import { localDateInputValue, parseLocalAppointment, type Booking } from "./data";
import { PaymentDialog, type PaymentDialogHandle } from "./PaymentDialog";
import { useBookings } from "./state";

type Direction = "made" | "received";
type Filter = "all" | "upcoming" | "requests" | "completed";
const filters: [Filter, string][] = [["all", "All"], ["upcoming", "Upcoming"], ["requests", "Requests"], ["completed", "Completed"]];

export function ReviewDialog({ booking, providerName, onClose }: { booking: Booking | null; providerName: string; onClose(): void }) {
  const { submitReview } = useBookings();
  const dialog = useRef<HTMLDialogElement>(null);
  const [sending, setSending] = useState(false);
  const bookingId = booking?.id;
  useEffect(() => {
    if (!bookingId) return;
    dialog.current?.querySelector("form")?.reset();
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [bookingId]);
  const close = () => { dialog.current?.close(); onClose(); };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!booking || sending) return;
    const form = event.currentTarget;
    const text = (form.elements.namedItem("review-text") as HTMLTextAreaElement).value.trim();
    if (!text) { form.reportValidity(); return; }
    setSending(true);
    const ok = await submitReview(booking, Number((form.elements.namedItem("review-rating") as HTMLSelectElement).value), text);
    setSending(false);
    if (ok) close();
  };
  return (
    <dialog ref={dialog} className="app-modal" id="review-modal" onClose={onClose}>
      <form className="modal-frame" id="review-form" noValidate onSubmit={submit}>
        <button className="modal-close" type="button" aria-label="Close" onClick={close}>×</button>
        <p className="eyebrow">Help students choose well</p><h2>Leave a review</h2>
        <p className="modal-description" id="review-description">Share a fair review of your completed booking with {providerName || "this student"}.</p>
        <label>Your rating<select id="review-rating" name="review-rating" defaultValue="5">
          <option value="5">★★★★★ — Great</option><option value="4">★★★★☆ — Good</option><option value="3">★★★☆☆ — Okay</option>
          <option value="2">★★☆☆☆ — Not great</option><option value="1">★☆☆☆☆ — Poor</option>
        </select></label>
        <label>Share your experience<textarea id="review-text" name="review-text" rows={3} required maxLength={300} placeholder="What should another student know?"></textarea></label>
        <button className="button button-primary modal-submit" type="submit" disabled={sending} aria-busy={sending || undefined}>Post review</button>
      </form>
    </dialog>
  );
}

// Message and Open price chat on booking cards; also used by the earnings list.
export function useChatActions(providerName: (id: string) => string): Pick<CardActions, "message" | "priceChat"> {
  const { navigate } = useDashboard();
  const { showToast } = useActions();
  const { isOwn } = useBookings();
  const { openWith, setActive } = useMessages();
  const { negotiations } = useNegotiation();
  return {
    priceChat: booking => {
      const negotiation = negotiations.find(item => item.id === booking.priceNegotiationId);
      if (!negotiation) { showToast("This price chat is no longer available.", "error"); return; }
      setActive(negotiation.conversationId);
      navigate("messages");
    },
    message: booking => {
      const providerView = isOwn(booking);
      const otherId = providerView ? booking.customerId : booking.providerId;
      if (!otherId) { showToast("The other student for this booking could not be identified.", "error"); return; }
      void openWith(otherId, providerView ? booking.customer || "Student" : providerName(booking.providerId), booking.id);
    },
  };
}

export function MyBookings() {
  const { profile, navigate } = useDashboard();
  const { load: marketLoad } = useMarketplace();
  const bookings = useBookings();
  const [direction, setDirection] = useState<Direction>("made");
  const [filter, setFilter] = useState<Filter>("all");
  const [reviewing, setReviewing] = useState<Booking | null>(null);
  const [dismissedReviews, setDismissedReviews] = useState("");
  const payment = useRef<PaymentDialogHandle>(null);
  const { focused, bookings: allBookings, isOwn } = bookings;
  const handled = useRef<typeof focused>(null);
  useEffect(() => {
    const booking = focused && focused !== handled.current && allBookings.find(item => item.id === focused.id);
    if (!booking) return;
    handled.current = focused;
    setDirection(isOwn(booking) ? "received" : "made");
    setFilter("all");
    window.setTimeout(() => [...document.querySelectorAll<HTMLElement>("#user-booking-list [data-booking-card-id]")]
      .find(card => card.dataset.bookingCardId === booking.id)?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  }, [focused, allBookings, isOwn]);

  const providerName = (id: string) => marketLoad.state === "ready" ? marketLoad.data.providers.find(item => item.id === id)?.name || "" : "";
  const canStartWork = marketLoad.state === "ready" && marketLoad.data.schedulesAvailable;
  const list = filterBookings(bookings.bookings, { direction, filter, ownId: profile.id });
  const allCount = bookings.bookings.filter(booking => bookings.isOwn(booking) === (direction === "received")).length;
  const newRequests = bookings.bookings.filter(booking => bookings.isOwn(booking) && booking.status === "Pending" && !booking.providerAcceptedAt).length;
  const reviewKey = bookings.pendingReviews.map(item => item.id).sort().join(",");
  const [suggesting, setSuggesting] = useState("");
  const { rebook } = useBookingRequest();
  const chatActions = useChatActions(providerName);
  const actions: CardActions = {
    decide: bookings.setStatus, cancelUnpaid: bookings.cancelUnpaid, cancelUnpaidAsCustomer: bookings.cancelUnpaidAsCustomer,
    pay: booking => void payment.current?.open(booking, providerName(booking.providerId)),
    checkPayment: bookings.checkPayment, review: setReviewing,
    suggestTime: booking => setSuggesting(booking.id), respondTime: bookings.respondTime, rebook,
    ...chatActions,
  };

  return (
    <>
      <div className="view-heading"><div><p className="eyebrow">YOUR SKILLMATE ACTIVITY</p><h1>Bookings</h1><p>Manage your bookings and requests.</p></div>
        <button className="button button-primary" type="button" data-page-link="home" onClick={() => navigate("home")}>Find a service</button></div>
      <div className="booking-directions" role="group" aria-label="Booking direction">
        {(["made", "received"] as Direction[]).map(value => <button key={value} className={direction === value ? "active" : undefined} type="button" aria-pressed={direction === value} onClick={() => setDirection(value)}>
          {value === "made" ? "Sent" : <>Received <span className="booking-request-count" aria-label={`${newRequests} new ${newRequests === 1 ? "request" : "requests"}`} hidden={!newRequests}>{newRequests}</span></>}
        </button>)}
      </div>
      <div className="tab-row" id="booking-tabs">
        {filters.map(([value, label]) => <button key={value} className={filter === value ? "tab-button active" : "tab-button"} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {label}{value === "all" && <> <span id="all-booking-count">{allCount}</span></>}
        </button>)}
      </div>
      <aside className="required-review-reminder" id="required-review-reminder" aria-live="polite" hidden={!bookings.pendingReviews.length || dismissedReviews === reviewKey}>
        {bookings.pendingReviews.length > 0 && <>
          <span><strong>How did your completed booking go?</strong><small>Your feedback helps other students. You can book again at any time.</small></span>
          <button className="button button-primary button-small" type="button" onClick={() => setReviewing(bookings.pendingReviews[0])}>Write review</button>
          <button className="subtle-button" type="button" onClick={() => setDismissedReviews(reviewKey)}>Not now</button>
        </>}
      </aside>
      <div className="booking-list" id="user-booking-list" aria-busy={bookings.load.state === "loading" || undefined}>
        {bookings.load.state === "failed" ? <div className="empty-card"><strong>Bookings could not load</strong><small>Check your connection and reload the page.</small></div>
          : bookings.load.state === "loading" ? null
            : list.length ? list.map(booking => <BookingCard key={booking.id} booking={booking} providerView={bookings.isOwn(booking)} providerName={providerName(booking.providerId)}
              busy={bookings.pendingIds.has(booking.id)} notice={bookings.notices[booking.id]} canStartWork={canStartWork} actions={actions} />)
              : <div className="empty-card"><span>◷</span><strong>Nothing here just yet</strong><small>Your bookings and requests will appear here.</small></div>}
      </div>
      <ReviewDialog booking={reviewing} providerName={reviewing ? providerName(reviewing.providerId) : ""} onClose={() => setReviewing(null)} />
      <PaymentDialog ref={payment} />
      <SuggestTimeDialog bookingId={suggesting} onClose={() => setSuggesting("")} />
    </>
  );
}

// Ported from the #appointment-proposal-form handler in user.js.
function SuggestTimeDialog({ bookingId, onClose }: { bookingId: string; onClose(): void }) {
  const { proposeTime } = useBookings();
  const { showToast } = useActions();
  const dialog = useRef<HTMLDialogElement>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  useEffect(() => {
    if (!bookingId) return;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    setDate(localDateInputValue(tomorrow));
    setTime("10:00");
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [bookingId]);
  const close = () => { dialog.current?.close(); onClose(); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const at = parseLocalAppointment(date, time);
    if (!at || at <= new Date()) { showToast("Choose a future date and time.", "error"); return; }
    if (await proposeTime(bookingId, at)) close();
  };
  return (
    <dialog ref={dialog} className="app-modal" id="appointment-proposal-modal" aria-labelledby="appointment-proposal-title" onClose={onClose}>
      <form className="modal-frame" id="appointment-proposal-form" onSubmit={submit}>
        <button className="modal-close" type="button" aria-label="Close" onClick={close}>×</button>
        <p className="eyebrow">BOOKING SCHEDULE</p><h2 id="appointment-proposal-title">Suggest another time</h2>
        <p className="modal-description">The customer must approve this time. The booking stays unconfirmed until they respond.</p>
        <div className="form-row">
          <label>Suggested date<input id="appointment-proposal-date" type="date" required min={localDateInputValue()} value={date} onChange={event => setDate(event.target.value)} /></label>
          <label>Suggested time<input id="appointment-proposal-time" type="time" required value={time} onChange={event => setTime(event.target.value)} /></label>
        </div>
        <button className="button button-primary modal-submit" type="submit">Send time suggestion</button>
      </form>
    </dialog>
  );
}
