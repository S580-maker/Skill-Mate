import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { toLocalBookingStatus } from "./data";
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

function fakeClient(bookings: Record<string, unknown>[], { failRpc = false } = {}) {
  const rows: Record<string, Record<string, unknown>[]> = { booking_directory: bookings, user_locations: [], reviews: [] };
  const calls: string[] = [];
  const from = (table: string) => {
    const result = () => ({ data: table === "profiles" ? null : rows[table] ?? [], error: null });
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain, in: () => chain, order: () => chain, range: () => chain, limit: () => chain,
      single: async () => ({ data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      insert: async (values: Record<string, unknown>) => { calls.push(`insert:${table}:${values.rating}:${values.body}`); rows[table] = [...(rows[table] ?? []), values]; return { error: null }; },
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(result()).then(resolve, reject),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`rpc:${name}:${args.p_status ?? ""}`);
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

function setup(bookings: Record<string, unknown>[], options: { failRpc?: boolean } = {}) {
  const { client, calls } = fakeClient(bookings, options);
  const env: ShellWindow = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {},
    location: { replace: () => {} }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => '<div class="sk-stack"></div>', showError: target => { target.textContent = "Load failed"; } },
  };
  render(<Dashboard window={env} sections={{ bookings: <MyBookings /> }} wrapper={Providers} />);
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
