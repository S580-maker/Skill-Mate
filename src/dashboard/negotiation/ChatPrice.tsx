// Price negotiation inside a chat: one price line under the chat's header, the
// offer cards in its timeline, the price actions behind the + button, and the
// sheets for an offer and an itemised quote. The database decides what is
// allowed (private minimums, one waiting offer, who may answer); this only
// offers actions it would accept.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Modal } from "../account/Modal";
import { useBookingRequest } from "../bookings/BookingRequest";
import type { Booking } from "../bookings/data";
import { useBookings } from "../bookings/state";
import { useDashboard } from "../Dashboard";
import type { MarketService } from "../marketplace/data";
import { currency, priceLabel } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import type { Chat } from "../messages/data";
import type { ChatAction, ChatExtras } from "../messages/Messages";
import { useMessages } from "../messages/state";
import { MAX_ITEM_LABEL, MAX_QUOTE_ITEMS, parseAmount, parseQuote, quoteMessage, quoteTotal } from "./quote";
import { useNegotiation, type Negotiation, type Offer, type OfferForm } from "./state";

const FINISHED = ["Cancelled", "Declined", "Completed"];
const STATUS: Record<string, string> = { pending: "Pending", accepted: "Accepted", countered: "Countered", rejected: "Declined", withdrawn: "Withdrawn" };

// Plain difference from the listed price, inDrive-style: no mental maths.
export function differenceText(amount: number, listed: number, yours = false): string {
  const diff = Math.round((listed - amount) * 100) / 100;
  if (diff > 0) return `${currency(diff)} below ${yours ? "your " : ""}listed price`;
  if (diff < 0) return `${currency(-diff)} above ${yours ? "your " : ""}listed price`;
  return "Same as listed price";
}

type Deal = {
  service: MarketService; own: boolean;
  // The current price round, and the booking it belongs to.
  negotiation?: Negotiation; pending?: Offer; booking?: Booking;
  agreed: boolean; canOffer: boolean;
};

// What the two students can do about each service either of them offers.
function useDeals() {
  const { profile } = useDashboard();
  const { load } = useMarketplace();
  const { negotiations } = useNegotiation();
  const { bookings } = useBookings();
  const services = load.state === "ready" ? load.data.services : [];
  return (chat: Chat): Deal[] => services.filter(service => service.providerId === profile.id || service.providerId === chat.otherId).flatMap(service => {
    const own = service.providerId === profile.id;
    const customerId = own ? chat.otherId : profile.id;
    const latest = negotiations.find(item => item.serviceId === service.id && item.customerId === customerId);
    if (!service.active && !latest) return [];
    const linked = latest && bookings.find(item => item.priceNegotiationId === latest.id);
    const finished = Boolean(linked && FINISHED.includes(linked.status));
    // A finished order keeps its price; the next one starts a new round.
    const negotiation = finished ? undefined : latest;
    const booking = finished ? undefined : linked ?? bookings.find(item => item.serviceId === service.id && item.customerId === customerId && !item.groupId && !item.priceNegotiationId && !FINISHED.includes(item.status));
    const pending = negotiation?.offers.find(offer => offer.status === "pending");
    const agreed = negotiation?.state === "agreed";
    const accepted = Boolean(booking && (booking.providerAcceptedAt || booking.status !== "Pending"));
    return [{ service, own, negotiation, pending, booking, agreed, canOffer: service.active && service.negotiationMode !== "fixed" && !pending && !agreed && !accepted }];
  });
}

// The service this chat is about: a waiting offer first, then the latest price
// round, a current booking, and otherwise one whose price is open.
function currentDeal(deals: Deal[], negotiations: Negotiation[]): Deal | undefined {
  const recent = [...deals].filter(deal => deal.negotiation).sort((left, right) => negotiations.indexOf(left.negotiation!) - negotiations.indexOf(right.negotiation!));
  return deals.find(deal => deal.pending) ?? recent[0] ?? deals.find(deal => deal.booking)
    ?? deals.find(deal => deal.canOffer && !deal.own) ?? deals.find(deal => !deal.own) ?? deals.find(deal => deal.canOffer) ?? deals[0];
}

const offerFor = (deal: Deal, chat: Chat): OfferForm => ({
  providerId: deal.service.providerId, serviceId: deal.service.id, action: "offer", negotiationId: deal.negotiation?.id,
  // A round started in another chat with this student continues there.
  conversationId: deal.negotiation?.conversationId ?? chat.id,
});
const counterFor = (negotiation: Negotiation, offer: Offer): OfferForm => ({
  providerId: negotiation.providerId, serviceId: negotiation.serviceId, action: "counter", negotiationId: negotiation.id, offerId: offer.id, conversationId: negotiation.conversationId,
});

function PriceLine({ chat, deal }: { chat: Chat; deal: Deal }) {
  const { profile } = useDashboard();
  const { openOfferForm } = useNegotiation();
  const { openBooking } = useBookingRequest();
  const { setActive } = useMessages();
  const { service, own, negotiation, pending, booking, agreed } = deal;
  const elsewhere = negotiation && negotiation.conversationId !== chat.id;
  const canBook = !own && service.active && !booking && (agreed || service.negotiationMode === "fixed");
  const book = () => openBooking(service.providerId, service.id, agreed && negotiation ? {
    id: negotiation.id, providerId: negotiation.providerId, serviceId: negotiation.serviceId, customerId: negotiation.customerId,
    agreedPrice: negotiation.agreedPrice ?? 0, agreedScope: negotiation.agreedScope, listedPrice: negotiation.listedPrice,
  } : null);
  const status = pending ? pending.proposerId === profile.id ? `Waiting for ${chat.name}` : "Offer to answer" : booking ? `Booking ${booking.status.toLowerCase()}` : "";
  return (
    <section className="price-line" aria-label="Service price">
      <span className="price-line-copy">
        <strong>{service.title}</strong>
        <span className="price-line-price">
          {agreed ? <><b>{currency(negotiation!.agreedPrice ?? 0)} agreed</b> · {currency(negotiation!.listedPrice)} listed</>
            : <><b>{priceLabel(service)}</b>{service.negotiationMode === "fixed" ? " · Fixed price"
              : deal.canOffer && <> · <button type="button" className="price-line-negotiate" onClick={() => openOfferForm(offerFor(deal, chat))}>Negotiate</button></>}</>}
        </span>
      </span>
      {pending && elsewhere ? <button type="button" className="button button-small button-outline" onClick={() => setActive(negotiation.conversationId)}>View offer</button>
        : status && <span className="price-line-status" data-status={pending ? "pending" : ""}>{status}</span>}
      {canBook && <button type="button" className="button button-small button-primary" onClick={book}>Book</button>}
    </section>
  );
}

function QuoteItems({ items }: { items: NonNullable<ReturnType<typeof parseQuote>> }) {
  return <dl className="offer-quote">{items.map((item, index) => <div key={index}><dt>{item.label}</dt><dd>{currency(item.amount)}</dd></div>)}</dl>;
}

// One card per price round: the latest offer, with earlier ones folded away.
function OfferCard({ negotiation, service, chat }: { negotiation: Negotiation; service?: MarketService; chat: Chat }) {
  const { profile } = useDashboard();
  const { decide, deciding, openOfferForm, withdraw } = useNegotiation();
  const [confirmingWithdraw, setConfirmingWithdraw] = useState(false);
  const offers = negotiation.offers;
  const offer = (negotiation.state === "agreed" && offers.find(item => item.id === negotiation.acceptedOfferId)) || offers.at(-1)!;
  const earlier = offers.filter(item => item.id !== offer.id);
  const mine = offer.proposerId === profile.id;
  const agreed = negotiation.state === "agreed";
  const canAnswer = offer.status === "pending" && !mine && !agreed && service?.negotiationMode !== "fixed";
  const minimum = negotiation.providerId === profile.id && service?.minimumPrice != null ? Number(service.minimumPrice) : 0;
  const tooLow = canAnswer && offer.amount < minimum;
  const items = parseQuote(offer.message, offer.amount);
  const busy = deciding === offer.id;
  const context = `${service?.title || "Service"} · ${currency(negotiation.listedPrice)} listed · ${differenceText(agreed ? negotiation.agreedPrice ?? offer.amount : offer.amount, negotiation.listedPrice, negotiation.providerId === profile.id && !mine)}`;
  const history = earlier.length > 0 && (
    <details className="offer-history"><summary>Earlier offers ({earlier.length})</summary>
      <ul>{earlier.map(item => <li key={item.id}><span>{item.proposerId === profile.id ? "You" : chat.name}</span><strong>{currency(item.amount)}</strong><span>{STATUS[item.status] || item.status}</span></li>)}</ul></details>);
  if (agreed) return (
    <article className="offer-card" data-price-offer-id={offer.id} data-status="agreed" aria-label="Price agreed">
      <div className="offer-top"><span className="offer-who">✓ Price agreed</span></div>
      <strong className="offer-amount">{currency(negotiation.agreedPrice ?? offer.amount)}</strong>
      <small className="offer-context">{context}</small>
      {negotiation.customerId === profile.id && negotiation.listedPrice > (negotiation.agreedPrice ?? offer.amount) && <small className="offer-saved">You saved {currency(negotiation.listedPrice - (negotiation.agreedPrice ?? offer.amount))}</small>}
      {items && <QuoteItems items={items} />}
      {history}
    </article>
  );
  return (
    <article className={`offer-card${mine ? " offer-mine" : ""}`} data-price-offer-id={offer.id} data-status={offer.status} aria-label={`Price offer for ${service?.title || "service"}`}>
      <div className="offer-top"><span className="offer-who">{mine ? items ? "Your quote" : "Your offer" : `${chat.name}’s ${items ? "quote" : "offer"}`}</span><span className="offer-status">{STATUS[offer.status] || offer.status}</span></div>
      <strong className="offer-amount">{currency(offer.amount)}</strong>
      <small className="offer-context">{context}</small>
      {items ? <QuoteItems items={items} /> : offer.message && <p className="offer-note">{offer.message}</p>}
      {canAnswer && <div className="offer-actions">
        <button type="button" className="button button-small button-primary" disabled={busy || tooLow} onClick={() => decide(negotiation.id, offer.id, "accept")}>Accept</button>
        <button type="button" className="button button-small button-outline" disabled={busy} onClick={() => openOfferForm(counterFor(negotiation, offer))}>Counter</button>
        <button type="button" className="button button-small button-outline offer-decline" disabled={busy} onClick={() => decide(negotiation.id, offer.id, "reject")}>Decline</button>
      </div>}
      {tooLow && <small className="offer-minimum">Below your minimum of {currency(minimum)}. Counter or decline.</small>}
      {mine && offer.status === "pending" && !agreed && (confirmingWithdraw
        ? <div className="offer-withdraw-confirm"><p>Withdraw your {currency(offer.amount)} offer?</p><div className="offer-actions offer-actions-two">
            <button type="button" className="button button-small button-primary" disabled={busy} onClick={() => withdraw(negotiation.id, offer.id)}>Yes, withdraw</button>
            <button type="button" className="button button-small button-outline" disabled={busy} onClick={() => setConfirmingWithdraw(false)}>Keep offer</button></div></div>
        : <><small className="offer-waiting">Waiting for {chat.name}. We’ll notify you when they reply.</small>
            <button type="button" className="button button-small button-outline offer-withdraw" disabled={busy} onClick={() => setConfirmingWithdraw(true)}>Withdraw offer</button></>)}
      {history}
    </article>
  );
}

// The negotiation feature's additions to the Messages page.
export function useChatPriceExtras(): ChatExtras {
  const { load } = useMarketplace();
  const { negotiations, openOfferForm } = useNegotiation();
  const { profile } = useDashboard();
  const { bookings, showBooking } = useBookings();
  const dealsFor = useDeals();
  const services = load.state === "ready" ? load.data.services : [];
  return {
    panel: chat => { const deal = currentDeal(dealsFor(chat), negotiations); return deal ? <PriceLine chat={chat} deal={deal} /> : null; },
    timeline: chat => negotiations.filter(item => item.conversationId === chat.id && item.offers.length).map(negotiation => ({
      createdAt: negotiation.offers.at(-1)!.createdAt, key: `offers-${negotiation.id}`,
      node: <OfferCard negotiation={negotiation} service={services.find(item => item.id === negotiation.serviceId)} chat={chat} /> as ReactNode,
    })),
    actions: chat => {
      const deals = dealsFor(chat);
      const current = currentDeal(deals, negotiations);
      const first = (list: Deal[]) => [...list].sort((left, right) => Number(right === current) - Number(left === current));
      const actions: ChatAction[] = [];
      const pendingDeal = deals.find(deal => deal.pending);
      if (pendingDeal) {
        actions.push({ key: "offer-pending", label: `Offer pending — waiting for ${pendingDeal.pending!.proposerId === profile.id ? chat.name : "you"}`, hint: pendingDeal.service.title, disabled: true, onSelect: () => {} });
      }
      // Offers are only ever on the other person's services, never your own.
      const open = pendingDeal ? [] : first(deals.filter(deal => deal.canOffer && !deal.own));
      if (open.length) {
        const forms = open.map(deal => offerFor(deal, chat));
        actions.push({ key: "offer", label: "Make an offer", hint: "Propose a price", onSelect: () => openOfferForm({ ...forms[0], options: forms.length > 1 ? forms : undefined }) });
      }
      // A quote can also answer the customer's waiting offer.
      const quotable = first(deals.filter(deal => deal.own && (deal.canOffer || (deal.pending && deal.pending.proposerId !== profile.id && deal.service.negotiationMode !== "fixed"))));
      if (quotable.length) {
        const forms = quotable.map(deal => ({ ...(deal.pending && deal.negotiation ? counterFor(deal.negotiation, deal.pending) : offerFor(deal, chat)), quote: true }));
        actions.push({ key: "quote", label: "Send an itemised quote", hint: "List labour, materials or transport", onSelect: () => openOfferForm({ ...forms[0], options: forms.length > 1 ? forms : undefined }) });
      }
      const booking = current?.booking ?? bookings.find(item => !FINISHED.includes(item.status)
        && ((item.customerId === profile.id && item.providerId === chat.otherId) || (item.providerId === profile.id && item.customerId === chat.otherId)));
      if (booking) actions.push({ key: "booking", label: "View booking details", hint: booking.service, onSelect: () => void showBooking(booking.id) });
      return actions;
    },
  };
}

export function OfferDialog() {
  const { offerForm, closeOfferForm } = useNegotiation();
  return (
    <Modal id="price-offer-modal" className="chat-price-sheet" open={Boolean(offerForm)} onClose={closeOfferForm} labelledBy="price-offer-title">
      {offerForm && <OfferSheet key={`${offerForm.serviceId}:${offerForm.offerId}:${Boolean(offerForm.quote)}`} form={offerForm} />}
    </Modal>
  );
}

type Line = { id: number; label: string; amount: string };

function OfferSheet({ form: opened }: { form: OfferForm }) {
  const { profile } = useDashboard();
  const { negotiations, submitOffer } = useNegotiation();
  const { load } = useMarketplace();
  const services = load.state === "ready" ? load.data.services : [];
  const [serviceId, setServiceId] = useState(opened.serviceId);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([{ id: 1, label: "Labour", amount: "" }, { id: 2, label: "", amount: "" }]);
  const [problem, setProblem] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // After the dialog has opened, which focuses its close button.
  useEffect(() => { const timer = window.setTimeout(() => field.current?.focus(), 0); return () => window.clearTimeout(timer); }, []);

  const form = opened.options?.find(item => item.serviceId === serviceId) ?? opened;
  const service = services.find(item => item.id === form.serviceId);
  const provider = form.providerId === profile.id;
  const answered = form.offerId ? negotiations.find(item => item.id === form.negotiationId)?.offers.find(item => item.id === form.offerId) : undefined;
  // A provider's price on a range service must say what it includes.
  const scope = provider && service?.priceType === "range" && !form.quote;
  const listed = service ? Number(service.price) : 0;
  const parsed = parseAmount(amount);
  // Customers never offer above the listed price; a provider countering on a
  // range service may, so the cap only applies to the customer side.
  const amountProblem = form.quote ? "" : parsed === null || parsed <= 0 ? "Enter an amount above GH₵0"
    : !provider && listed > 0 && parsed > listed ? `That’s above the listed price of ${currency(listed)}` : "";
  const difference = !form.quote && parsed !== null && parsed > 0 && listed > 0
    ? parsed === listed ? "Same as listed price — you can book right away"
      : parsed < listed ? `${differenceText(parsed, listed)} (${Math.round((listed - parsed) / listed * 100)}% less)`
        : differenceText(parsed, listed) : "";
  const suggestions = !provider && !form.quote && listed > 0
    ? [10, 20, 30].map(percent => ({ percent, value: Math.max(1, Math.round(listed * (100 - percent) / 100)) })).filter((item, index, list) => item.value < listed && list.findIndex(other => other.value === item.value) === index)
    : [];
  const filled = lines.filter(line => line.label.trim() || line.amount.trim());
  const total = quoteTotal(filled.map(line => ({ label: line.label, amount: parseAmount(line.amount) ?? 0 })));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    let value: number | null, message = note.trim();
    if (form.quote) {
      if (!filled.length || filled.some(line => !line.label.trim() || parseAmount(line.amount) === null)) { setProblem("Give every item a name and an amount with no more than two decimals."); return; }
      const items = filled.map(line => ({ label: line.label.trim(), amount: parseAmount(line.amount)! }));
      value = quoteTotal(items);
      message = quoteMessage(items);
    } else value = parseAmount(amount);
    if (!form.quote && amountProblem) { setTouched(true); setProblem(amountProblem); return; }
    if (value === null || value > 99999999.99) { setProblem("Enter a price with no more than two decimals."); return; }
    if (scope && !message) { setProblem("Say what this price includes."); return; }
    const minimum = provider && service?.minimumPrice != null ? Number(service.minimumPrice) : 0;
    if (value < minimum) { setProblem(`Your minimum for this service is ${currency(minimum)}.`); return; }
    setProblem("");
    setSending(true);
    const failure = await submitOffer(form, value, message);
    // The sheet closes itself once the offer is saved.
    setSending(false);
    if (failure) setProblem(failure);
  };
  const change = (id: number, patch: Partial<Line>) => setLines(list => list.map(line => line.id === id ? { ...line, ...patch } : line));

  return (
    <form id="price-offer-form" className="offer-form" noValidate onSubmit={event => void submit(event)} aria-busy={sending}>
      <h2 id="price-offer-title">{form.quote ? "Send a quote" : form.action === "counter" ? "Counter offer" : "Make an offer"}</h2>
      {opened.options
        ? <label>Service<select id="price-offer-service" value={form.serviceId} onChange={event => { setServiceId(event.target.value); setProblem(""); }}>
          {opened.options.map(item => { const option = services.find(entry => entry.id === item.serviceId); return <option key={item.serviceId} value={item.serviceId}>{option ? `${option.title} · ${priceLabel(option)}` : "Service"}</option>; })}</select></label>
        : <strong className="offer-form-service">{service?.title || "Service"}</strong>}
      <p className="offer-form-price">Listed price <strong>{service ? priceLabel(service) : "—"}</strong>{answered && <> · Their offer <strong>{currency(answered.amount)}</strong></>}</p>
      {form.quote ? <>
        <div className="quote-lines">{lines.map((line, index) => (
          <div className="quote-line" key={line.id}>
            <input ref={index === 0 ? field : undefined} aria-label={`Item ${index + 1}`} placeholder={index ? "Materials, transport…" : "Labour"} maxLength={MAX_ITEM_LABEL} value={line.label} onChange={event => change(line.id, { label: event.target.value })} />
            <input aria-label={`Amount for item ${index + 1}`} inputMode="decimal" placeholder="0.00" autoComplete="off" value={line.amount} onChange={event => change(line.id, { amount: event.target.value })} />
            <button type="button" aria-label={`Remove item ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines(list => list.filter(item => item.id !== line.id))}>×</button>
          </div>))}</div>
        {lines.length < MAX_QUOTE_ITEMS && <button type="button" className="subtle-button quote-add" onClick={() => setLines(list => [...list, { id: Math.max(...list.map(item => item.id)) + 1, label: "", amount: "" }])}>+ Add item</button>}
        <p className="quote-total">Total <strong id="quote-total">{currency(total)}</strong></p>
      </> : <>
        <label className="offer-form-amount">{form.action === "counter" ? "Your price" : "Your offer"}<span><span aria-hidden="true">GH₵</span>
          <input ref={field} id="price-offer-amount" inputMode="decimal" autoComplete="off" placeholder={listed ? `e.g. ${Math.max(1, Math.round(listed * 0.8))}` : "e.g. 80"} value={amount}
            aria-invalid={Boolean(touched && amountProblem)} aria-describedby="price-offer-hint"
            onBlur={() => setTouched(true)} onChange={event => { setAmount(event.target.value); setProblem(""); }} /></span></label>
        {suggestions.length > 0 && <div className="offer-suggestions" role="group" aria-label="Suggested offers">
          {suggestions.map(item => <button key={item.percent} type="button" className="offer-chip" aria-pressed={parsed === item.value}
            onClick={() => { setAmount(String(item.value)); setTouched(true); setProblem(""); }}>{currency(item.value)}<small>{item.percent}% less</small></button>)}
        </div>}
        <p className="offer-form-hint" id="price-offer-hint" role={touched && amountProblem ? "alert" : undefined} data-state={touched && amountProblem ? "error" : "info"}>
          {touched && amountProblem ? amountProblem : difference}</p>
        <label>{scope ? "What does this price include?" : <span>Note <span className="label-hint">(optional)</span></span>}
          <textarea id="price-offer-message" rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
      </>}
      <p className="settings-feedback" id="price-offer-feedback" role="alert" data-state="error" hidden={!problem}>{problem}</p>
      <button className="button button-primary modal-submit" id="price-offer-submit" type="submit" disabled={sending || (!form.quote && Boolean(amountProblem))}>{sending ? "Sending…" : form.quote ? "Send quote" : "Send offer"}</button>
    </form>
  );
}
