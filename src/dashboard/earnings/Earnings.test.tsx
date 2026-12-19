import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { readIntent, type PayoutState } from "./data";
import { Earnings } from "./Earnings";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});
beforeEach(() => { window.history.replaceState(null, "", "/#earnings"); localStorage.clear(); });
afterEach(() => { cleanup(); document.body.className = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const completed = (id: string, extra: Record<string, unknown> = {}) => ({
  id, service_id: `svc-${id}`, provider_id: "me", customer_id: "c1", customer_name: "Kofi", service_title: `Service ${id}`, category: "Tutoring",
  status: "completed", customer_completed_at: "2026-12-10T10:00:00Z", scheduled_at: "2026-12-09T10:00:00Z", agreed_price: 50, listed_price: 50,
  currency: "GHS", payment_status: "paid", provider_earnings_status: "eligible_for_payout", ...extra,
});

const wallet = (extra: Partial<PayoutState> = {}): PayoutState => ({
  transfersEnabled: true, testMode: false, earnedMinor: 10000, pendingMinor: 2500, availableMinor: 7000, reservedMinor: 0, withdrawnMinor: 3000,
  recipients: [{ id: "r1", name: "Ama Mensah", recipient_type: "mobile_money", bank_name: "MTN", account_last_four: "4567" }],
  withdrawals: [], ledger: [{ entry_type: "payment_deposit", amount_minor: 10000, created_at: "2026-12-10T10:00:00Z", reference: "pay_1" }], ...extra,
});

type Reply = { status?: number; body: unknown };
// Fake /api/payouts: one handler per action ("state" for GET); records each request body.
function stubPayouts(handlers: Record<string, (body: Record<string, unknown>) => Reply>) {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    requests.push(body);
    const reply = handlers[body.action ?? "state"]?.(body) ?? { status: 500, body: { error: "unexpected" } };
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  }));
  return requests;
}

function setup(bookings: Record<string, unknown>[] = [completed("b1")]) {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain, in: () => chain, or: () => chain, order: () => chain, range: () => chain, limit: () => chain,
      single: async () => ({ data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void) => Promise.resolve({ data: table === "booking_directory" ? bookings : [], error: null }).then(resolve),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from, rpc: async () => ({ data: [], error: null }), storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  } as unknown as DashboardClient;
  const env: ShellWindow = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {},
    location: { replace: () => {} }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => '<div class="sk-stack"></div>', showError: target => { target.textContent = "Load failed"; } },
  };
  render(<Dashboard window={env} sections={{ earnings: <Earnings /> }} wrapper={Providers} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector(selector) as T;
  const text = (selector: string) => $(selector).textContent;
  return { $, text };
}

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
const banks = () => ({ body: { banks: [{ code: "MTN", name: "MTN", type: "mobile_money" }, { code: "058", name: "GTBank", type: "ghipss" }] } });

test("shows wallet totals, destinations, ledger and completed jobs", async () => {
  stubPayouts({ state: () => ({ body: wallet() }), banks });
  const page = setup();
  await settle();
  expect(page.text("#earnings-total")).toBe("GH₵ 125");
  expect(page.text("#earnings-available")).toBe("GH₵ 70");
  expect(page.text("#earnings-pending")).toBe("GH₵ 25 is waiting for customer completion verification.");
  expect(page.text("#wallet-withdrawn")).toBe("GH₵ 30");
  expect(page.text("#payout-destination-list")).toContain("Mobile money · MTN · ending 4567");
  expect(page.text("#payout-ledger-list")).toContain("Customer payment recorded · not withdrawable");
  expect(page.text("#payout-history-list")).toBe("No withdrawals yet.");
  expect(page.$("#payout-withdraw-open").hasAttribute("disabled")).toBe(false);
  expect(document.querySelectorAll("#earnings-list .booking-card")).toHaveLength(1);
  expect(page.text("#growth-metrics")).toContain("1Completed jobs");
});

test("disabled transfers block withdrawing and explain why", async () => {
  stubPayouts({ state: () => ({ body: wallet({ transfersEnabled: false }) }) });
  const page = setup();
  await settle();
  expect(page.$("#payout-withdraw-open").hasAttribute("disabled")).toBe(true);
  expect(page.text("#earnings-available-note")).toBe("Withdrawal setup is required before funds can be transferred.");
  expect(page.$("#payout-destination-form").hidden).toBe(true);
});

test("the destination type filters banks and changes the account label", async () => {
  stubPayouts({ state: () => ({ body: wallet() }), banks });
  const page = setup();
  await settle();
  const options = () => [...page.$<HTMLSelectElement>("#payout-bank").options].map(option => option.textContent);
  expect(options()).toEqual(["Choose a destination", "GTBank"]);
  fireEvent.change(page.$("#payout-type"), { target: { value: "mobile_money" } });
  expect(options()).toEqual(["Choose a destination", "MTN"]);
  expect(page.text("#payout-account-label")).toBe("Mobile-money number");
});

test("a withdrawal reuses its retry key until the server gives a final status", async () => {
  let reply: Reply = { status: 502, body: { error: "Paystack timed out", reference: "wd_1", status: "processing" } };
  const requests = stubPayouts({ state: () => ({ body: wallet() }), banks, withdraw: () => reply });
  const page = setup();
  await settle();
  fireEvent.click(page.$("#payout-withdraw-open"));
  expect(page.$("#payout-withdraw-form").hidden).toBe(false);
  fireEvent.change(page.$("#payout-amount"), { target: { value: "20" } });
  fireEvent.submit(page.$("#payout-withdraw-form"));
  await settle();
  expect(page.text("#payout-feedback")).toBe("Paystack timed out");
  const first = requests.find(body => body.action === "withdraw")!;
  expect(first).toMatchObject({ recipientId: "r1", amountMinor: 2000 });
  expect(readIntent("me")).toMatchObject({ idempotencyKey: first.idempotencyKey, reference: "wd_1" });

  reply = { body: { reference: "wd_1", status: "successful" } };
  fireEvent.click(page.$("#payout-withdraw-open"));
  fireEvent.change(page.$("#payout-amount"), { target: { value: "20" } });
  fireEvent.submit(page.$("#payout-withdraw-form"));
  await settle();
  const second = requests.filter(body => body.action === "withdraw")[1];
  expect(second.idempotencyKey).toBe(first.idempotencyKey);
  expect(readIntent("me")).toBeNull();
  expect(page.text("#payout-feedback")).toBe("Paystack confirmed your withdrawal.");
});

test("an amount above the available balance is refused without a request", async () => {
  const requests = stubPayouts({ state: () => ({ body: wallet() }), banks });
  const page = setup();
  await settle();
  fireEvent.click(page.$("#payout-withdraw-open"));
  fireEvent.change(page.$("#payout-amount"), { target: { value: "70.01" } });
  fireEvent.submit(page.$("#payout-withdraw-form"));
  await settle();
  expect(page.text("#payout-feedback")).toBe("Enter an amount within your available verified earnings.");
  expect(requests.some(body => body.action === "withdraw")).toBe(false);
});

test("Withdraw without a destination opens the destination form instead", async () => {
  stubPayouts({ state: () => ({ body: wallet({ testMode: true, recipients: [] }) }), banks });
  const page = setup();
  await settle();
  expect(page.$("#payout-destination-form").hidden).toBe(true);
  fireEvent.click(page.$("#payout-withdraw-open"));
  expect(page.$("#payout-withdraw-form").hidden).toBe(true);
  expect(page.$("#payout-destination-form").hidden).toBe(false);
  expect(page.text("#payout-feedback")).toBe("Add and verify a bank or mobile-money destination before withdrawing.");
});

test("saving a destination sends the chosen bank and reloads the wallet", async () => {
  let saved = false;
  const requests = stubPayouts({
    state: () => ({ body: saved ? wallet() : wallet({ recipients: [] }) }), banks,
    recipient: () => { saved = true; return { body: { ok: true } }; },
  });
  const page = setup();
  await settle();
  fireEvent.change(page.$("#payout-bank"), { target: { value: "058" } });
  fireEvent.change(page.$("#payout-name"), { target: { value: "Ama Mensah" } });
  fireEvent.change(page.$("#payout-account"), { target: { value: "0123456789" } });
  fireEvent.submit(page.$("#payout-destination-form"));
  await settle();
  expect(requests.find(body => body.action === "recipient")).toMatchObject({ type: "nuban", bankCode: "058", bankName: "GTBank", name: "Ama Mensah", accountNumber: "0123456789" });
  expect(page.text("#payout-feedback")).toBe("Payout destination saved securely with Paystack.");
  expect(page.text("#payout-destination-list")).toContain("ending 4567");
});

test("Check status asks Paystack and shows the result", async () => {
  let status = "processing";
  stubPayouts({
    state: () => ({ body: wallet({ withdrawals: [{ reference: "wd_2", recipient_id: "r1", amount_minor: 1500, status, created_at: "2026-12-11T10:00:00Z" }] }) }), banks,
    check: () => { status = "failed"; return { body: { status } }; },
  });
  const page = setup();
  await settle();
  fireEvent.click(page.$('[data-payout-check="wd_2"]'));
  await settle();
  expect(page.text("#payout-feedback")).toBe("The withdrawal failed. The reserved amount has been returned to your available balance.");
  expect(page.text("#payout-history-list")).toContain("Failed");
  expect(page.$('[data-payout-check="wd_2"]')).toBeNull();
});
