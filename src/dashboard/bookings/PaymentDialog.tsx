// Secure checkout for an accepted booking: the server quote, Paystack inline
// checkout, and verification that waits for Paystack's webhook. Ported from
// openBookingPayment, openPaystackInline, finishPaystackPayment and the
// #payment-submit handler in user.js. Amounts always come from the server.
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useActions } from "../actions";
import { formatMinor, isAwaitingPayment, isTerminal, requestPayment, terminalPaymentMessage, type Booking } from "./data";
import { useBookings } from "./state";

type Quote = { feeBasisPoints: number; serviceAmountMinor: number; bookingFeeMinor: number; totalAmountMinor: number; currency: string; paymentAvailable: boolean };
type Initialization = { reference: string; publicKey: string; email: string; totalAmountMinor: number; serviceAmountMinor: number; bookingFeeMinor: number; currency: string; testMode: boolean };
type Paystack = { setup(options: Record<string, unknown>): { openIframe(): void } };
type Feedback = { message: string; state: "info" | "error" | "loading" };

export type PaymentDialogHandle = { open(booking: Booking, providerName: string): void };

const unavailable = { service: "Unavailable", fee: "Unavailable", total: "Unavailable" };

export const PaymentDialog = forwardRef<PaymentDialogHandle>(function PaymentDialog(_props, ref) {
  const { showToast } = useActions();
  const { bookings, refresh } = useBookings();
  const dialog = useRef<HTMLDialogElement>(null);
  const bookingId = useRef("");
  const initialization = useRef<Initialization | null>(null);
  const verifying = useRef<Promise<void> | null>(null);
  const bookingsRef = useRef(bookings);
  bookingsRef.current = bookings;
  const [title, setTitle] = useState("Your accepted service");
  const [rate, setRate] = useState("5%");
  const [amounts, setAmounts] = useState({ service: "—", fee: "—", total: "—" });
  const [submit, setSubmit] = useState({ label: "Loading payment details…", disabled: true, busy: false });
  const [feedback, setFeedback] = useState<Feedback>({ message: "", state: "info" });
  const say = (message: string, state: Feedback["state"] = "info") => setFeedback({ message, state });
  const show = () => { if (!dialog.current?.open) dialog.current?.showModal(); };
  const hide = () => dialog.current?.close();

  // A booking that was cancelled or declined meanwhile closes checkout.
  const closeIfTerminal = (paymentStatus = "unknown", latest: Booking[] | null = null) => {
    const booking = (latest || bookingsRef.current).find(item => item.id === bookingId.current);
    if (!isTerminal(booking)) return false;
    initialization.current = null;
    hide(); say("");
    showToast(terminalPaymentMessage(booking, paymentStatus), paymentStatus === "paid" ? "error" : "info");
    return true;
  };

  const finish = (reference: string, waitForWebhook: boolean) => {
    if (verifying.current) return verifying.current;
    verifying.current = (async () => {
      const attempts = waitForWebhook ? 6 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        try {
          const result = await requestPayment("/api/payments/verify", { reference });
          if (result.status === "paid") {
            if (closeIfTerminal("paid", await refresh())) return;
            hide(); initialization.current = null;
            showToast("Payment confirmed. Your booking is confirmed.", "success");
            return;
          }
          if (["failed", "review", "refunded", "partially_refunded"].includes(result.status)) {
            if (closeIfTerminal(result.status, await refresh())) return;
            initialization.current = null;
            show();
            say(result.status === "failed" ? "The payment did not go through. You can try again." : "Your payment needs attention. Please contact Skillmate support.", "error");
            setSubmit({ label: "Try payment again", disabled: result.status !== "failed", busy: false });
            return;
          }
          if (attempt + 1 < attempts) {
            say("Payment received. Waiting for Paystack’s secure confirmation…", "loading");
            await new Promise(resolve => setTimeout(resolve, 2000));
            continue;
          }
          if (closeIfTerminal(result.status, await refresh())) return;
          show();
          say("Payment is still processing. You can check again from My bookings.");
          setSubmit({ label: "Check payment", disabled: false, busy: false });
          return;
        } catch (error) {
          console.error("Could not confirm the Paystack payment.", error);
          if (closeIfTerminal()) return;
          show();
          say("We couldn’t confirm payment yet. Check My bookings before trying again.", "error");
          setSubmit({ label: "Check payment", disabled: false, busy: false });
          return;
        }
      }
    })().finally(() => { verifying.current = null; });
    return verifying.current;
  };

  const openPaystack = (init: Initialization) => {
    const paystack = (window as unknown as { PaystackPop?: Paystack }).PaystackPop;
    if (!paystack?.setup) { show(); say("Paystack checkout could not load. Check your connection and try again.", "error"); return; }
    let started = false;
    const verify = (wait: boolean) => { if (started) return; started = true; void finish(init.reference, wait).finally(() => { started = false; }); };
    try {
      paystack.setup({
        key: init.publicKey, email: init.email, amount: init.totalAmountMinor, currency: init.currency, ref: init.reference,
        channels: ["card", "mobile_money"], callback: () => verify(true), onClose: () => verify(false),
      }).openIframe();
    } catch (error) {
      console.error("Could not open the Paystack inline checkout.", error);
      show(); say("Paystack checkout could not open. Please try again.", "error");
    }
  };

  useImperativeHandle(ref, () => ({
    async open(booking: Booking, providerName: string) {
      if (!isAwaitingPayment(booking)) return;
      bookingId.current = booking.id;
      initialization.current = null;
      setTitle(`${booking.service} with ${providerName || "your provider"}`);
      setAmounts({ service: "Loading…", fee: "Loading…", total: "Loading…" });
      setSubmit({ label: "Loading payment details…", disabled: true, busy: false });
      say("");
      show();
      try {
        const quote = await requestPayment<Quote>("/api/payments/quote", { bookingId: booking.id });
        setRate(`${(quote.feeBasisPoints / 100).toFixed(2).replace(/\.?0+$/, "")}%`);
        setAmounts({ service: formatMinor(quote.serviceAmountMinor, quote.currency), fee: formatMinor(quote.bookingFeeMinor, quote.currency), total: formatMinor(quote.totalAmountMinor, quote.currency) });
        if (!quote.paymentAvailable) {
          say("Prices are shown, but checkout is unavailable until Paystack test keys are configured on the server.", "error");
          setSubmit({ label: "Payment unavailable", disabled: true, busy: false });
          return;
        }
        setSubmit({ label: "Pay now", disabled: false, busy: false });
      } catch (error) {
        console.error("Could not load a secure booking payment quote.", error);
        setAmounts(unavailable);
        say((error as Error).message, "error");
        setSubmit({ label: "Payment unavailable", disabled: true, busy: false });
      }
    },
  }));

  const pay = async () => {
    if (submit.disabled || verifying.current) return;
    setSubmit(current => ({ ...current, disabled: true, busy: true }));
    try {
      if (initialization.current) {
        if (submit.label === "Check payment") await finish(initialization.current.reference, true);
        else { hide(); openPaystack(initialization.current); }
        return;
      }
      if (!bookingId.current) throw new Error("Choose an accepted booking to continue.");
      say("Preparing your secure test-mode checkout…", "loading");
      const init = await requestPayment<Initialization>("/api/payments/initialize", { bookingId: bookingId.current });
      if (!init.testMode || !Number.isSafeInteger(init.totalAmountMinor) || init.totalAmountMinor !== init.serviceAmountMinor + init.bookingFeeMinor) {
        throw new Error("Payment details could not be securely verified.");
      }
      initialization.current = init;
      say("Choose Mobile Money or card in the secure Paystack checkout.");
      setSubmit(current => ({ ...current, label: "Continue to secure payment" }));
      hide();
      openPaystack(init);
    } catch (error) {
      console.error("Could not start the Skillmate payment checkout.", error);
      say((error as Error).message || "Could not start payment. Please try again.", "error");
    } finally {
      setSubmit(current => ({ ...current, busy: false, disabled: current.disabled && (Boolean(verifying.current) || !dialog.current?.open) }));
    }
  };

  return (
    <dialog ref={dialog} className="app-modal payment-modal" id="payment-modal" aria-labelledby="payment-title">
      <div className="modal-frame">
        <button className="modal-close" type="button" aria-label="Close payment" onClick={hide}>×</button>
        <p className="eyebrow">SECURE CHECKOUT · TEST MODE</p>
        <h2 id="payment-title">Complete your booking</h2>
        <p className="modal-description" id="payment-service-name">{title}</p>
        <section className="payment-breakdown" aria-label="Payment breakdown">
          <div className="payment-line"><span>Agreed service price</span><strong id="payment-service-price">{amounts.service}</strong></div>
          <div className="payment-line"><span>Skillmate booking fee <small id="payment-fee-rate">{rate}</small></span><strong id="payment-booking-fee">{amounts.fee}</strong></div>
          <div className="payment-line payment-total"><span>Total payable</span><strong id="payment-total">{amounts.total}</strong></div>
        </section>
        <section className="payment-methods" aria-label="Available payment methods">
          <div className="payment-method"><span aria-hidden="true">▤</span><span><strong>Mobile Money</strong><small>Pay with your mobile wallet</small></span></div>
          <div className="payment-method"><span aria-hidden="true">▰</span><span><strong>Debit or credit card</strong><small>Visa, Mastercard and more</small></span></div>
        </section>
        <p className="payment-disclaimer">Your provider starts after your payment is confirmed. Payments are securely processed by Paystack.</p>
        <p className="modal-feedback" id="payment-feedback" role="status" aria-live="polite" data-state={feedback.state} hidden={!feedback.message}>{feedback.message}</p>
        <button className="button button-primary modal-submit" id="payment-submit" type="button" disabled={submit.disabled} aria-busy={submit.busy || undefined} onClick={() => void pay()}>{submit.label}</button>
      </div>
    </dialog>
  );
});
