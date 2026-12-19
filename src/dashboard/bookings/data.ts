// Bookings data: the student's sent and received bookings from
// booking_directory, the status rules the cards use, and the payment API.
// Ported from the bookings part of loadSupabaseState, toLocalBookingStatus,
// isBookingAwaitingPayment and requestSkillmatePayment in user.js.
import { loadAllRows, type MarketplaceClient } from "../marketplace/data";

export type Booking = {
  id: string; serviceId: string; providerId: string; customerId: string; customer: string; service: string; category: string;
  status: string; scheduledAt: string; date: string; time: string; durationMinutes: number;
  price: number; listedPrice: number; currency: string; type: string; groupId: string | null; note: string;
  workStartedAt: string | null; providerAcceptedAt: string | null; customerCompletedAt: string | null;
  paymentStatus: string; latestPaymentStatus: string; latestPaymentReference: string; providerEarningsStatus: string;
  paymentServiceAmountMinor: number;
  priceNegotiationId: string; priceAgreementId: string; scopeSnapshot: string; requestedLocation: string;
  pendingAppointmentProposalId: string; pendingAppointmentAt: string; otherLocation: string;
  // Set by the bookings state from the loaded reviews.
  reviewed?: boolean;
};

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function localDateInputValue(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const localStatus: Record<string, string> = { pending: "Pending", confirmed: "Confirmed", declined: "Declined", completed: "Completed", cancelled: "Cancelled" };

export function toLocalBookingStatus(row: Row): string {
  if (row.status === "confirmed" && row.provider_completed_at) return "Awaiting verification";
  if (row.status === "confirmed" && row.work_started_at) return "In progress";
  if (row.status === "completed" && !row.customer_completed_at) return row.provider_completed_at ? "Awaiting verification" : "Confirmed";
  return localStatus[row.status] || row.status;
}

export function toDatabaseStatus(status: string): string {
  return ({ Pending: "pending", Confirmed: "confirmed", Declined: "declined", Completed: "completed", Cancelled: "cancelled" } as Record<string, string>)[status] || status.toLowerCase();
}

export function isTerminal(booking: Pick<Booking, "status"> | undefined): boolean {
  return ["cancelled", "declined"].includes(String(booking?.status || "").toLowerCase());
}

// Accepted by the provider but not yet paid.
export function isAwaitingPayment(booking: Booking | undefined): boolean {
  return booking?.status === "Pending" && !isTerminal(booking)
    && Boolean(booking.providerAcceptedAt) && !["paid", "legacy"].includes(booking.paymentStatus);
}

export function toBooking(row: Row, me: string, locations: Row[]): Booking {
  const status = toLocalBookingStatus(row);
  const other = row.customer_id === me ? row.provider_id : row.customer_id;
  const at = new Date(row.scheduled_at);
  return {
    id: row.id, serviceId: row.service_id, providerId: row.provider_id, customerId: row.customer_id,
    workStartedAt: row.work_started_at || null, durationMinutes: row.duration_minutes || 60,
    providerAcceptedAt: row.provider_accepted_at || null, customerCompletedAt: row.customer_completed_at || null,
    paymentStatus: row.payment_status || "not_due", latestPaymentStatus: row.latest_payment_status || "",
    latestPaymentReference: row.latest_payment_reference || "", providerEarningsStatus: row.provider_earnings_status || "",
    paymentServiceAmountMinor: Number(row.payment_service_amount_minor || 0),
    customer: row.customer_name || "Student", service: row.service_title || "Service", category: row.category || "Other",
    price: Number(row.agreed_price), listedPrice: Number(row.listed_price ?? row.agreed_price),
    priceNegotiationId: row.price_negotiation_id || "", priceAgreementId: row.price_agreement_id || "",
    scopeSnapshot: row.scope_snapshot || "", requestedLocation: row.location || "",
    pendingAppointmentProposalId: row.pending_appointment_proposal_id || "", pendingAppointmentAt: row.pending_appointment_at || "",
    currency: row.currency, scheduledAt: row.scheduled_at, date: localDateInputValue(at),
    time: at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    status, otherLocation: ["Confirmed", "In progress"].includes(status) ? locations.find(item => item.user_id === other)?.location_name || "" : "",
    type: row.group_booking_id ? "Group booking" : "Individual", groupId: row.group_booking_id || null, note: row.note || "",
  };
}

export async function loadBookings(client: MarketplaceClient, me: string): Promise<Booking[]> {
  const [bookings, locations] = await Promise.all([
    loadAllRows(() => client.from("booking_directory").select("*").order("scheduled_at", { ascending: true }).order("id", { ascending: true })),
    loadAllRows(() => client.from("user_locations").select("user_id, location_name").order("user_id", { ascending: true })),
  ]);
  return ((bookings.data || []) as Row[]).map(row => toBooking(row, me, (locations.data || []) as Row[]));
}

export type PaymentResult = { status: string; [key: string]: unknown };

// Posts to the payment API with a 15 second limit; server errors keep their message.
export async function requestPayment<T = PaymentResult>(path: string, body: Record<string, unknown>, fetcher: typeof fetch = fetch): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetcher(path, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body), signal: controller.signal });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Payment service is temporarily unavailable.");
    return result as T;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Payment service timed out before confirming the result.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function formatMinor(amountMinor: unknown, currencyCode = "GHS"): string {
  const amount = Number(amountMinor);
  if (!Number.isSafeInteger(amount) || amount < 0) return "—";
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: currencyCode, minimumFractionDigits: 2 }).format(amount / 100);
}

export function terminalPaymentMessage(booking: Pick<Booking, "status"> | undefined, paymentStatus = "unknown"): string {
  const request = String(booking?.status || "").toLowerCase() === "declined" ? "request was declined" : "booking was cancelled";
  if (paymentStatus === "paid") return `Payment was confirmed, but this ${request}. Please contact Skillmate support.`;
  if (paymentStatus === "failed") return `This ${request}. Payment was not completed, so no further payment is needed.`;
  return `This ${request}. Any payment already in progress is still being verified; please do not pay again.`;
}

export function statusFailureMessage(error: { message?: string; code?: string }): string {
  const message = String(error?.message || "");
  if (["PGRST202", "42883"].includes(error?.code || "") && message.includes("update_booking_status")) {
    return "Booking confirmation is not enabled in the database yet. Apply the Paystack booking migration, then reload.";
  }
  if (error?.code === "42501" || /permission denied|not allowed to execute/i.test(message)) {
    return "Your account is not permitted to confirm this booking. Sign in again as the provider who received it.";
  }
  if (/already reserved/i.test(message)) return "This time conflicts with another booking. Message the student to arrange another time.";
  if (/no longer available/i.test(message)) return "This appointment is no longer available. Refresh your bookings before trying again.";
  if (/cannot make that booking status change/i.test(message)) {
    return "This booking has changed and can no longer be confirmed. Refresh your bookings to see its current status.";
  }
  if (message) {
    const detail = message.length > 240 ? `${message.slice(0, 237)}…` : message;
    return `Booking update failed${error?.code ? ` (${error.code})` : ""}: ${detail}`;
  }
  return "Could not update this booking. Refresh and try again.";
}

// A local date (YYYY-MM-DD) and time (HH:MM) as a Date, or null when either is
// invalid or does not exist (for example 31 February). From user.js.
export function parseLocalAppointment(dateValue: string, timeValue: string): Date | null {
  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  const timeParts = /^(\d{2}):(\d{2})$/.exec(timeValue);
  if (!dateParts || !timeParts) return null;
  const [, year, month, day] = dateParts.map(Number);
  const [, hour, minute] = timeParts.map(Number);
  if (month < 1 || month > 12 || hour > 23 || minute > 59) return null;
  const appointment = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (appointment.getFullYear() !== year || appointment.getMonth() !== month - 1
    || appointment.getDate() !== day || appointment.getHours() !== hour || appointment.getMinutes() !== minute) return null;
  return appointment;
}
