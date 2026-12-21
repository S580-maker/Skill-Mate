import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { MyBookings } from "../bookings/MyBookings";
import { Messages } from "../messages/Messages";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
  Element.prototype.scrollTo ??= function scrollTo() {};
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

test("the chat panel shows the service and sends a formal proposal", async () => {
  const page = setup({ negotiations: [negotiation()] });
  await settle();
  page.openChat();
  expect(page.$(".chat-negotiation-service-name").textContent).toBe("Logo design");
  expect(page.$(".chat-negotiation-listed-price").textContent).toBe("GH₵ 100 listed");
  expect(page.$(".chat-negotiation-state").textContent).toBe("Negotiation open");
  fireEvent.click(page.button("Propose Price"));
  expect(page.$("#price-offer-modal").hasAttribute("open")).toBe(true);
  fireEvent.change(page.$("#price-offer-amount"), { target: { value: "80" } });
  fireEvent.submit(page.$("#price-offer-form"));
  await settle();
  expect(page.calls).toContain("rpc:create_price_negotiation:80");
  expect(page.$("#price-offer-modal").hasAttribute("open")).toBe(false);
  expect(page.$(".chat-proposal-card .chat-proposal-amount").textContent).toBe("GH₵ 80");
  expect(page.$(".chat-negotiation-state").textContent).toBe("Offer pending");
});

test("prices with more than two decimals are refused", async () => {
  const page = setup({ negotiations: [negotiation()] });
  await settle();
  page.openChat();
  fireEvent.click(page.button("Propose Price"));
  fireEvent.change(page.$("#price-offer-amount"), { target: { value: "80.555" } });
  fireEvent.submit(page.$("#price-offer-form"));
  await settle();
  expect(page.calls.some(call => call.startsWith("rpc:create_price_negotiation"))).toBe(false);
});

test("accepting the provider's offer agrees the price and offers the booking", async () => {
  const page = setup({ negotiations: [negotiation()], offers: [offer("o1", "p1", 90)] });
  await settle();
  page.openChat();
  expect(page.$(".chat-proposal-heading strong").textContent).toBe("Kofi Boateng proposed");
  fireEvent.click(page.button("Accept"));
  await settle();
  expect(page.calls).toContain("rpc:decide_price_offer:accept");
  expect(page.$(".chat-negotiation-state").textContent).toBe("Price agreed");
  expect(page.$(".chat-negotiation-listed-price").textContent).toBe("GH₵ 100 → GH₵ 90");
  fireEvent.click(page.button("Continue to Booking"));
  await settle();
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
  expect(page.$("#booking-negotiable-badge").textContent).toBe("Agreed");
});

test("a counteroffer answers the pending offer with the new amount", async () => {
  const page = setup({ negotiations: [negotiation()], offers: [offer("o1", "p1", 90)] });
  await settle();
  page.openChat();
  fireEvent.click(page.button("Counter"));
  expect(page.$("#price-offer-title").textContent).toBe("Send a counteroffer");
  fireEvent.change(page.$("#price-offer-amount"), { target: { value: "70" } });
  fireEvent.submit(page.$("#price-offer-form"));
  await settle();
  expect(page.calls).toContain("rpc:decide_price_offer:counter");
  expect([...document.querySelectorAll(".chat-proposal-amount")].map(node => node.textContent)).toEqual(["GH₵ 90", "GH₵ 70"]);
});

test("a fixed-price service shows no proposal and goes straight to booking", async () => {
  const page = setup({ mode: "fixed" });
  await settle();
  page.openChat();
  expect(page.$(".chat-negotiation-listed-price").textContent).toBe("Fixed price · GH₵ 100");
  expect(page.button("Propose Price")).toBeUndefined();
  fireEvent.click(page.button("Continue to Booking"));
  await settle();
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
});
