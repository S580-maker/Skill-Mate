// Bookings state shared by My bookings and My listings: the loaded bookings,
// status changes, unpaid cancellations, payment checks and reviews.
// Ported from persistBookingStatus, checkBookingPayment, the #user-booking-list
// click handler and the #review-form handler in user.js.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import type { MarketplaceClient } from "../marketplace/data";
import { useMarketplace } from "../marketplace/state";
import {
  isAwaitingPayment, isTerminal, loadBookings, localDateInputValue, requestPayment, statusFailureMessage, terminalPaymentMessage, toDatabaseStatus, type Booking,
} from "./data";

export type BookingsClient = MarketplaceClient & {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
};

type Load = { state: "loading" } | { state: "failed" } | { state: "ready" };

type BookingsValue = {
  load: Load;
  bookings: Booking[];
  // Booking ids with a status change or check in flight.
  pendingIds: Set<string>;
  // Notes shown on a card after a payment check, keyed by booking id.
  notices: Record<string, string>;
  isOwn(booking: Booking): boolean;
  // Opens My bookings at one booking; My bookings scrolls to the focused one.
  showBooking(id: string): Promise<boolean>;
  // Opens My bookings on the student's own upcoming appointments.
  showUpcoming(): void;
  focused: Focus | null;
  // Reloads bookings; resolves the fresh list, or null when the reload failed.
  refresh(): Promise<Booking[] | null>;
  setStatus(booking: Booking, status: string): void;
  cancelUnpaid(booking: Booking): void;
  cancelUnpaidAsCustomer(booking: Booking): void;
  checkPayment(booking: Booking): void;
  markPaymentFailed(bookingId: string): void;
  submitReview(booking: Booking, rating: number, text: string): Promise<boolean>;
  // Provider suggests a new time; resolves true once sent.
  proposeTime(bookingId: string, at: Date): Promise<boolean>;
  // Shows a request that is still being sent at the top of Sent bookings.
  addPending(booking: Partial<Booking> & Pick<Booking, "id" | "serviceId" | "providerId" | "customerId" | "service" | "status">): void;
  removePending(id: string): void;
  // Customer accepts or keeps the original time.
  respondTime(booking: Booking, accept: boolean): void;
  pendingReviews: Booking[];
};

type Focus = { id: string; upcoming?: false } | { upcoming: true };
const LIVE_PAGES = ["home", "activity", "bookings", "provider", "earnings"];
const BookingsContext = createContext<BookingsValue | null>(null);
export function useBookings(): BookingsValue {
  const value = useContext(BookingsContext);
  if (!value) throw new Error("useBookings must be used inside <BookingsProvider>.");
  return value;
}

const statusToasts: Record<string, string> = {
  Confirmed: "Booking confirmed. Payment is required before work can begin.",
  Declined: "Booking request declined.",
  "In progress": "Work started. The customer can see the update.",
  Cancelled: "Your booking request is cancelled. You can see the status in My bookings.",
};

export function BookingsProvider({ children }: { children: ReactNode }) {
  const { profile, env, page, setCount, navigate } = useDashboard();
  const { load: marketLoad, refresh: refreshMarketplace } = useMarketplace();
  const { run, showToast } = useActions();
  const client = (env.skillflexSupabase ?? null) as unknown as BookingsClient | null;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [notices, setNotices] = useState<Record<string, string>>({});
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const bookingsRef = useRef(bookings);
  bookingsRef.current = bookings;

  // Reads can overlap each other and saves. The newest read wins, a read that
  // began before a save finished is repeated, and changes still being saved
  // (and requests still being sent) stay on screen.
  const reads = useRef({ started: 0, applied: 0, changedAt: 0, latest: [] as Booking[] });
  const unsaved = useRef(new Map<string, Partial<Booking>>());
  const unsent = useRef(new Set<string>());
  const fetchBookings = useCallback(async () => {
    if (!client) throw new Error("Supabase is not available.");
    for (;;) {
      const request = ++reads.current.started;
      const next = await loadBookings(client, profile.id);
      if (request < reads.current.applied) return reads.current.latest;
      if (request <= reads.current.changedAt) continue;
      Object.assign(reads.current, { applied: request, latest: next });
      const shown = next.map(item => unsaved.current.has(item.id) ? { ...item, ...unsaved.current.get(item.id) } : item);
      setBookings(list => [...list.filter(item => unsent.current.has(item.id)), ...shown]);
      setLoad(current => current.state === "ready" ? current : { state: "ready" });
      return next;
    }
  }, [client, profile.id]);

  useEffect(() => {
    let current = true;
    fetchBookings().catch(error => {
      console.error("Skill Flex bookings failed to load.", error);
      if (current) setLoad({ state: "failed" });
    });
    return () => { current = false; };
  }, [fetchBookings]);

  // The other student can change a booking at any time: re-read each half
  // minute and on returning to the tab, on the pages that show bookings.
  useEffect(() => {
    if (!client || !LIVE_PAGES.includes(page)) return;
    let reading = false;
    const tick = () => {
      if (document.hidden || reading) return;
      reading = true;
      fetchBookings().catch(error => console.error("Could not refresh Skill Flex bookings.", error)).finally(() => { reading = false; });
    };
    const interval = window.setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", tick); };
  }, [client, fetchBookings, page]);

  // A saved change stays saved when the follow-up read fails.
  const refresh = useCallback(async () => {
    try { return await fetchBookings(); } catch (error) {
      console.error("Booking change saved, but the latest bookings could not be refreshed.", error);
      return null;
    }
  }, [fetchBookings]);

  const isOwn = useCallback((booking: Booking) => booking.providerId === profile.id, [profile.id]);
  const [focused, setFocused] = useState<Focus | null>(null);
  const showUpcoming = useCallback(() => { navigate("bookings", { focusHeading: true }); setFocused({ upcoming: true }); }, [navigate]);
  const showBooking = useCallback((id: string) => run(async () => {
    if (!(await fetchBookings()).some(booking => booking.id === id)) throw new Error("This booking is no longer available.");
    navigate("bookings");
    setFocused({ id });
  }, "Could not open this booking.", { loadingMessage: "Opening booking…", friendlyFailureMessage: "This booking is no longer available to your account." }), [fetchBookings, navigate, run]);
  const patch = (id: string, change: Partial<Booking>) => setBookings(list => list.map(item => item.id === id ? { ...item, ...change } : item));
  // Shows a change while it saves; settle() ends that once it is saved or undone.
  const show = (id: string, change: Partial<Booking>) => { unsaved.current.set(id, change); patch(id, change); };
  const settle = (id: string) => { unsaved.current.delete(id); reads.current.changedAt = reads.current.started; };
  const undo = (id: string, previous: Partial<Booking>) => { settle(id); patch(id, previous); };
  const track = (id: string, on: boolean) => setPendingIds(ids => { const next = new Set(ids); if (on) next.add(id); else next.delete(id); return next; });
  const setNotice = (id: string, notice: string) => setNotices(current => {
    const next = { ...current };
    if (notice) next[id] = notice; else delete next[id];
    return next;
  });

  const setStatus = useCallback((booking: Booking, status: string) => {
    if (!client || pendingIds.has(booking.id)) return;
    const own = booking.providerId === profile.id;
    if (status === "Completed" && !own && !window.confirm("Confirm that the provider has completed this service?")) return;
    const previous = { status: booking.status, workStartedAt: booking.workStartedAt, providerAcceptedAt: booking.providerAcceptedAt, paymentStatus: booking.paymentStatus };
    const optimistic: Partial<Booking> = { status: status === "Confirmed" ? "Pending" : status === "Completed" && own ? "Awaiting verification" : status };
    if (status === "Confirmed") Object.assign(optimistic, { providerAcceptedAt: new Date().toISOString(), paymentStatus: "awaiting_payment" });
    if (status === "In progress") optimistic.workStartedAt = new Date().toISOString();
    track(booking.id, true);
    void run(async () => {
      const result = status === "In progress" ? await client.rpc("start_booking_work", { p_booking_id: booking.id })
        : status === "Confirmed" ? await client.rpc("accept_booking_request", { p_booking_id: booking.id })
          : await client.rpc("update_booking_status", { p_booking_id: booking.id, p_status: toDatabaseStatus(status) });
      if (result.error) throw result.error;
      settle(booking.id);
      await refresh();
      showToast(status === "Completed" ? own ? "Marked complete. The client must verify the service." : "Service completion verified." : statusToasts[status] || "Booking updated.");
    }, "Could not update this booking.", {
      loadingMessage: "Saving booking…", formatFailureMessage: statusFailureMessage,
      optimistic: () => show(booking.id, optimistic), rollback: () => undo(booking.id, previous),
    }).finally(() => track(booking.id, false));
  }, [client, pendingIds, profile.id, refresh, run, showToast]);

  const cancelUnpaid = useCallback((booking: Booking) => {
    if (!client || !window.confirm("Cancel this accepted booking before payment? The student will be notified.")) return;
    track(booking.id, true);
    void run(async () => {
      const { error } = await client.rpc("cancel_unpaid_booking", { p_booking_id: booking.id });
      if (error) throw error;
      const refreshed = await refresh();
      showToast(refreshed
        ? "Booking cancelled. The student can see the update in Requests, and you can see the status in My bookings."
        : "Booking cancelled, but the list could not refresh. Reload to see the latest status.", refreshed ? "success" : "error");
    }, "Could not cancel this booking.", { loadingMessage: "Cancelling booking…" }).finally(() => track(booking.id, false));
  }, [client, refresh, run, showToast]);

  // Cancels only when no payment can still succeed: a processing payment is
  // verified first, and the booking stays unless Paystack says it failed.
  const cancelUnpaidAsCustomer = useCallback((booking: Booking) => {
    if (!client || !window.confirm("Cancel this booking? If payment is processing, cancellation can proceed only after Paystack confirms that it failed.")) return;
    track(booking.id, true);
    void run(async () => {
      const current = bookingsRef.current.find(item => item.id === booking.id);
      if (!isAwaitingPayment(current)) throw new Error("This booking is no longer eligible for unpaid cancellation.");
      if (current!.paymentStatus === "processing" || current!.latestPaymentStatus === "pending") {
        if (!current!.latestPaymentReference) {
          const notice = "We can’t verify this payment yet, so the booking was not cancelled. Don’t pay again; check the payment status shortly.";
          setNotice(booking.id, notice); showToast(notice, "info"); return;
        }
        setNotice(booking.id, "");
        let verification: { status: string };
        try {
          verification = await requestPayment("/api/payments/verify", { reference: current!.latestPaymentReference });
        } catch (error) {
          console.error("Could not verify the payment before cancelling the booking.", error);
          const notice = "We couldn’t verify the payment, so the booking was not cancelled. Don’t pay again; check the status again shortly.";
          setNotice(booking.id, notice); showToast(notice, "error"); return;
        }
        if (verification.status !== "failed") {
          await refresh();
          const paid = verification.status === "paid";
          const notice = paid ? "" : verification.status === "processing"
            ? "Payment is still processing, so this booking was not cancelled. Don’t pay again. Check payment again later; cancellation is safe only after Paystack confirms payment failed."
            : "Payment has not been confirmed as failed, so this booking was not cancelled. Don’t pay again; check again later or contact support.";
          setNotice(booking.id, notice);
          showToast(paid ? "Payment is confirmed. This booking cannot be cancelled as unpaid." : notice, paid ? "success" : "info");
          return;
        }
      }
      const { error } = await client.rpc("cancel_unpaid_booking_by_customer", { p_booking_id: booking.id });
      if (error) throw error;
      setNotice(booking.id, "");
      settle(booking.id);
      patch(booking.id, { status: "Cancelled" });
      const refreshed = await refresh();
      showToast(refreshed ? "Your booking is cancelled. No payment is due, and the provider has been notified."
        : "Your booking was cancelled. Reload to see the latest status.", refreshed ? "success" : "error");
    }, "Could not cancel this booking.", {
      loadingMessage: "Checking payment. Cancellation proceeds only if it failed…", formatFailureMessage: statusFailureMessage,
    }).finally(() => track(booking.id, false));
  }, [client, refresh, run, showToast]);

  const markPaymentFailed = useCallback((bookingId: string) => {
    const current = bookingsRef.current.find(item => item.id === bookingId);
    if (current && !isTerminal(current) && isAwaitingPayment(current)) { settle(bookingId); patch(bookingId, { paymentStatus: "failed", latestPaymentStatus: "failed" }); }
  }, []);

  const checkPayment = useCallback((booking: Booking) => {
    if (isTerminal(booking)) { showToast(terminalPaymentMessage(booking), "info"); return; }
    if (!isAwaitingPayment(booking)) return;
    if (!booking.latestPaymentReference) { showToast("No payment attempt is available to check yet.", "error"); return; }
    track(booking.id, true);
    void (async () => {
      try {
        const result = await requestPayment("/api/payments/verify", { reference: booking.latestPaymentReference });
        if (result.status === "failed") {
          markPaymentFailed(booking.id);
          showToast("Payment failed. You can try again from this booking.", "error");
          return;
        }
        const next = await fetchBookings();
        const current = next.find(item => item.id === booking.id);
        if (isTerminal(current)) { showToast(terminalPaymentMessage(current, result.status), result.status === "paid" ? "error" : "info"); return; }
        showToast(result.status === "paid" ? "Payment confirmed. Your booking is confirmed."
          : result.status === "processing" ? "Payment is processing. Check again shortly." : "Payment status updated.", result.status === "paid" ? "success" : "info");
      } catch (error) {
        console.error("Could not check the Skillmate booking payment.", error);
        showToast((error as Error).message || "Could not check this payment right now.", "error");
      } finally { track(booking.id, false); }
    })();
  }, [fetchBookings, markPaymentFailed, showToast]);

  const submitReview = useCallback((booking: Booking, rating: number, text: string) => {
    if (!client) return Promise.resolve(false);
    return run(async () => {
      const { error } = await client.from("reviews").insert({ booking_id: booking.id, reviewer_id: profile.id, provider_id: booking.providerId, rating, body: text });
      if (error) throw error;
      await refreshMarketplace();
      showToast("Thank you. Your review has been added.");
    }, "Could not post your review.", {
      loadingMessage: "Posting review…",
      optimistic: () => setReviewed(ids => new Set(ids).add(booking.id)),
      rollback: () => setReviewed(ids => { const next = new Set(ids); next.delete(booking.id); return next; }),
    });
  }, [client, profile.id, refreshMarketplace, run, showToast]);

  const proposeTime = useCallback((bookingId: string, at: Date) => {
    if (!client) return Promise.resolve(false);
    return run(async () => {
      const { error } = await client.rpc("propose_booking_appointment", { p_booking_id: bookingId, p_proposed_at: at.toISOString() });
      if (error) throw error;
      await refresh();
      showToast("Time suggestion sent. The booking will stay unconfirmed until the customer responds.");
    }, "Could not send this time suggestion.");
  }, [client, refresh, run, showToast]);

  const respondTime = useCallback((booking: Booking, accept: boolean) => {
    if (!client || !booking.pendingAppointmentProposalId) return;
    const previous = { scheduledAt: booking.scheduledAt, date: booking.date, time: booking.time,
      pendingAppointmentProposalId: booking.pendingAppointmentProposalId, pendingAppointmentAt: booking.pendingAppointmentAt };
    const optimistic: Partial<Booking> = { pendingAppointmentProposalId: "", pendingAppointmentAt: "" };
    if (accept && booking.pendingAppointmentAt) {
      const at = new Date(booking.pendingAppointmentAt);
      Object.assign(optimistic, { scheduledAt: booking.pendingAppointmentAt, date: localDateInputValue(at), time: at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) });
    }
    void run(async () => {
      const { error } = await client.rpc("respond_booking_appointment", { p_proposal_id: previous.pendingAppointmentProposalId, p_accept: accept });
      if (error) throw error;
      settle(booking.id);
      const refreshed = await refresh();
      showToast(!refreshed ? "Your response was saved. Reload the page to refresh the latest booking details."
        : accept ? booking.status === "Confirmed" ? "Suggested time accepted. The confirmed booking schedule is updated."
          : "Suggested time accepted. The provider can now confirm the booking."
          : "Suggested time declined. The original appointment time remains.", refreshed ? "success" : "error");
    }, "Could not respond to the suggested appointment.", {
      loadingMessage: "Updating appointment…",
      optimistic: () => show(booking.id, optimistic), rollback: () => undo(booking.id, previous),
    });
  }, [client, refresh, run, showToast]);

  const addPending = useCallback((booking: Partial<Booking> & Pick<Booking, "id" | "serviceId" | "providerId" | "customerId" | "service" | "status">) => {
    unsent.current.add(booking.id);
    setBookings(list => [{
      customer: "", category: "", scheduledAt: "", date: "", time: "", durationMinutes: 60, price: 0, listedPrice: 0, currency: "GHS",
      type: "Individual", groupId: null, note: "", workStartedAt: null, providerAcceptedAt: null, customerCompletedAt: null,
      paymentStatus: "not_required", latestPaymentStatus: "", latestPaymentReference: "", providerEarningsStatus: "", paymentServiceAmountMinor: 0,
      priceNegotiationId: "", priceAgreementId: "", scopeSnapshot: "", requestedLocation: "",
      pendingAppointmentProposalId: "", pendingAppointmentAt: "", otherLocation: "", ...booking,
    }, ...list]);
    setPendingIds(ids => new Set(ids).add(booking.id));
  }, []);
  const removePending = useCallback((id: string) => {
    unsent.current.delete(id);
    setBookings(list => list.filter(item => item.id !== id));
    setPendingIds(ids => { const next = new Set(ids); next.delete(id); return next; });
  }, []);

  // The sidebar badge counts bookings that are still open.
  useEffect(() => {
    setCount("bookings", bookings.filter(booking => !["Declined", "Cancelled", "Completed"].includes(booking.status)).length);
  }, [bookings, setCount]);

  const withReviews = useMemo(() => {
    const reviewedIds = new Set([...reviewed, ...(marketLoad.state === "ready" ? marketLoad.data.reviews.map(review => review.bookingId) : [])]);
    return bookings.map(booking => ({ ...booking, reviewed: reviewedIds.has(booking.id) }));
  }, [bookings, marketLoad, reviewed]);
  const pendingReviews = useMemo(() => load.state === "ready" && marketLoad.state === "ready"
    ? withReviews.filter(booking => booking.status === "Completed" && !booking.reviewed && booking.customerId === profile.id) : [], [load, marketLoad, profile.id, withReviews]);

  const value = useMemo<BookingsValue>(() => ({
    load, bookings: withReviews, pendingIds, notices, isOwn, showBooking, showUpcoming, focused, refresh, setStatus, cancelUnpaid, cancelUnpaidAsCustomer,
    checkPayment, markPaymentFailed, submitReview, pendingReviews, proposeTime, respondTime, addPending, removePending,
  }), [load, withReviews, pendingIds, notices, isOwn, showBooking, showUpcoming, focused, refresh, setStatus, cancelUnpaid, cancelUnpaidAsCustomer,
    checkPayment, markPaymentFailed, submitReview, pendingReviews, proposeTime, respondTime, addPending, removePending]);
  return <BookingsContext.Provider value={value}>{children}</BookingsContext.Provider>;
}
