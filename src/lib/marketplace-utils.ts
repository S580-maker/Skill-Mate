export interface Provider {
  id?: string;
  campus?: string | null;
  deliveryMethod?: string | null;
  [key: string]: unknown;
}

export interface Service {
  id: string;
  providerId: string;
  active?: boolean;
  title?: string;
  category?: string;
  description?: string;
  price?: number | string;
  currency?: string;
  groups?: boolean;
  deliveryMethod?: string;
  estimatedDelivery?: string;
  priceType?: string;
  minimumPrice?: number | string | null;
  coverImagePath?: string;
  coverImage?: string;
  createdAt?: string;
}

export interface Booking {
  status: string;
  providerId?: string;
  providerAcceptedAt?: string | null;
  scheduledAt?: string | null;
  date?: string;
  time?: string;
}

export const categoryFamilies: Record<string, string[]> = {
  Writing: ["Writing", "Writing & editing"],
  "Tech Support": ["Tech Support", "Tech help"],
  "Media & Editing": ["Media & Editing", "Photography"],
  Events: ["Events", "Events & entertainment"],
  Lifestyle: ["Lifestyle", "Hair & beauty", "Food", "Cleaning", "Laundry", "Fashion & tailoring", "Clothing alterations", "Fitness & wellness", "Errands & delivery", "Moving help"],
  Repairs: ["Repairs", "Appliance repair", "Bike repair", "Home maintenance"],
  "Fashion & tailoring": ["Fashion & tailoring", "Clothing alterations"],
  Cleaning: ["Cleaning", "Laundry"],
  "Errands & delivery": ["Errands & delivery", "Moving help"],
};

export const popularCategories = ["All", "Tutoring", "Design", "Writing", "Tech Support", "Media & Editing", "Events", "Lifestyle"];

export function matchesCategory(category: string, selected: string): boolean {
  return selected === "All" || (categoryFamilies[selected] || [selected]).includes(category);
}

export function campusRank(provider: Provider, campus: string | null | undefined): number | null {
  const normalizeCampus = (value: unknown) => String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const studentCampus = normalizeCampus(campus);
  if (!studentCampus) return 0;
  if (normalizeCampus(provider.campus) === studentCampus) return 0;
  return ["online", "both"].includes(String(provider.deliveryMethod || "").toLowerCase()) ? 1 : null;
}

export function sortByCampus<T extends Provider>(providers: T[], campus: string | null | undefined, compare: (left: T, right: T) => number = () => 0): T[] {
  // A null rank coerces to 0 in subtraction, as in the original JS.
  return [...providers].sort((left, right) => (
    Number(campusRank(left, campus)) - Number(campusRank(right, campus)) || compare(left, right)
  ));
}

export function expandListings<T extends Provider>(providers: T[], services: Service[]) {
  return providers.flatMap(provider => {
    const active = services.filter(service => service.providerId === provider.id && service.active !== false);
    return active.length ? active.map(service => ({
      ...provider,
      serviceId: service.id, service: service.title, category: service.category,
      description: service.description, price: service.price, currency: service.currency,
      groups: service.groups, deliveryMethod: service.deliveryMethod || "",
      estimatedDelivery: service.estimatedDelivery || "", priceType: service.priceType || "fixed",
      minimumPrice: service.minimumPrice ?? null,
      coverImagePath: service.coverImagePath || "", coverImage: service.coverImage || "",
      createdAt: service.createdAt || "",
    })) : [provider];
  });
}

function bookingTimestamp(booking: Booking): number {
  if (booking.scheduledAt) return new Date(booking.scheduledAt).getTime();
  const match = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(booking.time || "");
  let hours = match ? Number(match[1]) : 12;
  if (match?.[3]) hours = hours % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0);
  const date = new Date(`${booking.date}T${String(hours).padStart(2, "0")}:${match?.[2] || "00"}:00`);
  return Number.isFinite(date.getTime()) ? date.getTime() : 0;
}

export function filterBookings<T extends Booking>(bookings: T[], { direction = "made", filter = "all", ownId, now = Date.now() }: {
  direction?: "made" | "received";
  filter?: "all" | "upcoming" | "requests" | "completed";
  ownId?: string;
  now?: number;
}): T[] {
  const acceptedPending = (booking: T) => booking.status === "Pending" && Boolean(booking.providerAcceptedAt);
  const filtered = bookings.filter(booking => {
    if ((booking.providerId === ownId) !== (direction === "received")) return false;
    if (filter === "upcoming") return booking.status === "Awaiting verification"
      || (["Confirmed", "In progress", "Pending"].includes(booking.status) && bookingTimestamp(booking) >= now);
    if (filter === "requests") return booking.status === "Pending" && !acceptedPending(booking)
      || ["Cancelled", "Declined"].includes(booking.status);
    if (filter === "completed") return booking.status === "Completed";
    return true;
  });
  const rank = (booking: T) => booking.status === "Awaiting verification" ? 0
    : direction === "received" && booking.status === "Pending" && !acceptedPending(booking) ? 0
    : (["Confirmed", "In progress", "Pending"].includes(booking.status) && bookingTimestamp(booking) >= now) ? 1
    : ["Confirmed", "In progress", "Pending"].includes(booking.status) ? 2
    : booking.status === "Completed" ? 3 : 4;
  return filtered.sort((a, b) => rank(a) - rank(b)
    || (rank(a) <= 1 ? bookingTimestamp(a) - bookingTimestamp(b) : bookingTimestamp(b) - bookingTimestamp(a)));
}

export function safeImageUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  if (/^data:image\/(png|webp|jpeg);base64,[a-z\d+/=]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)) ? url.href : "";
  } catch { return ""; }
}
