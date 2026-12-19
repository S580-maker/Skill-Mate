import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { toLocalBookingStatus } from "./data";
import { Discover } from "../marketplace/Discover";
import { MyBookings } from "./MyBookings";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => window.history.replaceState(null, "", "/#bookings"));
afterEach(() => { cleanup(); document.body.className = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const future = new Date(Date.now() + 3 * 86400000).toISOString();
const booking = (id: string, extra: Record<string, unknown>) => ({
  id, service_id: `svc-${id}`, provider_id: "p1", customer_id: "me", customer_name: "Ama Mensah", service_title: `Service ${id}`,
  category: "Tutoring", status: "pending", scheduled_at: future, agreed_price: 50, listed_price: 50, currency: "GHS", payment_status: "not_due", ...extra,
});

// One provider with one fixed-price service, in the directory Discover reads.
const listing = (extra: Record<string, unknown> = {}) => ({
  provider_id: "p1", full_name: "Kofi Boateng", university: "University of Ghana", campus_verified: true, service_id: "svc-1",
  service_title: "Maths tutoring", category: "Tutoring", service_description: "Calculus help", price: 40, currency: "GHS", avatar_url: null, course: "", bio: "", skills: [], accepts_groups: false,
  service_created_at: "2026-12-01T00:00:00Z", completed_bookings: 0, negotiation_mode: "fixed", price_type: "fixed", delivery_method: "both", ...extra,
});

function fakeClient(bookings: Record<string, unknown>[], { failRpc = false, failInsert = false, directory = [] as Record<string, unknown>[], schedules = [] as Record<string, unknown>[], slots = [] as unknown[] } = {}) {
  const rows: Record<string, Record<string, unknown>[]> = { booking_directory: bookings, user_locations: [], reviews: [], provider_directory: directory, provider_availability: schedules };
  const calls: string[] = [];
  const from = (table: string) => {
    const result = () => ({ data: table === "profiles" ? null : rows[table] ?? [], error: null });
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain, in: () => chain, order: () => chain, range: () => chain, limit: () => chain,
      single: async () => ({ data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      insert: async (values: Record<string, unknown>) => {
        if (table === "bookings") {
          if (failInsert) return { error: { message: "offline" } };
          calls.push(`insert:bookings:${values.service_id}:${values.scheduled_at}:${values.location}:${values.note}`);
          rows.booking_directory = [...rows.booking_directory, { ...values, status: "pending", service_title: "Maths tutoring", payment_status: "not_due" }];
          return { error: null };
        }
        calls.push(`insert:${table}:${values.rating}:${values.body}`); rows[table] = [...(rows[table] ?? []), values]; return { error: null };
      },
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(result()).then(resolve, reject),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`rpc:${name}:${args.p_status ?? args.p_proposed_at ?? args.p_day ?? ""}`);
      if (name === "available_provider_slots") return { data: slots, error: null };
      if (name === "record_marketplace_journey") return { data: null, error: null };
      if (name === "propose_booking_appointment") return { data: null, error: null };
      if (name === "respond_booking_appointment") {
        const row = rows.booking_directory.find(item => item.pending_appointment_proposal_id === args.p_proposal_id)!;
        if (args.p_accept) row.scheduled_at = row.pending_appointment_at;
        Object.assign(row, { pending_appointment_proposal_id: null, pending_appointment_at: null });
        return { data: null, error: null };
      }
      if (failRpc) return { data: null, error: { message: "already reserved" } };
      const row = rows.booking_directory.find(item => item.id === args.p_booking_id)!;
      if (name === "accept_booking_request") Object.assign(row, { provider_accepted_at: new Date().toISOString(), payment_status: "awaiting_payment" });
      if (name === "update_booking_status") row.status = args.p_status;
      if (name === "cancel_unpaid_booking_by_customer") row.status = "cancelled";
      return { data: null, error: null };
    },
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  };
  return { client: client as unknown as DashboardClient, calls };
}

function setup(bookings: Record<string, unknown>[], options: Parameters<typeof fakeClient>[1] = {}, sections: Record<string, ReactElement> = { bookings: <MyBookings /> }) {
  const { client, calls } = fakeClient(bookings, options);
  const env: ShellWindow = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {},
    location: { replace: () => {} }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => '<div class="sk-stack"></div>', showError: target => { target.textContent = "Load failed"; } },
  };
  render(<Dashboard window={env} sections={sections} wrapper={Providers} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector(selector) as T;
  const button = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll("button")].find(node => node.textContent?.trim() === text) as HTMLButtonElement;
  const statuses = () => [...document.querySelectorAll("#user-booking-list .status")].map(node => node.textContent);
  return { calls, $, button, statuses };
}

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)); });

test("database statuses map to the labels the cards use", () => {
  expect(toLocalBookingStatus({ status: "confirmed", work_started_at: "x" })).toBe("In progress");
  expect(toLocalBookingStatus({ status: "confirmed", provider_completed_at: "x" })).toBe("Awaiting verification");
  expect(toLocalBookingStatus({ status: "completed", provider_completed_at: "x" })).toBe("Awaiting verification");
  expect(toLocalBookingStatus({ status: "completed", customer_completed_at: "x" })).toBe("Completed");
});

test("sent and received bookings are split, with a new-request count", async () => {
  const page = setup([booking("b1", {}), booking("b2", { provider_id: "me", customer_id: "c1", customer_name: "Kofi" })]);
  await settle();
  expect(page.statuses()).toEqual(["Awaiting confirmation"]);
  expect(page.$("#all-booking-count").textContent).toBe("1");
  expect(page.$(".booking-request-count").textContent).toBe("1");
  expect(page.$("#booking-count").textContent).toBe("2");
  fireEvent.click(page.button("Received 1"));
  expect(page.statuses()).toEqual(["Needs your reply"]);
  expect(page.$("#user-booking-list").textContent).toContain("Requested by Kofi");
});

test("accepting a request calls accept_booking_request and shows awaiting payment", async () => {
  const page = setup([booking("b2", { provider_id: "me", customer_id: "c1" })]);
  await settle();
  fireEvent.click(page.button("Received 1"));
  fireEvent.click(page.button("Accept"));
  await settle();
  expect(page.calls).toContain("rpc:accept_booking_request:");
  expect(page.statuses()).toEqual(["Confirmed · Awaiting payment"]);
});

test("a failed status change rolls back and explains the conflict", async () => {
  const page = setup([booking("b2", { provider_id: "me", customer_id: "c1" })], { failRpc: true });
  await settle();
  fireEvent.click(page.button("Received 1"));
  fireEvent.click(page.button("Decline"));
  await settle();
  expect(page.statuses()).toEqual(["Needs your reply"]);
  expect(page.$("#toast").textContent).toContain("This time conflicts with another booking.");
});

test("the customer verifies completion after confirming", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const page = setup([booking("b1", { status: "confirmed", provider_completed_at: "2026-12-01T00:00:00Z", payment_status: "paid" })]);
  await settle();
  fireEvent.click(page.button("Verify completion"));
  await settle();
  expect(page.calls).toContain("rpc:update_booking_status:completed");
});

test("a completed booking asks for a review and posts it", async () => {
  const page = setup([booking("b1", { status: "completed", customer_completed_at: "2026-12-01T00:00:00Z", payment_status: "paid" })]);
  await settle();
  expect(page.$("#required-review-reminder").hidden).toBe(false);
  fireEvent.click(page.button("Leave review"));
  expect(page.$("#review-modal").hasAttribute("open")).toBe(true);
  fireEvent.change(page.$("#review-rating"), { target: { value: "4" } });
  fireEvent.change(page.$("#review-text"), { target: { value: "Very patient" } });
  fireEvent.submit(page.$("#review-form"));
  await settle();
  expect(page.calls).toContain("insert:reviews:4:Very patient");
  expect(page.$("#review-modal").hasAttribute("open")).toBe(false);
  expect(page.button("Leave review")).toBeUndefined();
  expect(page.$("#required-review-reminder").hidden).toBe(true);
});

test("checkout loads the server quote and starts Paystack with server amounts", async () => {
  const setupPaystack = vi.fn(() => ({ openIframe: vi.fn() }));
  vi.stubGlobal("PaystackPop", { setup: setupPaystack });
  const fetcher = vi.fn(async (path: string) => ({
    ok: true,
    json: async () => path.endsWith("/quote")
      ? { feeBasisPoints: 500, serviceAmountMinor: 5000, bookingFeeMinor: 250, totalAmountMinor: 5250, currency: "GHS", paymentAvailable: true }
      : { reference: "ref-1", publicKey: "pk_test", email: "ama@example.test", totalAmountMinor: 5250, serviceAmountMinor: 5000, bookingFeeMinor: 250, currency: "GHS", testMode: true },
  }));
  vi.stubGlobal("fetch", fetcher);
  const page = setup([booking("b1", { provider_accepted_at: "2026-12-01T00:00:00Z", payment_status: "awaiting_payment" })]);
  await settle();
  fireEvent.click(page.button("Pay now"));
  await settle();
  expect(page.$("#payment-modal").hasAttribute("open")).toBe(true);
  expect(page.$("#payment-fee-rate").textContent).toBe("5%");
  expect(page.$("#payment-total").textContent).toContain("52.50");
  fireEvent.click(page.$("#payment-submit"));
  await settle();
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(["/api/payments/quote", "/api/payments/initialize"]);
  expect(setupPaystack).toHaveBeenCalledWith(expect.objectContaining({ amount: 5250, ref: "ref-1", currency: "GHS" }));
});

test("a processing payment is verified before a customer cancellation, and not cancelled unless it failed", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "processing" }) })));
  const page = setup([booking("b1", { provider_accepted_at: "2026-12-01T00:00:00Z", payment_status: "processing", latest_payment_reference: "ref-1" })]);
  await settle();
  fireEvent.click(page.button("Cancel booking"));
  await settle();
  expect(page.calls.some(call => call.startsWith("rpc:cancel_unpaid_booking_by_customer"))).toBe(false);
  expect(page.$(".booking-payment-status-note").textContent).toContain("was not cancelled");
});

const typeInto = (selector: string, value: string) => fireEvent.change(document.querySelector(selector)!, { target: { value } });

test("Request booking opens the form and sends an insert with a stable request id", async () => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/#home");
  const page = setup([], { directory: [listing()] }, { home: <Discover />, bookings: <MyBookings /> });
  await settle();
  fireEvent.click(page.button("Request booking"));
  await settle();
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
  expect(page.$("#booking-summary-service").textContent).toBe("Maths tutoring");
  expect(page.$("#booking-negotiable-badge").textContent).toBe("Fixed price");
  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  typeInto("#booking-date", day);
  typeInto("#booking-time", "14:30");
  typeInto("#booking-location-type", "other");
  typeInto("#booking-location", "Commonwealth Hall");
  expect(page.$("#booking-save-status").textContent).toContain("Draft saved in this tab");
  fireEvent.submit(page.$("#booking-form"));
  await settle();
  const insert = page.calls.find(call => call.startsWith("insert:bookings:"))!;
  expect(insert).toContain("svc-1");
  expect(insert).toContain("Other: Commonwealth Hall");
  expect(insert).toContain(new Date(`${day}T14:30`).toISOString());
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(false);
  expect(window.location.hash).toBe("#bookings");
  expect(page.statuses()).toEqual(["Awaiting confirmation"]);
});

test("a past time is refused and a failed send reopens the draft with a retry", async () => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/#home");
  const page = setup([], { directory: [listing()], failInsert: true }, { home: <Discover />, bookings: <MyBookings /> });
  await settle();
  fireEvent.click(page.button("Request booking"));
  await settle();
  typeInto("#booking-location-type", "online");
  typeInto("#booking-date", "2020-01-01");
  fireEvent.submit(page.$("#booking-form"));
  await settle();
  expect(page.calls.some(call => call.startsWith("insert:"))).toBe(false);
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  typeInto("#booking-date", day);
  page.$<HTMLTextAreaElement>("#booking-note");
  typeInto("#booking-note", "Bring past papers");
  fireEvent.submit(page.$("#booking-form"));
  await settle();
  expect(page.$("#booking-modal").hasAttribute("open")).toBe(true);
  expect(page.$<HTMLTextAreaElement>("#booking-note").value).toBe("Bring past papers");
  expect(page.button("Retry request")).toBeTruthy();
  expect(page.statuses()).toEqual([]);
});

test("published hours show bookable slots and the slot is booked", async () => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/#home");
  const slot = new Date(Date.now() + 2 * 86400000).toISOString();
  const page = setup([], { directory: [listing()], schedules: [{ provider_id: "p1", is_published: true, timezone: "Africa/Accra" }], slots: [{ starts_at: slot, duration_minutes: 60 }] },
    { home: <Discover />, bookings: <MyBookings /> });
  await settle();
  fireEvent.click(page.button("Request booking"));
  await settle();
  expect(page.$("#booking-slot-label").hidden).toBe(false);
  expect(page.$("#booking-availability-note").textContent).toContain("Times use Africa/Accra");
  typeInto("#booking-slot", slot);
  typeInto("#booking-location-type", "online");
  fireEvent.submit(page.$("#booking-form"));
  await settle();
  expect(page.calls.find(call => call.startsWith("insert:bookings:"))).toContain(slot);
});

test("a provider suggests a new time and the customer accepts it", async () => {
  const later = new Date(Date.now() + 5 * 86400000).toISOString();
  const page = setup([
    booking("b2", { provider_id: "me", customer_id: "c1" }),
    booking("b3", { pending_appointment_proposal_id: "prop-1", pending_appointment_at: later }),
  ]);
  await settle();
  fireEvent.click(page.button("Accept suggested time"));
  await settle();
  expect(page.calls).toContain("rpc:respond_booking_appointment:");
  expect(page.button("Accept suggested time")).toBeUndefined();
  fireEvent.click(page.button("Received 1"));
  fireEvent.click(page.button("Suggest another time"));
  await settle();
  expect(page.$("#appointment-proposal-modal").hasAttribute("open")).toBe(true);
  fireEvent.submit(page.$("#appointment-proposal-form"));
  await settle();
  expect(page.calls.some(call => call.startsWith("rpc:propose_booking_appointment:"))).toBe(true);
  expect(page.$("#appointment-proposal-modal").hasAttribute("open")).toBe(false);
});
