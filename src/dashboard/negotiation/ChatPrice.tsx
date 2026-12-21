// The price panel above a chat, the price offer cards in its timeline, and the
// offer dialog. Ported from createPriceNegotiationPanel,
// createChatPriceOfferCard, openPriceOfferForm and the #chat-panel price
// handlers in user.js.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { useBookingRequest } from "../bookings/BookingRequest";
import { useBookings } from "../bookings/state";
import { formatDate } from "../bookings/BookingCard";
import type { MarketService } from "../marketplace/data";
import { currency, priceLabel } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import type { Chat } from "../messages/data";
import type { ChatExtras } from "../messages/Messages";
import { useNegotiation, type Negotiation, type Offer, type OfferForm } from "./state";

function useServices(): MarketService[] {
  const { load } = useMarketplace();
  return load.state === "ready" ? load.data.services : [];
}

// Services the two students could discuss: active ones either of them offers,
// plus any already under negotiation in this chat.
function chatServices(chat: Chat, services: MarketService[], negotiations: Negotiation[], ownId: string) {
  const map = new Map<string, MarketService>();
  for (const service of services) if (service.active && (service.providerId === ownId || service.providerId === chat.otherId)) map.set(service.id, service);
  for (const negotiation of negotiations) {
    const service = services.find(item => item.id === negotiation.serviceId);
    if (service) map.set(service.id, service);
  }
  return [...map.values()];
}

function serviceOptionLabel(service: MarketService, all: MarketService[]) {
  const labelFor = (item: MarketService) => all.filter(other => other.title === item.title).length > 1
    ? `${item.title} · ${item.category || "Service"} · ${priceLabel(item)}` : item.title;
  const label = labelFor(service);
  return all.filter(item => labelFor(item) === label).length > 1 ? `${label} · #${service.id.slice(-4)}` : label;
}

export function PricePanel({ chat }: { chat: Chat }) {
  const { profile } = useDashboard();
  const services = useServices();
  const { negotiations: all, opening, openOfferForm } = useNegotiation();
  const { bookings } = useBookings();
  const { openBooking } = useBookingRequest();
  const negotiations = all.filter(item => item.conversationId === chat.id);
  const options = chatServices(chat, services, negotiations, profile.id);
  const [selectedId, setSelectedId] = useState("");
  if (!options.length) return null;
  const service = options.find(item => item.id === selectedId)
    || options.find(item => negotiations.some(negotiation => negotiation.serviceId === item.id)) || options[0];
  const negotiation = negotiations.find(item => item.serviceId === service.id);
  const booking = negotiation?.state === "agreed" ? bookings.find(item => item.priceNegotiationId === negotiation.id) : undefined;
  const canNegotiateNewOrder = service.active !== false && ["Cancelled", "Declined", "Completed"].includes(booking?.status || "");
  const pendingOffer = negotiation?.offers.find(offer => offer.status === "pending");
  const latestOffer = negotiation?.offers.at(-1);
  const isOpening = opening === chat.id;
  const fixed = service.negotiationMode === "fixed";
  const details = [service.description && `Service details: ${service.description}`, negotiation?.agreedScope && `Agreed scope: ${negotiation.agreedScope}`,
    booking && `Scheduled for ${formatDate(booking.date)} ${booking.time}`].filter(Boolean) as string[];
  const listed = negotiation?.listedPrice ?? service.price;
  const priceText = service.priceType === "range" && negotiation?.state !== "agreed" ? `Price range · ${priceLabel(service)}`
    : fixed ? `Fixed price · ${currency(service.price)}`
      : negotiation?.state === "agreed" ? `${currency(listed)} → ${currency(negotiation.agreedPrice ?? 0)}` : `${currency(listed)} listed`;
  const statusText = isOpening ? "Opening discussion…" : fixed ? "Fixed price" : negotiation?.state === "agreed" ? "Price agreed"
    : pendingOffer ? "Offer pending" : latestOffer?.status === "rejected" ? "Offer rejected" : latestOffer?.status === "countered" ? "Counteroffer sent"
      : latestOffer?.status === "accepted" ? "Offer accepted" : negotiation?.state === "open" ? "Negotiation open" : "No negotiation";
  const statusState = isOpening ? "opening" : fixed ? "fixed" : negotiation?.state === "agreed" ? "agreed" : pendingOffer ? "pending" : latestOffer?.status || negotiation?.state || "empty";
  const canPropose = (negotiation?.state === "open" && !pendingOffer) || canNegotiateNewOrder;
  const proposeTitle = canPropose ? undefined : !negotiation ? "Start a price discussion for this service before sending a proposal."
    : negotiation.state === "agreed" && !canNegotiateNewOrder ? "A final price has already been agreed for this service."
      : pendingOffer ? "A proposal for this service is waiting for a response." : "This negotiation is not open for proposals.";
  const ownService = service.providerId === profile.id;
  const propose = () => openOfferForm({
    providerId: service.providerId, serviceId: service.id, action: ownService ? "proposal" : "initial", negotiationId: negotiation?.id, conversationId: chat.id, chatProposal: true,
    description: canNegotiateNewOrder ? `Agree a fresh price for a new ${service.title} order. The previous price remains attached to its original booking.`
      : ownService ? `Propose a price for ${service.title}. The customer must explicitly accept or reject it.`
        : `Propose a price for ${service.title}. The provider must explicitly accept, reject or counter.`,
  });
  const agreedTitle = negotiation?.state === "agreed" ? `${currency(listed)} listed; ${currency(negotiation.agreedPrice ?? 0)} agreed` : undefined;
  return (
    <section className="chat-negotiations" aria-label="Service price and negotiation status">
      <div className="chat-negotiation-service">
        {options.length > 1
          ? <><label className="chat-service-select-label" htmlFor="chat-service-select">Choose a service</label>
            <select id="chat-service-select" aria-label="Choose a service for this conversation" value={service.id} onChange={event => setSelectedId(event.target.value)}>
              {options.map(item => <option key={item.id} value={item.id}>{serviceOptionLabel(item, options)}</option>)}
            </select></>
          : <strong className="chat-negotiation-service-name">{service.title}</strong>}
        <small className="chat-negotiation-listed-price" title={agreedTitle} aria-label={agreedTitle}>{priceText}</small>
      </div>
      <div className="chat-negotiation-controls" data-status={booking?.status.toLowerCase() || ""}>
        <span className="chat-negotiation-state" data-state={statusState}
          title={negotiation?.state === "agreed" ? `Agreed price: ${currency(negotiation.agreedPrice ?? 0)}` : undefined}
          aria-label={negotiation?.state === "agreed" ? `Agreed price ${currency(negotiation.agreedPrice ?? 0)}` : undefined}>{statusText}</span>
        <div className="chat-negotiation-actions">
          {fixed
            ? !ownService && service.active !== false && <button type="button" className="button button-small button-primary" onClick={() => openBooking(service.providerId, service.id)}>Continue to Booking</button>
            : <button type="button" className={`button button-small button-primary${canPropose ? "" : " chat-propose-inactive"}`} disabled={!canPropose}
              title={proposeTitle} aria-label={proposeTitle} onClick={propose}>{canNegotiateNewOrder ? "Negotiate New Order" : "Propose Price"}</button>}
          {!fixed && negotiation?.state === "agreed" && (profile.id === negotiation.customerId && !booking && service.active !== false
            ? <button type="button" className="button button-small button-outline"
              onClick={() => openBooking(negotiation.providerId, negotiation.serviceId, { id: negotiation.id, providerId: negotiation.providerId, serviceId: negotiation.serviceId, customerId: negotiation.customerId,
                agreedPrice: negotiation.agreedPrice ?? 0, agreedScope: negotiation.agreedScope, listedPrice: negotiation.listedPrice ?? service.price })}>Continue to Booking</button>
            : booking && <small className="chat-booking-next-step" data-status={booking.status.toLowerCase()}>Booking {booking.status.toLowerCase()}</small>)}
        </div>
      </div>
      {details.length > 0 && <details className="chat-negotiation-details"><summary>Details</summary>
        <div className="chat-negotiation-details-content">{details.map(text => <p key={text}>{text}</p>)}</div></details>}
    </section>
  );
}

function OfferCard({ offer, negotiation, service, chat }: { offer: Offer; negotiation: Negotiation; service: MarketService | undefined; chat: Chat }) {
  const { profile } = useDashboard();
  const { decide, openOfferForm } = useNegotiation();
  const own = offer.proposerId === profile.id;
  const canAnswer = service?.negotiationMode !== "fixed" && offer.status === "pending" && !own && negotiation.state === "open";
  return (
    <article className={`chat-proposal-card${own ? " chat-proposal-outgoing" : ""}`} data-price-offer-id={offer.id} aria-label={`Price offer for ${service?.title || "service"}`}>
      <span className="chat-proposal-service">{service?.title || "Service price"}</span>
      <div className="chat-proposal-heading"><strong>{own ? "You proposed" : `${chat.name || "Student"} proposed`}</strong><strong className="chat-proposal-amount">{currency(offer.amount)}</strong></div>
      <div className="chat-proposal-meta"><span className={`chat-proposal-status chat-proposal-status-${offer.status}`}>{offer.status.charAt(0).toUpperCase() + offer.status.slice(1)}</span></div>
      {offer.message && <p className="chat-proposal-message">{offer.message}</p>}
      {canAnswer && <span className="chat-offer-actions">
        <button type="button" className="button button-small button-primary" onClick={() => decide(negotiation.id, offer.id, "accept")}>Accept</button>
        <button type="button" className="button button-small button-outline" onClick={() => decide(negotiation.id, offer.id, "reject")}>Reject</button>
        {["negotiation", "hybrid"].includes(service?.negotiationMode || "") && <button type="button" className="button button-small button-outline"
          onClick={() => openOfferForm({ providerId: negotiation.providerId, serviceId: negotiation.serviceId, negotiationId: negotiation.id, offerId: offer.id, action: "counter",
            description: "Enter the price you propose. The other person must explicitly accept or reject it." })}>Counter</button>}
      </span>}
    </article>
  );
}

// The negotiation feature's additions to the Messages page.
export function useChatPriceExtras(): ChatExtras {
  const services = useServices();
  const { negotiations } = useNegotiation();
  return {
    panel: chat => <PricePanel chat={chat} />,
    timeline: chat => negotiations.filter(item => item.conversationId === chat.id).flatMap(negotiation => negotiation.offers.map(offer => ({
      createdAt: offer.createdAt, key: `offer-${offer.id}`,
      node: <OfferCard offer={offer} negotiation={negotiation} service={services.find(item => item.id === negotiation.serviceId)} chat={chat} /> as ReactNode,
    }))),
  };
}

export function OfferDialog() {
  const { offerForm, closeOfferForm, submitOffer } = useNegotiation();
  const { showToast } = useActions();
  const services = useServices();
  const dialog = useRef<HTMLDialogElement>(null);
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const form = offerForm;
  useEffect(() => {
    if (!form) { if (dialog.current?.open) dialog.current.close(); return; }
    setAmount(""); setMessage(""); setFeedback("");
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [form]);
  if (!form) return <dialog ref={dialog} className="app-modal" id="price-offer-modal" aria-labelledby="price-offer-title" />;
  const service = services.find(item => item.id === form.serviceId);
  const hideMessage = form.action === "proposal" && service?.negotiationMode !== "hybrid" && !form.chatProposal;
  const range = service?.priceType === "range";
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !event.currentTarget.reportValidity()) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || !/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(amount)) {
      showToast("Enter a price with no more than two decimal places.", "error");
      return;
    }
    setBusy(true); setFeedback("");
    const ok = await submitOffer(form as OfferForm, value, hideMessage ? "" : message.trim());
    setBusy(false);
    if (!ok) setFeedback("The price proposal could not be sent. Check the conversation and current offer status, then try again.");
  };
  return (
    <dialog ref={dialog} className={`app-modal${form.chatProposal ? " chat-price-sheet" : ""}`} id="price-offer-modal" aria-labelledby="price-offer-title" onClose={closeOfferForm}>
      <form className="modal-frame" id="price-offer-form" noValidate onSubmit={submit} aria-busy={busy}>
        <button className="modal-close" type="button" aria-label="Close" onClick={closeOfferForm}>×</button>
        <p className="eyebrow">PRICE NEGOTIATION</p>
        <h2 id="price-offer-title">{form.action === "counter" ? "Send a counteroffer" : form.action === "proposal" ? "Send a formal price proposal" : "Make a price offer"}</h2>
        <p className="modal-description" id="price-offer-description">{form.description
          || (form.action === "counter" ? "The other person must explicitly accept or reject your counteroffer." : "A price is only final after the other person explicitly accepts it.")}</p>
        {form.chatProposal && <section className="price-offer-service-summary" aria-label="Selected service">
          <strong id="price-offer-service-name">{service?.title || "Selected service"}</strong><span>Listed price <strong>{currency(service?.price ?? 0)}</strong></span></section>}
        <label>Proposed price (GH₵)<input id="price-offer-amount" type="number" min="0.01" max="99999999.99" step="0.01" required value={amount} onChange={event => setAmount(event.target.value)} /></label>
        {!hideMessage && <label>Message <span className="label-hint">{range ? "(required · state the exact scope included)"
          : service?.negotiationMode === "hybrid" ? "(optional · describe scope changes)" : "(optional · price only; listed scope stays the same)"}</span>
          <textarea id="price-offer-message" rows={3} maxLength={500} required={range} value={message} onChange={event => setMessage(event.target.value)}
            placeholder={range ? "Describe exactly what this quote includes, including the requested extras."
              : service?.negotiationMode === "hybrid" ? "Describe any agreed changes to the service scope." : "Add a note about your price offer."} /></label>}
        <p className="settings-feedback" id="price-offer-feedback" role="status" aria-live="polite" hidden={!feedback}>{feedback}</p>
        <button className="button button-primary modal-submit" id="price-offer-submit" type="submit" disabled={busy}>{form.chatProposal ? "Send Proposal" : "Send offer"}</button>
      </form>
    </dialog>
  );
}
