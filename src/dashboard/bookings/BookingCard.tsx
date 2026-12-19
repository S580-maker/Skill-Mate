// One booking card, for the customer ("Sent") or the provider ("Received").
// Ported from renderBookingList and skillflexGrowth.progress in user.js and
// marketplace-growth.js. Actions are callbacks so My bookings owns dialogs.
import { bookingProgress } from "../../lib/marketplace-growth-utils";
import { currency } from "../marketplace/parts";
import { getCategoryIcon } from "../marketplace/catalog";
import { isAwaitingPayment, type Booking } from "./data";

export type CardActions = {
  decide(booking: Booking, status: string): void;
  cancelUnpaid(booking: Booking): void;
  cancelUnpaidAsCustomer(booking: Booking): void;
  pay(booking: Booking): void;
  checkPayment(booking: Booking): void;
  review(booking: Booking): void;
  suggestTime(booking: Booking): void;
  respondTime(booking: Booking, accept: boolean): void;
  rebook(booking: Booking): void;
  message(booking: Booking): void;
  priceChat(booking: Booking): void;
  later(): void;
};

export function formatDate(value: string): string {
  if (!value) return "Date to be arranged";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function Progress({ booking, providerView }: { booking: Booking; providerView: boolean }) {
  const progress = bookingProgress(booking, providerView);
  const awaitingPayment = booking.providerAcceptedAt && !["paid", "legacy"].includes(booking.paymentStatus);
  const stages = ["Requested", awaitingPayment ? "Payment" : "Confirmed", "In progress", "Verify", "Completed"];
  return (
    <div className="booking-card-progress">
      {progress.step >= 0 && <ol className="booking-progress" aria-label="Booking progress">
        {stages.map((label, index) => <li key={label} aria-current={index === progress.step ? "step" : undefined} className={index < progress.step ? "is-done" : ""}>
          <span className="booking-step-marker" aria-hidden="true">{index < progress.step ? "✓" : index + 1}</span><span className="booking-step-label">{label}</span>
        </li>)}
      </ol>}
      <small className="booking-next-step">{progress.next}</small>
    </div>
  );
}

const earnings: Record<string, string> = {
  pending: "Payment received · awaiting client verification", eligible_for_payout: "Paid · eligible for payout", reversed: "Earnings reversed",
};

export function BookingCard({ booking, providerView, providerName, busy, notice, canStartWork, actions }: {
  booking: Booking; providerView: boolean; providerName: string; busy: boolean; notice?: string; canStartWork: boolean; actions: CardActions;
}) {
  const status = booking.status;
  const proposal = Boolean(booking.pendingAppointmentProposalId);
  const awaiting = isAwaitingPayment(booking);
  const canPay = awaiting && ["awaiting_payment", "failed"].includes(booking.paymentStatus);
  const canCheck = awaiting && booking.paymentStatus === "processing";
  const providerCanCancelUnpaid = awaiting && ["awaiting_payment", "failed"].includes(booking.paymentStatus) && booking.latestPaymentStatus !== "pending";
  const customerCanCancelUnpaid = !providerView && !booking.groupId && awaiting && ["awaiting_payment", "failed", "processing"].includes(booking.paymentStatus);
  const customerCanCancel = !booking.groupId && !booking.providerAcceptedAt
    && (status === "Pending" || status === "Confirmed" && ["not_due", "legacy"].includes(booking.paymentStatus));
  const label = status === "Awaiting verification" ? providerView ? "Awaiting client verification" : "Verify completion"
    : awaiting ? booking.paymentStatus === "processing" ? "Confirmed · Payment processing"
      : booking.paymentStatus === "failed" ? "Confirmed · Payment failed"
        : booking.paymentStatus === "action_required" ? "Confirmed · Payment needs attention" : "Confirmed · Awaiting payment"
      : status === "Pending" ? providerView ? proposal ? "Time change awaiting customer" : "Needs your reply" : "Awaiting confirmation"
        : status;
  const statusClass = awaiting
    ? booking.paymentStatus === "processing" ? "payment-processing" : booking.paymentStatus === "failed" ? "payment-failed"
      : booking.paymentStatus === "action_required" ? "payment-needs-attention" : "awaiting-payment"
    : status.toLowerCase().replaceAll(" ", "-");
  const paid = status === "Completed" && booking.paymentStatus === "paid" && Boolean(booking.customerCompletedAt);
  const earningsLabel = providerView && paid ? "Paid · client verified" : providerView ? earnings[booking.providerEarningsStatus] || "" : "";
  const decide = (next: string) => () => actions.decide(booking, next);
  const pendingProps = { disabled: busy || undefined, "aria-busy": busy || undefined };
  const classes = ["booking-card", paid && "booking-card-paid", status === "Cancelled" && "booking-card-cancelled",
    !providerView && status === "Completed" && !booking.reviewed && "booking-awaiting-review"].filter(Boolean).join(" ");

  return (
    <article className={classes} data-booking-card-id={booking.id}>
      <span className="booking-service-icon">{getCategoryIcon(booking.category)}</span>
      <div className="booking-main">
        <div className="booking-title-row">
          <strong>{booking.service}</strong><span className="booking-type-pill">{booking.type}</span>
          {booking.priceAgreementId && <span className="booking-type-pill">Agreed price</span>}
          <span className={`status status-${statusClass}`}>{paid ? "Paid" : label}</span>
        </div>
        <span>{providerView ? `Requested by ${booking.customer}` : `with ${providerName || "Skillmate student"}`}</span>
        <span className="booking-date">{formatDate(booking.date)} · {booking.time || "Time to be arranged"}</span>
        {proposal && <div className="booking-appointment-proposal"><strong>Suggested time</strong>
          <span>{new Date(booking.pendingAppointmentAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
          <small>{providerView ? "Waiting for the customer to approve this change." : "Choose whether this new time works for you. Your booking is not confirmed yet."}</small></div>}
        {Number.isFinite(booking.listedPrice) && booking.listedPrice !== booking.price && <small className="booking-note">Original listed price: {currency(booking.listedPrice)}</small>}
        {booking.requestedLocation && <small className="booking-note">Arrangement: {booking.requestedLocation}</small>}
        {booking.note && <small className="booking-note">Instructions: “{booking.note}”</small>}
        {booking.scopeSnapshot && <div className="booking-location"><strong>{booking.priceAgreementId ? "Agreed service scope" : "Service details"}</strong><small>{booking.scopeSnapshot}</small></div>}
        {earningsLabel && <small className={paid ? "booking-note booking-paid-label" : "booking-note"}>{earningsLabel}</small>}
        {notice && <small className="booking-note booking-payment-status-note" role="status">{notice}</small>}
        {booking.otherLocation && <div className="booking-location"><strong>{providerView ? "Customer" : "Provider"}’s hostel or campus: {booking.otherLocation}</strong>
          <small>Shared for this confirmed booking. Approximate distance isn’t available without map pins.</small></div>}
      </div>
      <strong className="booking-price">{currency(booking.price)}</strong>
      <Progress booking={booking} providerView={providerView} />
      <div className="booking-actions">
        {providerView ? <>
          {providerCanCancelUnpaid ? <button className="button button-small button-outline" {...pendingProps} onClick={() => actions.cancelUnpaid(booking)}>Cancel booking</button>
            : awaiting ? null
              : status === "Pending" ? <>
                {!proposal && <button className="button button-small button-primary" {...pendingProps} onClick={decide("Confirmed")}>Accept</button>}
                <button className="button button-small button-outline" {...pendingProps} onClick={decide("Declined")}>Decline</button>
              </> : ["Confirmed", "In progress"].includes(status) ? <>
                {status === "Confirmed" && canStartWork && <button className="button button-small button-primary" {...pendingProps} onClick={decide("In progress")}>Start work</button>}
                <button className="button button-small button-outline" {...pendingProps} onClick={decide("Completed")}>Mark complete</button>
              </> : null}
          {["Pending", "Confirmed"].includes(status) && !proposal && !awaiting && <button className="subtle-button" {...pendingProps} onClick={() => actions.suggestTime(booking)}>Suggest another time</button>}
          <button className="subtle-button" onClick={() => actions.message(booking)}>Message</button>
        </> : <>
          {canPay && <button className="button button-small button-primary" {...pendingProps} onClick={() => actions.pay(booking)}>{booking.paymentStatus === "failed" ? "Retry payment" : "Pay now"}</button>}
          {canCheck && <button className="button button-small button-outline" {...pendingProps} onClick={() => actions.checkPayment(booking)}>Check payment</button>}
          {status === "Awaiting verification" && <button className="button button-small button-primary" {...pendingProps} onClick={decide("Completed")}>Verify completion</button>}
          {status === "Completed" && !booking.reviewed && <button className="button button-small button-primary review-required-button" onClick={() => actions.review(booking)}>Leave review</button>}
          {proposal && <>
            <button className="button button-small button-primary" onClick={() => actions.respondTime(booking, true)}>Accept suggested time</button>
            <button className="button button-small button-outline" onClick={() => actions.respondTime(booking, false)}>Keep original time</button>
          </>}
          {customerCanCancel && <button className="subtle-button" {...pendingProps} onClick={decide("Cancelled")}>Cancel booking</button>}
          {customerCanCancelUnpaid && <button className="subtle-button" {...pendingProps} onClick={() => actions.cancelUnpaidAsCustomer(booking)}>Cancel booking</button>}
          {status === "Completed" && <button className="button button-small button-outline" onClick={() => actions.rebook(booking)}>Book again</button>}
        </>}
        {booking.priceNegotiationId && <button className="subtle-button" onClick={() => actions.priceChat(booking)}>Open price chat</button>}
        {!providerView && status !== "Completed" && <button className="subtle-button" onClick={() => actions.message(booking)}>Message</button>}
      </div>
    </article>
  );
}
