// Marketplace data: the provider directory, the student's own services,
// saved services, blocks, reviews, portfolio and published schedules.
// Ported from the marketplace part of loadSupabaseState in user.js.
import { metadata, normalizeNegotiationMode, type ServiceRow } from "../../lib/service-form-utils";
import type { Schedule } from "../../lib/marketplace-growth-utils";
import { initialsFor } from "../initials";

type DbError = { code?: string; message?: string };
type Rows<T> = { data: T[] | null; error: DbError | null };
type Query = PromiseLike<Rows<Record<string, unknown>>> & {
  select(columns: string): Query; eq(column: string, value: unknown): Query; order(column: string, options?: { ascending: boolean }): Query;
  range(from: number, to: number): Query; limit(count: number): Query;
  upsert(values: Record<string, unknown>, options?: Record<string, unknown>): PromiseLike<{ error: DbError | null }>;
  delete(): Query;
  update(values: Record<string, unknown>): Query;
  insert(values: Record<string, unknown>): PromiseLike<{ error: DbError | null }>;
  in(column: string, values: unknown[]): Query;
  single(): PromiseLike<{ data: Record<string, unknown> | null; error: DbError | null }>;
  maybeSingle(): PromiseLike<{ data: Record<string, unknown> | null; error: DbError | null }>;
};
export type MarketplaceClient = {
  from(table: string): Query;
  storage: { from(bucket: string): { getPublicUrl(path: string): { data: { publicUrl: string } } } };
};

export type Listing = {
  id: string; name: string; initials: string; avatarUrl: string; campus: string; course: string;
  category: string; service: string; description: string; bio: string; price: number; currency?: string;
  rating: number; reviews: number; bookings: number; color: string; verified: boolean; available: string;
  groups: boolean; portfolio: { title: string; description: string; image: string }[];
  skills: string[]; cvPath: string; cvName: string; negotiationMode: string;
  serviceId?: string; deliveryMethod?: string; estimatedDelivery?: string; priceType?: string;
  minimumPrice?: number | string | null; coverImagePath?: string | null; coverImage?: string; createdAt?: string;
};
export type MarketService = {
  id: string; providerId: string; title: string; category: string; createdAt: string; description: string;
  price: number; groups: boolean; active: boolean; currency?: string; negotiationMode: string;
  deliveryMethod: string; estimatedDelivery: string; priceType: string; minimumPrice: number | string | null; coverImagePath: string | null;
};
// One of the student's own portfolio items, with what removing it needs.
export type PortfolioItem = { id: string; title: string; description: string; imagePath: string; image: string };
export type Review = { bookingId: string; providerId: string; rating: number; text: string; date: string };
export type Marketplace = {
  providers: Listing[]; services: MarketService[]; saved: string[]; blocked: string[]; ownPortfolio: PortfolioItem[];
  reviews: Review[]; schedulesAvailable: boolean;
  // Providers with published hours, mapped to the hours' time zone.
  scheduled: Map<string, string>;
  // The student's own hours, published or saved privately.
  ownSchedule: OwnSchedule | null;
};
export type OwnSchedule = Schedule & { is_published: boolean };
export type OwnProfile = { id: string; name: string; university: string; course: string; bio: string; verified: boolean; avatarUrl: string; skills: string[]; cvPath: string; cvName: string };

const DATA_PAGE_SIZE = 100;
type Read = <T>(request: PromiseLike<T>) => PromiseLike<T>;

export async function loadAllRows(createQuery: () => Query, pageSize = DATA_PAGE_SIZE): Promise<Rows<Record<string, unknown>>> {
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await createQuery().range(start, start + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return { data: rows, error: null };
  }
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function toService(row: Row, fromDirectory: boolean, minimumByService: Map<string, number>): MarketService {
  return fromDirectory ? {
    id: row.service_id, providerId: row.provider_id, title: row.service_title, category: row.category, createdAt: row.service_created_at || "",
    description: row.service_description, price: Number(row.price), groups: row.accepts_groups,
    active: true, currency: row.currency, ...metadata(row as ServiceRow), negotiationMode: normalizeNegotiationMode(row.negotiation_mode),
  } : {
    id: row.id, providerId: row.provider_id, title: row.title, category: row.category, createdAt: row.created_at || "",
    description: row.description, price: Number(row.price), groups: row.accepts_groups,
    active: row.is_active, currency: row.currency, ...metadata(row as ServiceRow), negotiationMode: normalizeNegotiationMode(row.negotiation_mode),
    minimumPrice: minimumByService.get(row.id) ?? null,
  };
}

export async function loadMarketplace(client: MarketplaceClient, me: OwnProfile, read: Read = request => request): Promise<Marketplace> {
  const all = (table: string, build: (query: Query) => Query) => loadAllRows(() => build(client.from(table)));
  const [directory, ownServices, savedServices, blocks, reviews, portfolio, minimums, ownPortfolio] = await read(Promise.all([
    all("provider_directory", query => query.select("*").order("service_id", { ascending: true })),
    all("services", query => query.select("*").eq("provider_id", me.id).order("created_at", { ascending: false }).order("id", { ascending: false })),
    all("saved_services", query => query.select("service_id").order("service_id", { ascending: true })),
    all("user_blocks", query => query.select("blocked_id").eq("blocker_id", me.id).order("blocked_id", { ascending: true })),
    all("reviews", query => query.select("booking_id, provider_id, rating, body, created_at").order("booking_id", { ascending: true })),
    all("portfolio_items", query => query.select("provider_id, title, description, image_path").order("created_at", { ascending: false }).order("id", { ascending: false })),
    all("service_negotiation_settings", query => query.select("service_id, minimum_price").eq("provider_id", me.id).order("service_id", { ascending: true })),
    all("portfolio_items", query => query.select("*").eq("provider_id", me.id).order("created_at", { ascending: false }).order("id", { ascending: false })),
  ]));
  // Published hours power the "Published hours" filter. An older database
  // without the table still shows the marketplace.
  let schedules: Row[] = [];
  let schedulesAvailable = true;
  try {
    const result = await read(client.from("provider_availability").select("*").limit(1000));
    if (result.error) throw result.error;
    schedules = result.data || [];
  } catch {
    schedulesAvailable = false;
  }

  const directoryRows = (directory.data || []) as Row[];
  const ownRows = (ownServices.data || []) as Row[];
  const minimumByService = new Map(((minimums.data || []) as Row[]).map(item => [item.service_id as string, Number(item.minimum_price)]));
  const services = directoryRows.map(row => toService(row, true, minimumByService))
    .concat(ownRows.filter(service => !directoryRows.some(row => row.service_id === service.id)).map(row => toService(row, false, minimumByService)));

  const providerMap = new Map<string, Listing>();
  for (const row of directoryRows) {
    if (!providerMap.has(row.provider_id)) providerMap.set(row.provider_id, {
      id: row.provider_id, name: row.full_name, initials: initialsFor(row.full_name), avatarUrl: row.avatar_url || "", campus: row.university || "Campus not set",
      course: row.course || "Student", category: row.category, service: row.service_title,
      description: row.service_description, bio: row.bio || "", price: Number(row.price), currency: row.currency,
      rating: 0, reviews: 0, bookings: Number(row.completed_bookings) || 0, color: "blue", verified: row.campus_verified,
      available: "Message to ask", groups: row.accepts_groups, portfolio: [], ...metadata(row as ServiceRow),
      skills: row.skills || [], cvPath: row.cv_path || "", cvName: row.cv_name || "",
      negotiationMode: normalizeNegotiationMode(row.negotiation_mode),
    });
  }
  const ownActive = ownRows.find(service => service.is_active);
  if (ownActive && !providerMap.has(me.id)) {
    providerMap.set(me.id, {
      id: me.id, name: me.name, initials: initialsFor(me.name), avatarUrl: me.avatarUrl,
      campus: me.university || "Campus not set", course: me.course || "Student", bio: me.bio,
      category: ownActive.category, service: ownActive.title, description: ownActive.description, price: Number(ownActive.price),
      currency: ownActive.currency, rating: 0, reviews: 0, bookings: 0, color: "blue", verified: me.verified, available: "Message to ask",
      groups: ownActive.accepts_groups, portfolio: [], ...metadata(ownActive as ServiceRow), negotiationMode: normalizeNegotiationMode(ownActive.negotiation_mode),
      minimumPrice: minimumByService.get(ownActive.id) ?? null, skills: me.skills, cvPath: me.cvPath, cvName: me.cvName,
    });
  }
  const providers = [...providerMap.values()];
  for (const item of (portfolio.data || []) as Row[]) {
    providerMap.get(item.provider_id)?.portfolio.push({
      title: item.title, description: item.description || "",
      image: item.image_path ? client.storage.from("portfolio-images").getPublicUrl(item.image_path).data.publicUrl : "",
    });
  }
  const savedIds = ((savedServices.data || []) as Row[]).map(item => item.service_id);
  const saved = [...new Set(services.filter(service => savedIds.includes(service.id)).map(service => service.providerId))];
  const reviewList: Review[] = ((reviews.data || []) as Row[]).map(review => ({
    bookingId: review.booking_id, providerId: review.provider_id, rating: review.rating, text: review.body, date: review.created_at,
  }));
  for (const provider of providers) {
    const own = reviewList.filter(review => review.providerId === provider.id);
    provider.rating = own.length ? own.reduce((total, review) => total + Number(review.rating), 0) / own.length : 0;
    provider.reviews = own.length;
  }
  return {
    providers, services, saved, reviews: reviewList, schedulesAvailable,
    ownPortfolio: ((ownPortfolio.data || []) as Row[]).map(item => ({
      id: item.id, title: item.title, description: item.description || "", imagePath: item.image_path || "",
      image: item.image_path ? client.storage.from("portfolio-images").getPublicUrl(item.image_path).data.publicUrl : "",
    })),
    blocked: ((blocks.data || []) as Row[]).map(block => block.blocked_id),
    ownSchedule: (schedules.find(item => item.provider_id === me.id) as OwnSchedule | undefined) ?? null,
    scheduled: new Map(schedules.filter(item => item.is_published).map(item => [item.provider_id as string, String(item.timezone || "")])),
  };
}

// Saves or unsaves every service of a provider, as the dashboard always has.
export async function setProviderSaved(client: MarketplaceClient, userId: string, services: MarketService[], providerId: string, saving: boolean) {
  const changes = await Promise.all(services.filter(service => service.providerId === providerId).map(service => saving
    ? client.from("saved_services").upsert({ user_id: userId, service_id: service.id }, { onConflict: "user_id,service_id", ignoreDuplicates: true })
    : client.from("saved_services").delete().eq("user_id", userId).eq("service_id", service.id)));
  const failed = changes.find(result => result.error);
  if (failed) throw failed.error;
}
