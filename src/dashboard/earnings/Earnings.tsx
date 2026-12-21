// The Estimated earnings section: booking results, earnings totals, the
// Paystack virtual wallet (withdraw, payout destinations, withdrawal history,
// ledger) and completed jobs with CSV export. Ported from renderEarnings,
// renderPayoutDashboard, renderPayoutBankOptions, refreshPayoutState, the
// #earnings-export, #payout-* handlers and the growth metrics in user.js.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { encode } from "../../lib/csv-utils";
import { metrics } from "../../lib/marketplace-growth-utils";
import { filterBookings } from "../../lib/marketplace-utils";
import { useActions } from "../actions";
import { BookingCard, type CardActions } from "../bookings/BookingCard";
import { useChatActions } from "../bookings/MyBookings";
import { useBookings } from "../bookings/state";
import { useDashboard } from "../Dashboard";
import { currency } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import {
  availableNote, bankMatches, clearIntent, FINAL_STATUSES, ledgerLabel, OPEN_STATUSES, payoutApi, readIntent, reconcileIntent,
  statusLabel, statusMessage, walletFeedback, writeIntent, type Bank, type PayoutError, type PayoutIntent, type PayoutState, type PayoutType,
} from "./data";

const money = (minor: unknown) => currency(Number(minor || 0) / 100);
const isFinal = (status?: string) => Boolean(status && FINAL_STATUSES.includes(status));

function useWallet(userId: string) {
  const [wallet, setWallet] = useState<PayoutState | null>(null);
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [feedback, setFeedback] = useState("Loading your payout details…");
  // Bumped on every successful load; the withdraw form closes on each one.
  const [loads, setLoads] = useState(0);

  // Resolves after the wallet is shown, or the error is in the status line.
  const refresh = useCallback(async (loadBanks: boolean, message?: string) => {
    try {
      const state = await payoutApi<PayoutState>();
      reconcileIntent(userId, state);
      setWallet(state);
      setLoads(count => count + 1);
      setFeedback(message ?? walletFeedback(state, currency));
      if (loadBanks && state.transfersEnabled) setBanks((await payoutApi<{ banks: Bank[] }>("POST", { action: "banks" })).banks);
    } catch (error) {
      console.error("Could not load provider payout details.", error);
      setFeedback((error as Error).message || "Payout details are temporarily unavailable.");
    }
  }, [userId]);
  return { wallet, banks, feedback, setFeedback, loads, refresh };
}

function DestinationForm({ hidden, banks, onSaved, setFeedback, formRef, typeRef }: {
  hidden: boolean;
  banks: Bank[] | null; onSaved(message: string): Promise<void>; setFeedback(message: string): void;
  formRef: React.RefObject<HTMLFormElement | null>; typeRef: React.RefObject<HTMLSelectElement | null>;
}) {
  const [type, setType] = useState<PayoutType>("nuban");
  const [bank, setBank] = useState("");
  const [saving, setSaving] = useState(false);
  const options = banks?.filter(item => bankMatches(item, type)) ?? [];
  const mobile = type === "mobile_money";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const chosen = options.find(item => item.code === bank);
    if (!chosen) { setFeedback("Choose a bank or mobile-money network."); return; }
    setSaving(true);
    setFeedback("Verifying and saving your payout destination…");
    try {
      await payoutApi("POST", {
        action: "recipient", type, bankCode: chosen.code, bankName: chosen.name,
        name: (form.elements.namedItem("name") as HTMLInputElement).value,
        accountNumber: (form.elements.namedItem("accountNumber") as HTMLInputElement).value,
      });
      form.reset();
      setType("nuban");
      setBank("");
      await onSaved("Payout destination saved securely with Paystack.");
    } catch (error) {
      console.error("Could not save the Paystack payout destination.", error);
      setFeedback((error as Error).message || "Could not save this payout destination.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="payout-form" id="payout-destination-form" ref={formRef} hidden={hidden} onSubmit={submit}>
      <h3>Add a payout destination</h3>
      <label>Destination type<select id="payout-type" name="type" required ref={typeRef} value={type} onChange={event => { setType(event.target.value as PayoutType); setBank(""); }}>
        <option value="nuban">Ghana bank account</option><option value="mobile_money">Ghana mobile money</option></select></label>
      <label>Bank or mobile network<select id="payout-bank" name="bank" required value={bank} onChange={event => setBank(event.target.value)}>
        {!banks ? <option value="">Loading destinations…</option>
          : options.length ? <><option value="">Choose a destination</option>{options.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</>
            : <option value="">No matching Paystack destinations are available</option>}
      </select></label>
      <label>Account holder name<input id="payout-name" name="name" autoComplete="name" maxLength={100} required /></label>
      <label id="payout-account-label">{mobile ? "Mobile-money number" : "Account number"}<input id="payout-account" name="accountNumber" inputMode="numeric" autoComplete="off" required placeholder={mobile ? "0241234567" : "Bank account number"} /></label>
      <button className="button button-outline" id="payout-recipient-submit" type="submit" disabled={saving} aria-busy={saving || undefined}>Save payout destination</button>
    </form>
  );
}

export function Earnings() {
  const { profile, page } = useDashboard();
  const { showToast } = useActions();
  const bookings = useBookings();
  const { load: marketLoad } = useMarketplace();
  const { wallet, banks, feedback, setFeedback, loads, refresh } = useWallet(profile.id);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [destinationOpen, setDestinationOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [inFlight, setInFlight] = useState(false);
  const [checking, setChecking] = useState("");
  const withdrawForm = useRef<HTMLFormElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const destinationForm = useRef<HTMLFormElement>(null);
  const typeSelect = useRef<HTMLSelectElement>(null);
  const focusAfterOpen = useRef<"amount" | "type" | null>(null);

  // The legacy page reloaded the wallet each time Earnings was opened.
  useEffect(() => { if (page === "earnings") void refresh(true); }, [page, refresh]);
  useEffect(() => setWithdrawOpen(false), [loads]);
  const recipients = wallet?.recipients ?? [];
  useEffect(() => {
    if (!recipients.some(item => item.id === recipient)) setRecipient(recipients[0]?.id ?? "");
  }, [recipients, recipient]);
  useEffect(() => {
    const target = focusAfterOpen.current === "amount" ? [withdrawForm.current, amountInput.current] : focusAfterOpen.current === "type" ? [destinationForm.current, typeSelect.current] : null;
    focusAfterOpen.current = null;
    if (!target?.[0]) return;
    target[0].scrollIntoView?.({ behavior: "smooth", block: "center" });
    target[1]?.focus({ preventScroll: true });
  }, [withdrawOpen, destinationOpen]);

  const balance = Number(wallet?.availableMinor || 0);
  const available = Math.max(0, balance);
  const transfers = Boolean(wallet?.transfersEnabled);
  const amountDisabled = available <= 0 || !transfers;
  // Transfers on and live: always offered. Test mode: only after Withdraw asks for one.
  const showDestination = transfers && (!wallet?.testMode || destinationOpen);
  const pendingMinor = Number(wallet?.pendingMinor || 0);
  const completed = bookings.bookings.filter(booking => bookings.isOwn(booking) && booking.status === "Completed");
  const providerName = (id: string) => marketLoad.state === "ready" ? marketLoad.data.providers.find(item => item.id === id)?.name || "" : "";
  const stats = metrics(bookings.bookings.filter(bookings.isOwn));
  const chatActions = useChatActions(providerName);
  // Completed jobs are the provider's own, so these customer actions never show.
  const customerOnly = () => {};
  const actions: CardActions = {
    decide: bookings.setStatus, cancelUnpaid: bookings.cancelUnpaid, cancelUnpaidAsCustomer: bookings.cancelUnpaidAsCustomer,
    pay: customerOnly, checkPayment: bookings.checkPayment, review: customerOnly, suggestTime: customerOnly, respondTime: bookings.respondTime, rebook: customerOnly, ...chatActions,
  };

  const exportJobs = () => {
    const rows = [["Service", "Customer", "Date", "Amount"], ...completed.map(booking => [booking.service, booking.customer || profile.name, booking.date, currency(booking.price)])];
    const url = URL.createObjectURL(new Blob([encode(rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = "skillflex-earnings.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Your completed earnings were exported.");
  };

  const openWithdraw = () => {
    if (!transfers || balance <= 0) return;
    if (!recipients.length) {
      setDestinationOpen(true);
      setFeedback("Add and verify a bank or mobile-money destination before withdrawing.");
      focusAfterOpen.current = "type";
      return;
    }
    if (!withdrawOpen) focusAfterOpen.current = "amount";
    setWithdrawOpen(!withdrawOpen);
  };

  const withdraw = async (event: FormEvent) => {
    event.preventDefault();
    if (inFlight) { setFeedback("Your withdrawal is already being submitted. Please wait for its status."); return; }
    const amountMinor = Math.round(Number(amount) * 100);
    if (!wallet || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > wallet.availableMinor) {
      setFeedback("Enter an amount within your available verified earnings.");
      return;
    }
    let intent: PayoutIntent;
    try {
      const saved = readIntent(profile.id);
      intent = saved?.recipientId === recipient && Number(saved.amountMinor) === amountMinor
        ? saved : { recipientId: recipient, amountMinor, idempotencyKey: crypto.randomUUID() };
      writeIntent(profile.id, intent);
    } catch (error) {
      console.error("Could not preserve the withdrawal retry key.", error);
      setFeedback("Your browser could not safely preserve this withdrawal request. Check your browser storage settings and try again.");
      return;
    }
    // Keeps the retry key while the server may still pay it; drops it once final.
    const settle = (reference: string, status?: string) => {
      intent.reference = reference;
      if (isFinal(status)) clearIntent(profile.id, reference);
      else writeIntent(profile.id, intent);
    };
    setInFlight(true);
    setFeedback("Submitting your withdrawal. Please wait; do not submit again.");
    try {
      const result = await payoutApi<{ reference: string; status: string }>("POST", { action: "withdraw", recipientId: recipient, amountMinor, idempotencyKey: intent.idempotencyKey });
      settle(result.reference, result.status);
      setAmount("");
      await refresh(false, statusMessage(result.status));
    } catch (error) {
      const failure = error as PayoutError;
      console.error("Could not submit a Paystack withdrawal.", failure);
      if (failure.reference) settle(failure.reference, failure.status);
      else if (failure.statusCode === 400 || failure.statusCode === 409) clearIntent(profile.id);
      await refresh(false, failure.message || "Could not submit the withdrawal. Check withdrawal history before retrying.");
    } finally {
      setInFlight(false);
    }
  };

  const check = async (reference: string) => {
    setChecking(reference);
    setFeedback("Checking the withdrawal with Paystack…");
    try {
      const result = await payoutApi<{ status: string }>("POST", { action: "check", reference });
      await refresh(false, statusMessage(result.status));
    } catch (error) {
      console.error("Could not check the Paystack withdrawal.", error);
      await refresh(false, (error as Error).message || "Could not check this withdrawal.");
    } finally {
      setChecking("");
    }
  };

  return (
    <>
      <div className="view-heading"><div><p className="eyebrow">YOUR SIDE HUSTLE</p><h1>Estimated earnings</h1><p>Customer-verified Paystack payments become available for withdrawal.</p></div>
        <button className="button button-outline" id="earnings-export" type="button" onClick={exportJobs}>Export completed jobs</button></div>
      <div id="growth-metrics" className="growth-metrics" aria-label="Your booking results">
        {([[stats.requests, "Requests received"], [stats.confirmed, "Confirmed or finished"], [stats.completed, "Completed jobs"], [stats.repeatCustomers, "Repeat customers"]] as const)
          .map(([value, label]) => <article key={label}><strong>{value}</strong><span>{label}</span></article>)}
      </div>
      <div className="earnings-summary-grid">
        <article className="earnings-hero earnings-total-card"><div><span>TOTAL EARNINGS · PAID COMPLETIONS</span>
          <strong id="earnings-total">{wallet ? money(Number(wallet.earnedMinor || 0) + pendingMinor) : "Loading…"}</strong>
          <small id="earnings-pending">{pendingMinor ? `${money(pendingMinor)} is waiting for customer completion verification.` : wallet ? "Verified earnings from customer-approved completed work." : "Loading your pending earnings…"}</small>
        </div><span className="earnings-illustration">GH₵</span></article>
        <article className="earnings-hero earnings-available-card"><div><span>AVAILABLE BALANCE</span>
          <strong id="earnings-available">{wallet ? money(balance) : "Loading…"}</strong>
          <small id="earnings-available-note">{availableNote(wallet)}</small>
          <button className="button button-primary" id="payout-withdraw-open" type="button" disabled={available <= 0 || !transfers} onClick={openWithdraw}>Withdraw</button>
          <form className="payout-form payout-withdraw-form" id="payout-withdraw-form" ref={withdrawForm} hidden={!withdrawOpen} onSubmit={withdraw}>
            <h3>Withdraw earnings</h3>
            <label>Payout destination<select id="payout-recipient" name="recipient" required disabled={inFlight} value={recipient} onChange={event => setRecipient(event.target.value)}>
              {recipients.length ? recipients.map(item => <option key={item.id} value={item.id}>{item.bank_name} · ending {item.account_last_four}</option>)
                : <option value="">Add a payout destination first</option>}
            </select></label>
            <label>Amount (GH₵)<input id="payout-amount" ref={amountInput} name="amount" type="number" min="0.01" step="0.01" inputMode="decimal" required
              max={(available / 100).toFixed(2)} disabled={amountDisabled || inFlight} value={amount} onChange={event => setAmount(event.target.value)} /></label>
            <button className="button button-primary" id="payout-withdraw-submit" type="submit" disabled={inFlight || amountDisabled || !recipients.length} aria-busy={inFlight || undefined}>Confirm withdrawal</button>
          </form>
        </div><span className="earnings-illustration">GH₵</span></article>
      </div>
      <div className="payout-wallet-metrics" aria-label="Virtual wallet balances">
        <article><span>Pending verification</span><strong id="wallet-pending">{money(wallet?.pendingMinor)}</strong></article>
        <article><span>Reserved withdrawals</span><strong id="wallet-reserved">{money(wallet?.reservedMinor)}</strong></article>
        <article><span>Withdrawn</span><strong id="wallet-withdrawn">{money(wallet?.withdrawnMinor)}</strong></article>
      </div>
      <section className="panel payout-panel" aria-labelledby="payout-heading">
        <div className="panel-heading"><div><h2 id="payout-heading">Virtual wallet activity</h2><p>Withdraw only from your available verified earnings. Pending amounts cannot be withdrawn.</p></div></div>
        <p className="payout-feedback" id="payout-feedback" role="status" aria-live="polite">{feedback}</p>
        <div className="payout-destination-list" id="payout-destination-list">
          {wallet && (recipients.length ? recipients.map(item => <div key={item.id} className="payout-destination"><span><strong>{item.name}</strong>
            <small>{item.recipient_type === "nuban" ? "Bank" : "Mobile money"} · {item.bank_name} · ending {item.account_last_four}</small></span></div>)
            : <p className="payout-feedback">No payout destinations saved yet.</p>)}
        </div>
        <DestinationForm hidden={!showDestination} banks={banks} setFeedback={setFeedback} onSaved={message => refresh(false, message)} formRef={destinationForm} typeRef={typeSelect} />
        <div className="payout-history"><h3>Withdrawal history</h3><div id="payout-history-list" className={wallet ? "payout-history-list" : undefined}>
          {wallet && (wallet.withdrawals.length ? wallet.withdrawals.map(item => <div key={item.reference} className="payout-history-row">
            <span>{money(item.amount_minor)}<small>{new Date(item.created_at).toLocaleString()}{item.gateway_message ? ` · ${item.gateway_message}` : ""}</small></span>
            <span><span className="payout-history-status">{statusLabel(item.status)}</span>
              {OPEN_STATUSES.includes(item.status) && transfers && <button className="subtle-button" type="button" data-payout-check={item.reference}
                disabled={checking === item.reference} aria-busy={checking === item.reference || undefined} onClick={() => void check(item.reference)}>Check status</button>}</span>
          </div>) : <p className="payout-feedback">No withdrawals yet.</p>)}
        </div></div>
        <div className="payout-history"><h3>Transaction ledger</h3><div id="payout-ledger-list" className={wallet ? "payout-history-list" : undefined}>
          {wallet && (wallet.ledger?.length ? wallet.ledger.map((entry, index) => {
            const amountMinor = Number(entry.amount_minor);
            const text = entry.entry_type === "payment_deposit" ? money(Math.abs(amountMinor)) : `${amountMinor >= 0 ? "+" : "-"}${money(Math.abs(amountMinor))}`;
            return <div key={`${entry.reference}-${entry.entry_type}-${index}`} className="payout-history-row"><span>{ledgerLabel(entry.entry_type)}
              <small>{new Date(entry.created_at).toLocaleString()} · <span className="payout-ledger-reference">{entry.reference}</span></small></span>
              <span className="payout-ledger-amount">{text}</span></div>;
          }) : <p className="payout-feedback">No wallet transactions yet.</p>)}
        </div></div>
      </section>
      <div className="section-heading"><div><h2>Completed jobs</h2><p>Only completed work verified by the customer is marked Paid.</p></div></div>
      <div className="booking-list" id="earnings-list">
        {filterBookings(completed, { direction: "received", ownId: profile.id }).map(booking => <BookingCard key={booking.id} booking={booking} providerView
          providerName={providerName(booking.providerId)} busy={bookings.pendingIds.has(booking.id)} notice={bookings.notices[booking.id]} canStartWork={false} actions={actions} />)}
      </div>
    </>
  );
}
