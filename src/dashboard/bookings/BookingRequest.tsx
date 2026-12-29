// The booking request dialog: service and price summary, agreed-price review,
// appointment date with published slots or a free time, location, notes, tab
// drafts and an idempotent request id. Ported from openBooking,
// updateBookingSummary, updateBookingRequestMode, the #booking-form handler
// in user.js, refreshSlots/appointment in marketplace-growth.js and the
// booking parts of journey-state.js.
import { useNegotiation } from "../negotiation/state";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { normalizeNegotiationMode } from "../../lib/service-form-utils";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import type { MarketService } from "../marketplace/data";
import { currency, priceLabel } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import { localDateInputValue, parseLocalAppointment } from "./data";
import { clearSentDraft, forgetRequest, readDraft, record, requestId, saveDraft, type BookingDraft } from "./journey";
import { useBookings, type BookingsClient } from "./state";

// An agreed price from a price negotiation, as messages hands it over.
export type Agreement = { id: string; providerId: string; serviceId: string; customerId: string; agreedPrice: number; listedPrice: number; agreedScope: string };
// Hooks the dialog cannot own yet: chat-based quotes and negotiation.

type Target = { providerId: string; serviceId: string; agreement: Agreement | null; context: string; key: string };
type Slot = { starts_at: string; duration_minutes: number };
type BookingRequestValue = {
  openBooking(providerId: string, serviceId?: string, agreement?: Agreement | null, context?: string): void;
  // Book again: a fresh request at today's listing and price, never the old agreement.
  rebook(booking: { providerId: string; serviceId: string; service: string }): void;
};

const BookingRequestContext = createContext<BookingRequestValue | null>(null);
export function useBookingRequest(): BookingRequestValue {
  const value = useContext(BookingRequestContext);
  if (!value) throw new Error("useBookingRequest must be used inside <BookingRequestProvider>.");
  return value;
}

const usesRange = (service: MarketService) => service.priceType === "range" && service.minimumPrice !== null;
const locationChoices = (service: MarketService): [string, string][] => service.deliveryMethod === "online" ? [["online", "Online"]]
  : service.deliveryMethod === "in_person" ? [["campus", "On campus"], ["other", "Other location"]]
    : [["online", "Online"], ["campus", "On campus"], ["other", "Other location"]];
const defaultLocation = (service: MarketService) => service.deliveryMethod === "online" ? "online" : service.deliveryMethod === "in_person" ? "campus" : "";
function locationValue(type: string, details: string) {
  return type === "online" ? "Online" : type === "campus" ? "On campus" : type === "other" ? `Other: ${details.trim()}` : "";
}
function emptyDraft(): BookingDraft {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return { date: localDateInputValue(tomorrow), time: "10:00", note: "", location: "", locationType: "", slot: "" };
}

export function BookingRequestProvider({ children }: { children: ReactNode }) {
  const { profile, env, navigate } = useDashboard();
  const { load, providerServices } = useMarketplace();
  const { refresh, addPending, removePending } = useBookings();
  const { run, showToast } = useActions();
  const client = (env.skillflexSupabase ?? null) as unknown as BookingsClient | null;
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [draft, setDraft] = useState<BookingDraft>(emptyDraft);
  const [confirmed, setConfirmed] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean; retry: boolean }>({ text: "", error: false, retry: false });
  const [slots, setSlots] = useState<{ state: "idle" | "loading" | "ready" | "failed"; list: Slot[]; error?: string }>({ state: "idle", list: [] });
  const sending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const data = load.state === "ready" ? load.data : null;
  const provider = target ? data?.providers.find(item => item.id === target.providerId) : undefined;
  const services = target ? providerServices(target.providerId) : [];
  const service = services.find(item => item.id === target?.serviceId);
  const agreement = target?.agreement ?? null;
  const quote = Boolean(service && usesRange(service) && !agreement);
  const timezone = target ? data?.scheduled.get(target.providerId) : undefined;
  const hasSchedule = timezone !== undefined;

  // Quote requests open the price discussion; "Negotiate" opens the offer sheet.
  const { discuss: openDiscussion, negotiate } = useNegotiation();
  const discuss = (providerId: string, serviceId: string, request?: string) => void openDiscussion(providerId, serviceId, request);
  const openBooking = useCallback((providerId: string, serviceId?: string, offer: Agreement | null = null, context = "") => {
    const list = providerServices(providerId);
    if (!list.length) { showToast("This provider hasn’t listed an active service yet."); return; }
    if (offer && (offer.providerId !== providerId || offer.customerId !== profile.id)) {
      showToast("This agreed price is no longer available for this service.", "error"); return;
    }
    const chosen = offer ? list.find(item => item.id === offer.serviceId) : list.find(item => item.id === serviceId) || list[0];
    if (!chosen) { showToast("This agreed service is not currently available for booking.", "error"); return; }
    const saved = readDraft(profile.id, providerId, chosen.id, offer?.id || "");
    const next = { ...emptyDraft(), ...(saved || {}) };
    if (saved && !saved.locationType) {
      next.locationType = saved.location === "Online" ? "online" : saved.location === "On campus" ? "campus" : saved.location ? "other" : "";
      if (next.locationType === "other") next.location = saved.location.replace(/^Other:\s*/, "");
    }
    const choices = locationChoices(chosen).map(([value]) => value);
    if (!choices.includes(next.locationType)) next.locationType = defaultLocation(chosen);
    setDraft(next);
    setConfirmed(false);
    setInstructionsOpen((usesRange(chosen) && !offer) || Boolean(next.note));
    setStatus({ text: saved ? "Restored your draft. Review the date, price and details before sending."
      : navigator.onLine ? "Your request is sent only when you choose Send Booking Request." : "You are offline. You can prepare a draft; reconnect before sending.", error: false, retry: false });
    setTarget({ providerId, serviceId: chosen.id, agreement: offer, context, key: crypto.randomUUID() });
    record(client, "booking_open");
  }, [client, profile.id, providerServices, showToast]);
  const rebook = useCallback((booking: { providerId: string; serviceId: string; service: string }) => {
    const service = providerServices(booking.providerId).find(item => booking.serviceId ? item.id === booking.serviceId : item.title === booking.service);
    if (!service) { showToast("This service is no longer listed. Browse another service from the provider.", "error"); return; }
    openBooking(booking.providerId, service.id, null, "Book this service again. Check the current price, choose a new date and confirm the details.");
  }, [openBooking, providerServices, showToast]);

  useEffect(() => { if (target && !dialog.current?.open) dialog.current?.showModal(); }, [target]);

  // Published hours: load bookable slots for the chosen day.
  const day = draft.date;
  const targetKey = target?.key;
  useEffect(() => {
    if (!target || !hasSchedule || quote || !client) { setSlots({ state: "idle", list: [] }); return; }
    let current = true;
    setSlots({ state: "loading", list: [] });
    Promise.resolve(client.rpc("available_provider_slots", { p_provider_id: target.providerId, p_day: day })).then(({ data: rows, error }) => {
      if (!current) return;
      if (error) throw error;
      setSlots({ state: "ready", list: (rows as Slot[] | null) || [] });
    }).catch((error: Error) => { if (current) setSlots({ state: "failed", list: [], error: error.message }); });
    return () => { current = false; };
  }, [targetKey, day, hasSchedule, quote, client]); // eslint-disable-line react-hooks/exhaustive-deps

  // A restored slot is picked once its day's slots arrive.
  useEffect(() => {
    if (slots.state === "ready" && draft.slot && !slots.list.some(slot => slot.starts_at === draft.slot)) setDraft(current => ({ ...current, slot: "" }));
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (change: Partial<BookingDraft>) => {
    const next = { ...draft, ...change };
    setDraft(next);
    if (!target) return;
    const stored = saveDraft(profile.id, target.providerId, target.serviceId, agreement?.id || "", next);
    setStatus({ text: stored ? "Draft saved in this tab. Your booking has not been sent." : "Draft is kept while this page stays open. Browser storage is unavailable.", error: false, retry: false });
  };
  const close = () => { dialog.current?.close(); setTarget(null); };
  const switchService = (serviceId: string) => target && openBooking(target.providerId, serviceId, null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!target || !service || !client) return;
    if (sending.current) { showToast("Another booking request is still sending. Wait for its result before sending this one."); return; }
    if (agreement && !confirmed) { showToast("Review the booking details and confirm before sending the request.", "error"); return; }
    if (quote) {
      const request = draft.note.trim();
      if (!request) { showToast("Describe the extras you want so the provider can quote them.", "error"); return; }
      close();
      discuss(target.providerId, service.id, request);
      return;
    }
    if (!draft.locationType) { showToast("Choose where the service will take place.", "error"); return; }
    if (draft.locationType === "other" && !draft.location.trim()) { showToast("Add a location or meeting point.", "error"); return; }
    if (hasSchedule && slots.state !== "ready") { showToast("Please wait for available times, or change the date to retry.", "error"); return; }
    const scheduledAt = hasSchedule ? draft.slot ? new Date(draft.slot) : null : parseLocalAppointment(draft.date, draft.time);
    if (!scheduledAt || scheduledAt <= new Date()) { showToast("Choose a future appointment date and time."); return; }
    const note = draft.note.trim();
    const location = locationValue(draft.locationType, draft.location);
    const { providerId } = target;
    const sentDraft = readDraft(profile.id, providerId, service.id, agreement?.id || "");
    const id = requestId(profile.id, JSON.stringify([providerId, service.id, scheduledAt.toISOString(), note, location]));
    const temporaryId = `pending-booking-${Date.now()}`;
    addPending({
      id: temporaryId, serviceId: service.id, providerId, customerId: profile.id, customer: profile.name, scheduledAt: scheduledAt.toISOString(),
      service: service.title, category: service.category, price: agreement?.agreedPrice ?? Number(service.price),
      listedPrice: agreement?.listedPrice ?? Number(service.price), priceNegotiationId: agreement?.id || "", priceAgreementId: agreement?.id || "",
      scopeSnapshot: agreement?.agreedScope || "", currency: "GHS", date: draft.date, requestedLocation: location,
      time: scheduledAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), status: "Pending", type: "Individual", note,
    });
    const keep = target;
    close();
    navigate("bookings");
    sending.current = true;
    void run(async () => {
      try {
        let result = agreement
          ? await client.rpc("create_booking_from_price_agreement", { p_negotiation_id: agreement.id, p_scheduled_at: scheduledAt.toISOString(), p_note: note, p_location: location })
          : await client.from("bookings").insert({ id, service_id: service.id, customer_id: profile.id, provider_id: providerId, scheduled_at: scheduledAt.toISOString(),
            note, location, agreed_price: service.price, listed_price: service.price, currency: "GHS" }) as { data?: unknown; error: { message?: string; code?: string } | null };
        if (!agreement && result.error?.code === "23505") {
          const existing = await client.from("bookings").select("id").eq("id", id).eq("customer_id", profile.id).eq("provider_id", providerId).eq("service_id", service.id).maybeSingle();
          if (!existing.error && existing.data?.id === id) result = { data: existing.data, error: null };
        }
        if (result.error) throw result.error;
        removePending(temporaryId);
        clearSentDraft(profile.id, providerId, service.id, agreement?.id || "", sentDraft);
        forgetRequest(profile.id, id);
        record(client, "booking_sent");
        // A saved request stays saved even if the follow-up read fails.
        await refresh();
        showToast("Booking request sent. You can track it in My bookings.", "success");
      } catch (error) {
        removePending(temporaryId);
        const failure = error as { code?: string; message?: string };
        if (failure.code === "23505" && String(failure.message || "").includes("bookings_active_exact_request_unique_idx")) {
          clearSentDraft(profile.id, providerId, service.id, agreement?.id || "", null);
          await refresh();
          showToast("This booking request is already in your Sent bookings.", "info");
          return;
        }
        // Reopen the same draft so the student can retry.
        setTarget({ ...keep, key: crypto.randomUUID() });
        setStatus({ text: "Your request was not confirmed as saved. Review My bookings before retrying if your connection was interrupted. Your draft is still here.", error: true, retry: true });
        throw error;
      }
    }, "Could not send the booking request.").finally(() => { sending.current = false; });
  };

  const negotiable = service ? ["negotiation", "hybrid"].includes(normalizeNegotiationMode(service.negotiationMode)) : false;
  const slotNote = quote ? "This is not a booking. Accept the provider’s exact quote and scope before choosing an appointment."
    : !hasSchedule ? agreement ? "The provider must confirm this agreed booking request." : "Choose a preferred time. The provider must confirm your request."
      : slots.state === "loading" ? "Loading available appointments…"
        : slots.state === "failed" ? `${slots.error} Change the date to retry.`
          : slots.list.length ? `Times use ${timezone}. These are available now; your provider still confirms your request.`
            : "No appointments on this date. Try another day or message the provider.";
  const appointment = hasSchedule ? draft.slot ? new Date(draft.slot) : null : parseLocalAppointment(draft.date, draft.time);
  const pastAppointment = !quote && Boolean(appointment && appointment <= new Date());
  const appointmentLabel = appointment && !Number.isNaN(appointment.getTime())
    ? appointment.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
  const formatter = timezone ? new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit" }) : null;

  return (
    <BookingRequestContext.Provider value={{ openBooking, rebook }}>
      {children}
      <dialog ref={dialog} className="app-modal booking-modal" id="booking-modal" aria-labelledby="booking-title" onClose={() => setTarget(null)}>
        {target && service && <form ref={form} className="modal-frame booking-form" id="booking-form" noValidate onSubmit={submit}>
          <header className="booking-header">
            <div><h2 id="booking-title">{quote ? "Request a custom quote" : "Request this service"}</h2></div>
            <button className="modal-close" type="button" aria-label="Close booking" onClick={close}>×</button>
          </header>
          <p className="booking-context" id="booking-description">{target.context}</p>
          <div className="journey-feedback" id="booking-save-status" role="status" aria-live="polite" data-state={status.error ? "error" : "info"}>
            {status.text}{status.retry && <button type="button" className="button button-small button-outline" onClick={() => form.current?.requestSubmit()}>Retry request</button>}
          </div>
          <section className="booking-service-summary" aria-live="polite">
            <div className="booking-service-copy"><span className="booking-field-kicker">Service</span><strong id="booking-summary-service">{service.title}</strong><small id="booking-provider-name">{provider?.name || ""}</small>
              {!quote && appointmentLabel && <small id="booking-summary-when">{appointmentLabel}{locationValue(draft.locationType, draft.location) ? ` · ${locationValue(draft.locationType, draft.location)}` : ""}</small>}</div>
            <div className="booking-price-copy">
              <span id="booking-price-label">{agreement ? "Agreed price" : quote ? "Estimated range" : "Listed price"}</span>
              <strong id="booking-price">{agreement ? currency(agreement.agreedPrice) : priceLabel(service)}</strong>
              <span id="booking-negotiable-badge" className="booking-price-type">{agreement ? "Agreed" : quote ? "Quote required" : negotiable ? "Negotiable" : "Fixed price"}</span>
              <p id="booking-price-detail">{quote ? "Your exact price is confirmed after the provider reviews your requested scope." : ""}</p>
            </div>
          </section>
          <label id="booking-service-switch" className="booking-service-switch" hidden={services.length <= 1 || Boolean(agreement)}>Switch service
            <select id="booking-service" value={service.id} disabled={Boolean(agreement)} onChange={event => switchService(event.target.value)}>
              {services.map(item => <option key={item.id} value={item.id}>{item.title} · {priceLabel(item)}</option>)}
            </select>
          </label>
          {agreement && <section className="booking-agreement-review" id="booking-agreement-review">
            <div><span>Provider</span><strong id="booking-provider-summary">{provider?.name || "Your provider"}</strong></div>
            <div><span>Agreed scope</span><p id="booking-scope-summary">{agreement.agreedScope || service.description || "Service as agreed in messages."}</p></div>
            <div className="booking-agreement-prices"><span>Original listing <strong id="booking-original-price">{currency(agreement.listedPrice)}</strong></span><span>Agreed price <strong id="booking-agreed-price">{currency(agreement.agreedPrice)}</strong></span></div>
          </section>}
          <section className="booking-input-section" id="booking-appointment-details" aria-label="Appointment details" hidden={quote}>
            <div className="booking-date-time form-row">
              <label>Preferred date<input id="booking-date" type="date" required={!quote} min={localDateInputValue()} value={draft.date} aria-describedby="booking-availability-note" onChange={event => update({ date: event.target.value, slot: "" })} /></label>
              <label hidden={hasSchedule}>Preferred time<input id="booking-time" type="time" required={!quote && !hasSchedule} value={draft.time} aria-describedby="booking-availability-note" onChange={event => update({ time: event.target.value })} /></label>
            </div>
            {pastAppointment && <p className="booking-date-error" role="alert">That date and time has passed. Choose a future date and time.</p>}
            <label className="booking-slot-label" id="booking-slot-label" hidden={!hasSchedule}>Available appointments
              <select id="booking-slot" required={hasSchedule && !quote} value={draft.slot} onChange={event => update({ slot: event.target.value })}>
                <option value="">Choose a time</option>
                {slots.list.map(slot => <option key={slot.starts_at} value={slot.starts_at}>{formatter?.format(new Date(slot.starts_at))} · {slot.duration_minutes} min</option>)}
              </select>
            </label>
            {locationChoices(service).length === 1
              ? <p className="booking-location-label">Location<strong id="booking-location-type">{locationChoices(service)[0][1]}</strong></p>
              : <label className="booking-location-label">Location
                <select id="booking-location-type" required={!quote} aria-controls="booking-location-details" value={draft.locationType} onChange={event => update({ locationType: event.target.value })}>
                  <option value="">Choose a location</option>
                  {locationChoices(service).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>}
            <label id="booking-location-details" className="booking-location-details" hidden={draft.locationType !== "other"}>Location details
              <input id="booking-location" maxLength={493} placeholder="Building, area or meeting point" required={draft.locationType === "other" && !quote} value={draft.location} onChange={event => update({ location: event.target.value })} />
            </label>
          </section>
          <details className="booking-instructions" id="booking-instructions" open={instructionsOpen} onToggle={event => setInstructionsOpen((event.currentTarget as HTMLDetailsElement).open)}>
            <summary>{quote ? "Describe your request " : "Add instructions "}<span>{quote ? "(required)" : "(optional)"}</span></summary>
            <label htmlFor="booking-note" id="booking-note-label">{quote ? "What would you like included?" : "Anything the provider should know?"}</label>
            {quote && <small id="booking-custom-quote-hint">Describe the extras you want. The provider will send a specific quote for you to accept before booking.</small>}
            <textarea id="booking-note" rows={2} maxLength={1000} required={quote} value={draft.note} onChange={event => update({ note: event.target.value })}
              placeholder={quote ? "For example: I’d like 20 edited photos instead of the 10 included. Please quote the extra cost." : "Share a helpful detail"} />
          </details>
          {agreement && <label className="booking-confirm-check" id="booking-confirm-label"><input id="booking-confirm-details" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I’ve reviewed the agreed service scope and price. I understand this is a request and the provider still needs to confirm.</span></label>}
          {!quote && negotiable && !agreement && <div id="booking-negotiation-option" className="booking-negotiation-option">
            <button id="booking-negotiate" className="booking-inline-link" type="button" onClick={() => { close(); negotiate(target.providerId, service.id); }}>{priceLabel(service)} · <span>Negotiate — propose your price</span></button>
          </div>}
          <footer className="booking-submit-footer">
            <p className="booking-availability-note" id="booking-availability-note">{slotNote}</p>
            <button className="button button-primary modal-submit" id="booking-submit" type="submit" disabled={pastAppointment}>{quote ? "Request a Quote" : "Send Booking Request"}</button>
          </footer>
        </form>}
      </dialog>
    </BookingRequestContext.Provider>
  );
}
