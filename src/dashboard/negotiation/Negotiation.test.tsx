import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { MyBookings } from "../bookings/MyBookings";
import { Messages } from "../messages/Messages";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { MAX_ITEM_LABEL, MAX_QUOTE_ITEMS, parseAmount, parseQuote, quoteMessage } from "./quote";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});
beforeEach(() => { window.history.replaceState(null, "", "/#messages"); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { cleanup(); document.body.className = ""; });

// Kofi (p1) offers a negotiable service; the user (me) is the customer.
const listing = (mode = "negotiation") => ({
  provider_id: "p1", full_name: "Kofi Boateng", university: "University of Ghana", campus_verified: true, service_id: "svc-1",
  service_title: "Logo design", category: "Design", service_description: "Two logo concepts", price: 100, currency: "GHS", avatar_url: null,
  course: "", bio: "", skills: [], accepts_groups: false, service_created_at: "2026-12-01T00:00:00Z", completed_bookings: 0,
  negotiation_mode: mode, price_type: "fixed", delivery_method: "online",
});
const negotiation = (extra: Record<string, unknown> = {}) => ({ id: "n1", service_id: "svc-1", provider_id: "p1", customer_id: "me", conversation_id: "c1",
  listed_price: 100, state: "open", agreed_price: null, agreed_scope_snapshot: "", accepted_offer_id: null, created_at: "2026-12-18T09:00:00Z", ...extra });
const offer = (id: string, proposer: string, amount: number, status = "pending") => ({ id, negotiation_id: "n1", proposer_id: proposer, amount, message: "", status, created_at: "2026-12-18T09:05:00Z" });

function fakeClient({ mode = "negotiation", negotiations = [] as Record<string, unknown>[], offers = [] as Record<string, unknown>[], bookings = [] as Record<string, unknown>[] } = {}) {
  const rows: Record<string, Record<string, unknown>[]> = {
    provider_directory: [listing(mode)], conversation_directory: [{ conversation_id: "c1", other_user_id: "p1", other_user_name: "Kofi Boateng" }],
    messages: [], price_negotiations: negotiations, price_offers: offers, booking_directory: bookings, user_locations: [], reviews: [],
  };
  const calls: string[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const list = () => (rows[table] ?? []).filter(item => Object.entries(filters).every(([key, value]) => item[key] === value));
    const chain: Record<string, unknown> = {
      select: () => chain, order: () => chain, limit: () => chain, range: () => chain, in: () => chain, neq: () => chain, is: () => chain, lt: () => chain,
      eq: (column: string, value: unknown) => { filters[column] = value; return chain; },
      update: () => chain, insert: () => chain, abortSignal: () => chain,
      single: async () => table === "profiles"
        ? { data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null }
        : { data: list()[0] ?? null, error: null },
      maybeSingle: async () => ({ data: list()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve({ data: table === "profiles" ? null : list(), error: null }).then(resolve, reject),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`rpc:${name}:${args.p_action ?? args.p_initial_amount ?? args.p_counter_amount ?? ""}`);
      if (name === "start_conversation") return { data: "c1", error: null };
      if (name === "create_price_negotiation") {
        rows.price_negotiations = [negotiation()];
        if (args.p_initial_amount !== null) rows.price_offers = [offer("o-new", "me", Number(args.p_initial_amount))];
        return { data: "n1", error: null };
      }
      if (name === "decide_price_offer") {
        const target = rows.price_offers.find(item => item.id === args.p_offer_id)!;
        if (args.p_action === "accept") {
          target.status = "accepted";
          Object.assign(rows.price_negotiations[0], { state: "agreed", agreed_price: target.amount, accepted_offer_id: target.id });
        } else if (args.p_action === "reject") target.status = "rejected";
        else { target.status = "countered"; rows.price_offers.push({ ...offer("o-counter", "me", Number(args.p_counter_amount)), created_at: "2026-12-18T09:10:00Z" }); }
        return { data: null, error: null };
      }
      if (name === "withdraw_price_offer") {
        const target = rows.price_offers.find(item => item.id === args.p_offer_id)!;
        target.status = "withdrawn";
        return { data: null, error: null };
      }
      return { data: null, error: { code: "PGRST202", message: "not used" } };
    },
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  };
  return { client: client as unknown as DashboardClient, calls };
}

function setup(options: Parameters<typeof fakeClient>[0] = {}) {
  const { client, calls } = fakeClient(options);
  const env: ShellWindow = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {},
    location: { replace: () => {} }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => '<div class="sk-stack"></div>', showError: target => { target.textContent = "Load failed"; } },
  };
  render(<Dashboard window={env} sections={{ messages: <Messages />, bookings: <MyBookings /> }} wrapper={Providers} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const button = (name: string) => [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === name)!;
  const openChat = () => fireEvent.click(document.querySelector("[data-chat='c1']")!);
  return { calls, $, button, openChat };
}

async function settle() { for (let index = 0; index < 8; index += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); }

const text = (selector: string) => document.querySelector(selector)?.textContent;
const plus = () => fireEvent.click(document.querySelector(".chat-plus")!);
const action = (key: string) => document.querySelector<HTMLButtonElement>(`[data-chat-action='${key}']`);

test("+ then Make an offer sends one offer, however often Send is tapped", async () => {
  const page = setup();
  await settle();
  page.openChat();
  expect(text(".price-line-price")).toBe("GH₵ 100 · Negotiate");
  plus();
  expect(action("quote")).toBeNull();
  expect(action("booking")).toBeNull();
  fireEvent.click(action("offer")!);
  await settle();
  expect(document.activeElement?.id).toBe("price-offer-amount");
  expect(text(".offer-form-price")).toBe("Listed price GH₵ 100");
  fireEvent.change(page.$("#price-offer-amount"), { target: { value: "80" } });
  for (let taps = 0; taps < 3; taps += 1) fireEvent.submit(page.$("#price-offer-form"));
  await settle();
  expect(page.calls.filter(call => call.startsWith("rpc:create_price_negotiation"))).toEqual(["rpc:create_price_negotiation:80"]);
  expect(page.$("#price-offer-modal").hasAttribute("open")).toBe(false);
  expect(text(".offer-card .offer-amount")).toBe("GH₵ 80");
  expect(text(".offer-status")).toBe("Pending");
  expect(text(".offer-actions")).toBeUndefined();
  expect(text(".price-line-status")).toBe("Waiting for Kofi Boateng");
  expect(text(".offer-context")).toBe("Logo design · GH₵ 100 listed · GH₵ 20 below listed price");
  expect(text(".offer-waiting")).toContain("We’ll notify you when they reply");
  // One offer waits at a time: behind the + there is only the disabled
  // pending notice, no second "Make an offer".
  plus();
  expect(action("offer")).toBeNull();
  expect(action("offer-pending")?.disabled).toBe(true);
  expect(action("offer-pending")?.textContent).toContain("Offer pending — waiting for Kofi Boateng");
});

test("the price line's Negotiate opens the same sheet; bad prices stay in it", async () => {
  const page = setup();
  await settle();
  page.openChat();
  fireEvent.click(page.button("Negotiate"));
  await settle();
  expect(page.$<HTMLInputElement>("#price-offer-amount").placeholder).toBe("e.g. 80");
  for (const [value, message] of [["", "Enter an amount above GH₵0"], ["0", "Enter an amount above GH₵0"], ["150", "That’s above the listed price of GH₵ 100"]] as const) {
    fireEvent.change(page.$("#price-offer-amount"), { target: { value } });
    fireEvent.blur(page.$("#price-offer-amount"));
    await settle();
    expect(text("#price-offer-hint")).toBe(message);
    expect(page.$<HTMLButtonElement>("#price-offer-submit").disabled).toBe(true);
    fireEvent.submit(page.$("#price-offer-form"));
    await settle();
  }
  fireEvent.change(page.$("#price-offer-amount"), { target: { value: "80" } });
  expect(text("#price-offer-hint")).toBe("GH₵ 20 below listed price (20% less)");
  expect(page.$<HTMLButtonElement>("#price-offer-submit").disabled).toBe(false);
  fireEvent.click([...document.querySelectorAll(".offer-chip")].at(-1)!);
  expect(page.$<HTMLInputElement>("#price-offer-amount").value).toBe("70");
  expect(page.calls.some(call => call.startsWith("rpc:create_price_negotiation"))).toBe(false);
});

test("accepting agrees one price, ends the negotiation and leads to booking", async () => {
  const page = setup({ negotiations: [negotiation()], offers: [offer("o1", "p1", 90)] });
  await settle();
  page.openChat();
  expect(text(".offer-who")).toBe("Kofi Boateng’s offer");
  expect(text(".offer-context")).toBe("Logo design · GH₵ 100 listed · GH₵ 10 below listed price");
  fireEvent.click(page.button("Accept"));
  fireEvent.click(page.button("Decline") ?? document.body);
  await settle();
  expect(page.calls.filter(call => call.startsWith("rpc:decide"))).toEqual(["rpc:decide_price_offer:accept"]);
  expect(text(".offer-card[data-status='agreed'] .offer-who")).toBe("✓ Price agreed");
  expect(text(".offer-amount")).toBe("GH₵ 90");
  expect(text(".price-line-price")).toBe("GH₵ 90 agreed · GH₵ 100 listed");
  expect(page.button("Negotiate")).toBeUndefined();
  fireEvent.click(page.button("Book"));
  await settle();
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
  expect(page.$("#booking-negotiable-badge").textContent).toBe("Agreed");
});

test("a counteroffer replaces the card and folds the earlier offer away", async () => {
  const page = setup({ negotiations: [negotiation()], offers: [offer("o1", "p1", 90)] });
  await settle();
  page.openChat();
  fireEvent.click(page.button("Counter"));
  await settle();
  expect(text("#price-offer-title")).toBe("Counter offer");
  expect(text(".offer-form-price")).toBe("Listed price GH₵ 100 · Their offer GH₵ 90");
  fireEvent.change(page.$("#price-offer-amount"), { target: { value: "70" } });
  fireEvent.submit(page.$("#price-offer-form"));
  await settle();
  expect(page.calls).toContain("rpc:decide_price_offer:counter");
  expect([...document.querySelectorAll(".offer-card .offer-amount")].map(node => node.textContent)).toEqual(["GH₵ 70"]);
  expect(text(".offer-history li")).toBe("Kofi BoatengGH₵ 90Countered");
});

test("declining keeps the chat open for a new offer", async () => {
  const page = setup({ negotiations: [negotiation()], offers: [offer("o1", "p1", 90)] });
  await settle();
  page.openChat();
  fireEvent.click(page.button("Decline"));
  await settle();
  expect(page.calls).toContain("rpc:decide_price_offer:reject");
  expect(text(".offer-status")).toBe("Declined");
  expect(page.button("Negotiate")).toBeTruthy();
});

test("a fixed-price service has no negotiation and goes straight to booking", async () => {
  const page = setup({ mode: "fixed" });
  await settle();
  page.openChat();
  expect(text(".price-line-price")).toBe("GH₵ 100 · Fixed price");
  expect(page.button("Negotiate")).toBeUndefined();
  expect(document.querySelector(".chat-plus")).toBeNull();
  fireEvent.click(page.button("Book"));
  await settle();
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
});

test("the other student's offer appears without a reload", async () => {
  const data = { negotiations: [] as Record<string, unknown>[], offers: [] as Record<string, unknown>[] };
  const page = setup(data);
  await settle();
  page.openChat();
  await settle();
  data.negotiations.push(negotiation());
  data.offers.push(offer("o1", "p1", 85));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await settle();
  expect(text(".offer-amount")).toBe("GH₵ 85");
  expect(text(".price-line-status")).toBe("Offer to answer");
});

const listed = (extra: Record<string, unknown> = {}) => ({ id: "b1", service_id: "svc-1", provider_id: "p1", customer_id: "me", customer_name: "Ama Mensah", service_title: "Logo design", category: "Design",
  agreed_price: 100, listed_price: 100, currency: "GHS", scheduled_at: "2027-03-01T10:00:00Z", status: "pending", duration_minutes: 60, payment_status: "not_due", ...extra });

test("a waiting booking can be negotiated and opened; an accepted one cannot be negotiated", async () => {
  const page = setup({ bookings: [listed()] });
  await settle();
  page.openChat();
  expect(page.button("Negotiate")).toBeTruthy();
  expect(text(".price-line-status")).toBe("Booking pending");
  plus();
  fireEvent.click(action("booking")!);
  await settle();
  expect(window.location.hash).toBe("#bookings");
  cleanup();
  window.history.replaceState(null, "", "/#messages");
  const accepted = setup({ bookings: [listed({ provider_accepted_at: "2026-12-20T10:00:00Z", payment_status: "awaiting_payment" })] });
  await settle();
  accepted.openChat();
  expect(accepted.button("Negotiate")).toBeUndefined();
});

test("a cancelled booking's price is history: the next order starts fresh", async () => {
  const page = setup({ negotiations: [negotiation({ state: "agreed", agreed_price: 90, accepted_offer_id: "o1" })], offers: [offer("o1", "p1", 90, "accepted")],
    bookings: [listed({ status: "cancelled", agreed_price: 90, price_negotiation_id: "n1" })] });
  await settle();
  page.openChat();
  expect(text(".price-line-price")).toBe("GH₵ 100 · Negotiate");
  expect(document.querySelectorAll(".offer-card")).toHaveLength(1);
});

test("a quote only counts as items when they add up to the offer", () => {
  const message = quoteMessage([{ label: "Labour", amount: 50 }, { label: "Taxi: return", amount: 20.5 }]);
  expect(parseQuote(message, 70.5)).toEqual([{ label: "Labour", amount: 50 }, { label: "Taxi: return", amount: 20.5 }]);
  expect(parseQuote(message, 60)).toBeNull();
  expect(parseQuote("Quote please", 60)).toBeNull();
  expect(quoteMessage(Array.from({ length: MAX_QUOTE_ITEMS }, () => ({ label: "x".repeat(MAX_ITEM_LABEL), amount: 9999999.99 }))).length).toBeLessThanOrEqual(500);
  expect([parseAmount("12.5"), parseAmount("12.555"), parseAmount("1e5"), parseAmount(" 7 ")]).toEqual([12.5, null, null, 7]);
});

test("withdrawing your own pending offer asks first, then frees the chat", async () => {
  const page = setup({ negotiations: [negotiation()], offers: [offer("o1", "me", 80)] });
  await settle();
  page.openChat();
  expect(text(".offer-waiting")).toContain("Waiting for Kofi Boateng");
  fireEvent.click(page.button("Withdraw offer"));
  expect(document.body.textContent).toContain("Withdraw your GH₵ 80 offer?");
  fireEvent.click(page.button("Keep offer"));
  expect(text(".offer-status")).toBe("Pending");
  fireEvent.click(page.button("Withdraw offer"));
  fireEvent.click(page.button("Yes, withdraw"));
  await settle();
  expect(page.calls).toContain("rpc:withdraw_price_offer:");
  expect(text(".offer-status")).toBe("Withdrawn");
  expect(page.button("Negotiate")).toBeTruthy();
});
