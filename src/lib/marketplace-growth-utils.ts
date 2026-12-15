export interface ServiceFilters {
  min: string;
  max: string;
  delivery?: string;
  verified?: boolean;
  scheduled?: boolean;
}

export interface FilterableService {
  price: number | string;
  deliveryMethod?: string;
  delivery_method?: string;
  verified?: boolean;
  rating?: number | string | null;
}

export interface Schedule {
  timezone: string;
  slot_minutes: number;
  weekly_hours: { day: number; start: string; end: string }[];
  blocked_dates?: string[];
}

export interface BusySlot {
  status: string;
  scheduledAt?: string;
  scheduled_at?: string;
  durationMinutes?: number | string;
  duration_minutes?: number | string;
}

export interface ProgressBooking {
  status: string;
  workStartedAt?: string | null;
  providerAcceptedAt?: string | null;
  paymentStatus?: string | null;
  pendingAppointmentProposalId?: string | null;
}

export interface OnlineRequest {
  status: string;
  expires_at: string;
  campus: string;
  requester_id: string;
  delivery_method: string;
}

export function matchesFilters(service: FilterableService, filters: ServiceFilters, hasSchedule = false): boolean {
  const price = Number(service.price);
  const delivery = service.deliveryMethod || service.delivery_method || "";
  return (filters.min === "" || price >= Number(filters.min))
    && (filters.max === "" || price <= Number(filters.max))
    && (!filters.delivery || delivery === filters.delivery || delivery === "both")
    && (!filters.verified || service.verified === true)
    && (!filters.scheduled || hasSchedule);
}

export function compareServices(left: FilterableService, right: FilterableService, sort: string): number {
  if (sort === "price-low") return Number(left.price) - Number(right.price);
  if (sort === "price-high") return Number(right.price) - Number(left.price);
  if (sort === "rating") return Number(right.rating || 0) - Number(left.rating || 0);
  return 0;
}

export function validSchedule(schedule: Schedule): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: schedule.timezone }).format(); } catch { return false; }
  return Number.isInteger(schedule.slot_minutes) && schedule.slot_minutes >= 15 && schedule.slot_minutes <= 240
    && schedule.slot_minutes % 15 === 0 && Array.isArray(schedule.weekly_hours)
    && schedule.weekly_hours.length <= 7
    && new Set(schedule.weekly_hours.map(day => day.day)).size === schedule.weekly_hours.length
    && schedule.weekly_hours.every(day => Number.isInteger(day.day) && day.day >= 0 && day.day <= 6
      && /^([01]\d|2[0-3]):[0-5]\d$/.test(day.start) && /^([01]\d|2[0-3]):[0-5]\d$/.test(day.end)
      && minutes(day.end) - minutes(day.start) >= schedule.slot_minutes);
}

function minutes(time: string): number { const [h, m] = time.split(":").map(Number); return h * 60 + m; }

export function zonedInstant(date: string, time: string, timezone: string): Date | null {
  const target = Date.parse(`${date}T${time}:00Z`);
  let stamp = target;
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (let pass = 0; pass < 3; pass++) {
    const parts = Object.fromEntries(formatter.formatToParts(stamp).map(part => [part.type, part.value]));
    const rendered = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
    if (rendered === target) return new Date(stamp);
    stamp += target - rendered;
  }
  return null; // A clock-change gap is not an appointment.
}

export function slotsForDate(schedule: Schedule, date: string, busy: BusySlot[] = [], now = Date.now()): { starts_at: string; duration_minutes: number }[] {
  if (!validSchedule(schedule) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (schedule.blocked_dates || []).includes(date)) return [];
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const hours = schedule.weekly_hours.find(item => item.day === weekday);
  if (!hours) return [];
  const result = [];
  for (let minute = minutes(hours.start); minute + schedule.slot_minutes <= minutes(hours.end); minute += schedule.slot_minutes) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    const instant = zonedInstant(date, time, schedule.timezone);
    if (!instant || instant.getTime() <= now) continue;
    const end = instant.getTime() + schedule.slot_minutes * 60000;
    if (busy.some(booking => ["Confirmed", "In progress", "confirmed"].includes(booking.status)
      && Date.parse((booking.scheduledAt || booking.scheduled_at) as string) < end
      && Date.parse((booking.scheduledAt || booking.scheduled_at) as string) + Number(booking.durationMinutes || booking.duration_minutes || 60) * 60000 > instant.getTime())) continue;
    result.push({ starts_at: instant.toISOString(), duration_minutes: schedule.slot_minutes });
  }
  return result;
}

export function bookingProgress(booking: ProgressBooking, providerView: boolean): { step: number; next: string } {
  if (["Cancelled", "Declined"].includes(booking.status)) return { step: -1, next: booking.status === "Cancelled" ? "This booking was cancelled." : "This request was declined. You can choose another provider." };
  if (booking.status === "Completed") return { step: 4, next: "Work completed. You can leave a review or book again." };
  if (booking.status === "Awaiting verification") return {
    step: 3,
    next: providerView ? "The client needs to verify that the work is complete." : "Your provider marked the work complete. Confirm when you are satisfied with the service.",
  };
  if (booking.status === "In progress" || booking.workStartedAt) return { step: 2, next: providerView ? "Mark complete when the agreed work is finished." : "Your provider has started the work." };
  if (booking.providerAcceptedAt && !["paid", "legacy"].includes(booking.paymentStatus as string)) return {
    step: 1,
    next: booking.paymentStatus === "processing"
      ? providerView
        ? "Payment is processing. Work cannot start until it is verified; cancellation is available if payment fails."
        : "Payment is processing. Do not pay again; work starts only after verification, and you can cancel if payment fails."
      : booking.paymentStatus === "failed"
        ? providerView
          ? "Payment failed. The customer can retry or cancel the booking."
          : "Payment failed. Retry payment or cancel the booking."
        : booking.paymentStatus === "action_required"
          ? "Payment needs attention before this booking can proceed."
          : providerView
            ? "Awaiting payment from the customer. Work cannot start until payment is verified."
            : "Awaiting payment. Pay before work can start, or cancel the booking.",
  };
  if (booking.status === "Confirmed") return { step: 1, next: providerView ? "Start the work when the appointment begins." : "Your appointment is confirmed. Message your provider if plans change." };
  return { step: 0, next: booking.pendingAppointmentProposalId ? (providerView ? "Waiting for the customer to respond to your time suggestion." : "Please accept or decline the suggested time.") : providerView ? "Your reply is needed. Accept or decline this request." : "Waiting for the provider to confirm your request." };
}

export function metrics(bookings: { status: string; customerId?: string | null }[]) {
  const confirmed = bookings.filter(item => ["Confirmed", "In progress", "Awaiting verification", "Completed"].includes(item.status)).length;
  const completed = bookings.filter(item => item.status === "Completed");
  const counts = new Map<string, number>();
  completed.forEach(item => { if (item.customerId) counts.set(item.customerId, (counts.get(item.customerId) || 0) + 1); });
  return { requests: bookings.length, confirmed, completed: completed.length, repeatCustomers: [...counts.values()].filter(count => count > 1).length };
}

export function featuredOnlineRequests<T extends OnlineRequest>(requests: T[], { campus, ownId, blocked = [], now = Date.now() }: {
  campus?: string | null;
  ownId?: string;
  blocked?: string[];
  now?: number;
} = {}): T[] {
  if (!campus) return [];
  const blockedRequesters = new Set(blocked);
  return requests.filter(request => request.status === "open"
    && Date.parse(request.expires_at) > now
    && request.campus === campus
    && request.requester_id !== ownId
    && !blockedRequesters.has(request.requester_id)
    && ["online", "both"].includes(request.delivery_method)).slice(0, 2);
}
