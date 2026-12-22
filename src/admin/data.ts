// Admin data: the queries behind each panel and the rules that turn rows into
// numbers. Ported from admin-auth.js. Row-level security and the server decide
// access; nothing here grants it.
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type DbError = { code?: string; message?: string } | null;
type Result = { data: any; error: DbError; count?: number | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Query = PromiseLike<Result> & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Session = { access_token: string; user: { id: string } };
export type AdminClient = {
  auth: {
    getSession(): Promise<{ data: { session: Session | null }; error: DbError }>;
    onAuthStateChange(listener: (event: string, session: Session | null) => void): { data: { subscription: { unsubscribe(): void } } } | void;
  };
  from(table: string): Query;
  rpc(name: string, args?: Row): PromiseLike<Result>;
  storage: { from(bucket: string): {
    createSignedUrl(path: string, seconds: number): PromiseLike<{ data: { signedUrl: string } | null; error: DbError }>;
    remove(paths: string[]): PromiseLike<{ error: DbError }>;
  } };
};
export type AdminProfile = { id: string; full_name: string; role: string };

export const errorMessage = (error: unknown, fallback: string) => (error as Error | null)?.message || fallback;
const hasCode = (error: unknown, codes: string[]) => codes.includes((error as { code?: string } | null)?.code || "");

export function withTimeout<T>(work: PromiseLike<T>, message: string, milliseconds = 15000): Promise<T> {
  let timer = 0;
  const expired = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error(message)), milliseconds); });
  return Promise.race([Promise.resolve(work), expired]).finally(() => window.clearTimeout(timer));
}
export function initials(name?: string | null): string {
  return (name || "Student").trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
}
export function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
export const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export type BookingRow = { id: string; customer: string; service: string; provider: string; date: string; group: boolean; status: string; search: string };
export type Verification = { id: string; email: string; photoPath: string; student: string; university: string };
export type Report = { id: string; reason: string; details: string; reporter: string; reported: string; reportedId: string; createdAt: string; campusRequestId: string };
export type Overview = {
  students: number; providers: number; monthBookings: number; groups: number;
  bookings: BookingRow[]; verifications: Verification[]; reports: Report[];
  openReports: number; pendingBookings: number;
  // Null when the count could not be read; the notice says why.
  awaitingCompletion: number | null; completionNotice: string;
  verifiedRate: number; categories: [string, number][];
  activity: { bookings: string[]; students: string[] };
};

export function toBookingRow(row: Row): BookingRow {
  const customer = row.customer?.full_name || "Student account";
  const provider = row.provider?.full_name || "Provider";
  const service = row.service?.title || "Service";
  const status = row.status || "pending";
  const group = Boolean(row.group_booking_id);
  return {
    id: String(row.id), customer, provider, service, status, group, date: formatDate(row.scheduled_at),
    search: [customer, provider, service, status, group ? "group booking group" : "individual booking", row.scheduled_at].join(" ").toLocaleLowerCase(),
  };
}

// Bookings the provider finished and the customer has not confirmed yet.
async function countAwaitingCompletion(client: AdminClient): Promise<Pick<Overview, "awaitingCompletion" | "completionNotice">> {
  try {
    const { count, error } = await client.from("bookings").select("id", { count: "exact" })
      .eq("status", "confirmed").not("provider_completed_at", "is", null).limit(1);
    if (error) throw error;
    return { awaitingCompletion: count || 0, completionNotice: "" };
  } catch (error) {
    console.error("Could not load bookings awaiting client verification.", error);
    const missing = hasCode(error, ["42703", "PGRST204"]) && errorMessage(error, "").includes("provider_completed_at");
    return { awaitingCompletion: null, completionNotice: missing
      ? "Client-confirmation counts are unavailable because the database is missing provider_completed_at. Apply supabase/migrations/20261107120000_client_completion_verification.sql, then reload this dashboard."
      : "Could not load the number of bookings awaiting client confirmation. The related attention badges are hidden until the count is available." };
  }
}

export async function loadOverview(client: AdminClient): Promise<Overview> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const activityStart = new Date();
  activityStart.setDate(activityStart.getDate() - 180);
  const count = (table: string) => client.from(table).select("id", { count: "exact", head: true });
  const results: Result[] = await Promise.all([
    count("profiles"),
    client.from("services").select("provider_id, category").eq("is_active", true),
    count("bookings").gte("created_at", monthStart),
    count("group_bookings"),
    client.from("bookings")
      .select("id, created_at, scheduled_at, status, agreed_price, currency, customer:profiles!bookings_customer_id_fkey(full_name), provider:profiles!bookings_provider_id_fkey(full_name), service:services(title), group_booking_id")
      .order("created_at", { ascending: false }).limit(25),
    client.from("verification_requests")
      .select("id, university_email, id_photo_path, created_at, profile:profiles!verification_requests_student_id_fkey(id, full_name, university)")
      .eq("status", "open").order("created_at", { ascending: true }),
    count("reports").eq("status", "open"),
    count("bookings").eq("status", "pending"),
    count("profiles").eq("campus_verified", true),
    client.from("reports")
      .select("*, reporter:profiles!reports_reporter_id_fkey(full_name), reported:profiles!reports_reported_user_id_fkey(full_name)")
      .eq("status", "open").order("created_at", { ascending: false }).limit(10),
    client.from("bookings").select("created_at").gte("created_at", activityStart.toISOString()),
    client.from("profiles").select("created_at").gte("created_at", activityStart.toISOString()),
  ]);
  const failed = results.find(result => result.error);
  if (failed) throw failed.error;
  const [students, services, month, groups, bookings, verifications, openReports, pending, verified, reports, bookingDates, studentDates] = results;
  const rows = (result: Result) => (result.data || []) as Row[];
  const categories = new Map<string, number>();
  for (const service of rows(services)) categories.set(service.category, (categories.get(service.category) || 0) + 1);
  return {
    students: students.count || 0, providers: new Set(rows(services).map(row => row.provider_id)).size, monthBookings: month.count || 0, groups: groups.count || 0,
    bookings: rows(bookings).map(toBookingRow),
    verifications: rows(verifications).map(row => ({ id: row.id, email: row.university_email, photoPath: row.id_photo_path || "", student: row.profile?.full_name || "Student", university: row.profile?.university || "University not provided" })),
    reports: rows(reports).map(row => ({ id: row.id, reason: row.reason, details: row.details, reporter: row.reporter?.full_name || "Student", reported: row.reported?.full_name || "", reportedId: row.reported_user_id, createdAt: row.created_at, campusRequestId: row.campus_request_id || "" })),
    openReports: openReports.count || 0, pendingBookings: pending.count || 0,
    ...await countAwaitingCompletion(client),
    verifiedRate: students.count ? Math.round((verified.count || 0) / students.count * 100) : 0,
    categories: [...categories].sort((a, b) => b[1] - a[1]).slice(0, 5),
    activity: { bookings: rows(bookingDates).map(row => row.created_at), students: rows(studentDates).map(row => row.created_at) },
  };
}

// Items waiting per section, for the menu badges. Null hides a badge whose count is unknown.
export function attentionCounts(overview: Overview, tickets: number | null): Record<string, number | null> {
  const { awaitingCompletion, pendingBookings, openReports } = overview;
  const verifications = overview.verifications.length;
  const bookings = awaitingCompletion === null ? null : pendingBookings + awaitingCompletion;
  return { bookings, students: bookings === null ? null : bookings + verifications + openReports, verification: verifications, safety: openReports, "support-tickets": tickets };
}

export function activityChart(activity: Overview["activity"], days: number, now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  const previous = new Date(start);
  previous.setDate(previous.getDate() - days);
  const bins = (dates: string[]) => {
    const values = Array<number>(6).fill(0);
    for (const value of dates) {
      const date = new Date(value);
      if (date >= start) values[Math.min(5, Math.floor(Math.floor((date.getTime() - start.getTime()) / 86400000) / days * 6))]++;
    }
    return values;
  };
  const between = (dates: string[], from: Date, to: Date) => dates.filter(value => new Date(value) >= from && new Date(value) < to).length;
  const bookings = bins(activity.bookings), students = bins(activity.students);
  const maximum = Math.max(4, Math.ceil(Math.max(...bookings, ...students) / 4) * 4);
  const y = (value: number) => 180 - value / maximum * 160;
  const line = (values: number[]) => values.map((value, index) => `${index ? "L" : "M"}${index * 140} ${y(value)}`).join(" ");
  const current = between(activity.bookings, start, now), before = between(activity.bookings, previous, start);
  return {
    bookingPath: line(bookings), studentPath: line(students), bookingEnd: y(bookings[5]), studentEnd: y(students[5]),
    yLabels: [0, 1, 2, 3, 4].map(index => (maximum - index * maximum / 4).toLocaleString()),
    xLabels: [0, 1, 2, 3, 4, 5].map(index => {
      const date = new Date(start);
      date.setDate(date.getDate() + Math.floor(index * (days - 1) / 5));
      return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }),
    change: before ? `${current >= before ? "+" : ""}${((current - before) / before * 100).toFixed(1)}%` : current ? "New" : "0%",
    summary: `${current} bookings · ${between(activity.students, start, now)} new students`,
  };
}

export type Ticket = { id: string; user_id: string; category: string; message: string; status: string; screenshot_url: string | null; created_at: string };
export async function loadTickets(client: AdminClient): Promise<{ tickets: Ticket[]; count: number }> {
  const { data, error, count } = await client.from("support_tickets")
    .select("id, user_id, category, message, status, screenshot_url, created_at", { count: "exact" })
    .in("status", ["open", "reviewing"]).order("created_at", { ascending: true }).limit(50);
  if (error) throw error;
  return { tickets: data || [], count: count || 0 };
}
export const ticketsError = (error: unknown) => hasCode(error, ["PGRST205", "42P01"])
  ? "Support tickets require the settings and support database migration." : "Could not load support tickets. Refresh to try again.";

export type ModerationAction = { id: string; type: string; target: string; targetId: string; details: string; reason: string; message: string; canRestore: boolean; unconfirmed: boolean };
export async function loadModerationHistory(client: AdminClient): Promise<ModerationAction[]> {
  const { data, error } = await client.from("moderation_actions")
    .select("id, action_type, reason, message, moderation_until, auth_ban_applied, created_at, reported_user_id, report_id, reported:profiles!moderation_actions_reported_user_id_fkey(full_name, moderation_status), administrator:profiles!moderation_actions_admin_id_fkey(full_name)")
    .order("created_at", { ascending: false }).limit(25);
  if (error) throw error;
  return ((data || []) as Row[]).map(row => {
    const canRestore = ["suspended", "banned"].includes(row.reported?.moderation_status) || (row.action_type === "restore" && row.auth_ban_applied === false);
    return {
      id: row.id, type: row.action_type, target: row.reported?.full_name || "Student account", targetId: row.reported_user_id, reason: row.reason, message: row.message, canRestore,
      details: `${formatDate(row.created_at)} · ${row.administrator?.full_name || "Administrator"}${row.moderation_until ? ` · until ${new Date(row.moderation_until).toLocaleString()}` : ""}`,
      unconfirmed: !canRestore && row.auth_ban_applied === false && ["suspension", "ban"].includes(row.action_type),
    };
  });
}
export const moderationError = (error: unknown) => hasCode(error, ["42P01", "PGRST205", "PGRST200", "PGRST202"])
  ? "Moderation history requires supabase/migrations/20261108180000_admin_moderation.sql. Apply it, then refresh."
  : "Could not load moderation history. Refresh to try again.";

export type DemandRow = { category: string; buyerCount: number; requestCount: number; providerCount: number; gap: number; priority: string };
// Compares distinct interested buyers with distinct active providers per category.
export function demandGapRows(requests: Row[], services: Row[]): DemandRow[] {
  const categories = new Map<string, { category: string; buyers: Set<string>; requestCount: number; providers: Set<string> }>();
  const find = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const category = value.trim(), key = category.toLocaleLowerCase();
    if (!categories.has(key)) categories.set(key, { category, buyers: new Set(), requestCount: 0, providers: new Set() });
    return categories.get(key)!;
  };
  for (const request of requests) {
    const entry = find(request.category);
    if (!entry) continue;
    entry.requestCount++;
    if (request.requester_id) entry.buyers.add(request.requester_id);
  }
  for (const service of services) if (service.provider_id) find(service.category)?.providers.add(service.provider_id);
  return [...categories.values()].map(({ category, buyers, requestCount, providers }) => {
    const buyerCount = buyers.size, providerCount = providers.size, gap = Math.max(0, buyerCount - providerCount);
    return { category, buyerCount, requestCount, providerCount, gap, priority: gap && buyerCount >= 3 ? "Recruit now" : gap ? "Build supply" : buyerCount ? "Supply ahead" : "No open demand" };
  }).sort((a, b) => Number(b.priority === "Recruit now") - Number(a.priority === "Recruit now") || Number(b.gap > 0) - Number(a.gap > 0)
    || b.buyerCount - a.buyerCount || b.gap - a.gap || a.category.localeCompare(b.category));
}
async function allRows(query: Query): Promise<Row[]> {
  const size = 1000, rows: Row[] = [];
  for (let offset = 0; ; offset += size) {
    const { data, error } = await query.range(offset, offset + size - 1) as Result;
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < size) return rows;
  }
}
export async function loadDemandGaps(client: AdminClient): Promise<DemandRow[]> {
  const [requests, services] = await Promise.all([
    allRows(client.from("campus_requests").select("id, category, requester_id").eq("status", "open").gt("expires_at", new Date().toISOString()).order("id", { ascending: true })),
    allRows(client.from("services").select("id, category, provider_id").eq("is_active", true).order("id", { ascending: true })),
  ]);
  return demandGapRows(requests, services);
}
export const demandError = (error: unknown) => hasCode(error, ["42P01", "PGRST205", "PGRST200"])
  ? "The buyer-request table is unavailable. Apply supabase/migrations/20261106100000_marketplace_growth.sql, then refresh."
  : "Could not load live buyer requests and active providers. Check administrator access and your Supabase connection, then refresh.";

export const JOURNEY_STAGES: [string, string][] = [["discover", "Discover"], ["search", "Search"], ["profile_open", "Provider profiles"], ["booking_open", "Booking forms"], ["booking_sent", "Requests sent"]];
export async function loadJourney(client: AdminClient): Promise<[string, number][]> {
  const { data, error } = await withTimeout(client.rpc("read_marketplace_journey"), "Activity took too long to load.");
  if (error) throw error;
  return JOURNEY_STAGES.map(([event, label]) => [label, Number(((data || []) as Row[]).find(row => row.event_name === event)?.students) || 0]);
}
export const journeyError = (error: unknown) => hasCode(error, ["PGRST202", "42883"])
  ? "Activity reporting will be available after the marketplace journey database migration is applied." : "Activity could not load. Try refreshing this panel.";

export function formatBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let scaled = bytes / 1024, unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) { scaled /= 1024; unit++; }
  return `${scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)} ${units[unit]}`;
}
export function quota(usage: unknown, limit: unknown) {
  const maximum = Number(limit);
  if (!Number.isFinite(maximum) || maximum <= 0) return { label: "Plan quota not configured", percentage: null, status: "ok" };
  const percentage = Math.max(0, Number(usage) / maximum * 100);
  return { label: `${percentage.toFixed(1)}% of configured ${formatBytes(maximum)} limit`, percentage, status: percentage >= 95 ? "critical" : percentage >= 80 ? "warning" : "ok" };
}
export type Sample = { sampled_at: string; database_bytes: number; storage_bytes: number; active_connections: number; max_connections: number; auth_ok: boolean; database_ok: boolean; auth_probe_ms: number; database_probe_ms: number };
export type Telemetry = { analysis?: { current?: Sample; sampleCount: number; windowHours: number; alerts?: { severity: string; message: string }[] }; limits?: { databaseBytes?: number; storageBytes?: number }; samples?: Sample[] };
