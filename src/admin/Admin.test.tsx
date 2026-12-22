import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { AdminApp } from "./AdminApp";
import type { AdminWindow } from "./context";
import { activityChart, demandGapRows, formatBytes, quota } from "./data";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
});
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Result = { data: unknown; error: unknown; count?: number };
let replaced: string[] = [];
let calls: { name: string; body: Row }[] = [];
let respond: (path: string, options?: RequestInit) => Response;
beforeEach(() => {
  window.history.replaceState(null, "", "/admin.html");
  replaced = []; calls = [];
  respond = () => new Response("{}", { status: 500 });
  vi.stubGlobal("fetch", vi.fn(async (path: string, options?: RequestInit) => respond(path, options)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.className = ""; });

const now = new Date().toISOString();
const tables = (): Record<string, Row[]> => ({
  profiles: [{ id: "admin", full_name: "Ama Mensah", role: "admin", created_at: now, campus_verified: true }, { id: "s1", full_name: "Kofi", role: "student", created_at: now, campus_verified: false }],
  services: [{ id: "1", provider_id: "p1", category: "Design", is_active: true }, { id: "2", provider_id: "p1", category: "Design", is_active: true }],
  bookings: [
    { id: "b1", created_at: now, scheduled_at: now, status: "pending", customer: { full_name: "Ama Owusu" }, provider: { full_name: "Kojo" }, service: { title: "Math tutoring" } },
    { id: "b2", created_at: now, scheduled_at: now, status: "confirmed", provider_completed_at: now, customer: { full_name: "=Efua" }, provider: { full_name: "Yaw" }, service: { title: "Logo" }, group_booking_id: "g" },
  ],
  group_bookings: [{ id: "g" }],
  verification_requests: [{ id: "v1", status: "open", university_email: "kofi@ug.edu.gh", id_photo_path: "s1/id.jpg", profile: { full_name: "Kofi Annan", university: "UG" } }],
  reports: [{ id: "r1", status: "open", reason: "Fraud", details: "<img src=x>", created_at: now, reported_user_id: "s1", reporter: { full_name: "Esi" }, reported: { full_name: "Kofi" }, campus_request_id: "c1" }],
  moderation_actions: [{ id: "m1", action_type: "suspension", reason: "Spam", message: "Stop", created_at: now, reported_user_id: "s1", reported: { full_name: "Kofi", moderation_status: "suspended" }, administrator: { full_name: "Ama" } }],
  support_tickets: [{ id: "t1", user_id: "s1", category: "Bug", message: "<b>Broken</b>", status: "open", created_at: now, screenshot_url: null }],
  notifications: [{ id: "n1", user_id: "admin", title: "New report", body: "Look", read_at: null, created_at: now }],
  campus_requests: [{ id: "q1", category: "design", requester_id: "s1", status: "open", expires_at: "2999-01-01" }, { id: "q2", category: "Design", requester_id: "s2", status: "open", expires_at: "2999-01-01" }],
});

function setup({ db = tables(), session = true, fail = {} as Record<string, unknown>, intercept, sync = async () => {} }: {
  db?: Record<string, Row[]>; session?: boolean; fail?: Record<string, unknown>; intercept?: (table: string, op: string) => Promise<Result> | undefined; sync?: () => Promise<unknown>;
} = {}) {
  const from = (table: string) => {
    let op = "read", values: Row = {}, limit = 1e9, single = false;
    const filters: ((row: Row) => boolean)[] = [];
    const run = async (): Promise<Result> => {
      const early = intercept?.(table, op);
      if (early) return early;
      if (fail[`${op}:${table}`]) return { data: null, error: fail[`${op}:${table}`] };
      const rows = (db[table] || []).filter(row => filters.every(filter => filter(row)));
      if (op === "update") { calls.push({ name: `update:${table}`, body: values }); rows.forEach(row => Object.assign(row, values)); }
      return { data: single ? rows[0] : rows.slice(0, limit), error: null, count: rows.length };
    };
    const chain: Row = {
      select: () => chain, order: () => chain, range: () => chain,
      update: (next: Row) => { op = "update"; values = next; return chain; },
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === undefined || row[key] === value); return chain; },
      in: (key: string, list: unknown[]) => { filters.push(row => list.includes(row[key])); return chain; },
      is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return chain; },
      not: (key: string) => { filters.push(row => row[key] != null); return chain; },
      gte: () => chain, gt: () => chain, limit: (size: number) => { limit = size; return chain; }, single: () => { single = true; return chain; },
      then: (resolve: (value: Result) => void, reject: (error: unknown) => void) => run().then(resolve, reject),
    };
    return chain;
  };
  const env = {
    location: { replace: (to: string) => { replaced.push(to); } },
    skillflexSupabase: {
      auth: { getSession: async () => ({ data: { session: session ? { access_token: "t", user: { id: "admin" } } : null }, error: null }), onAuthStateChange: () => {} },
      from, rpc: async (name: string, body: Row) => {
        calls.push({ name, body });
        if (fail[name]) return { data: null, error: fail[name] };
        if (name === "review_verification_request") db.verification_requests = [];
        return { data: name === "read_marketplace_journey" ? [{ event_name: "search", students: 7 }] : null, error: null };
      },
      storage: { from: (bucket: string) => ({
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://db.test/${path}` }, error: null }),
        remove: async (paths: string[]) => { calls.push({ name: `remove:${bucket}`, body: { paths } }); return { error: fail[`remove:${bucket}`] ?? null }; },
      }) },
    },
    syncSkillflexServerSession: sync, clearSkillflexServerSession: async () => {}, clearExpiredSkillflexSession: async () => { calls.push({ name: "clearExpired", body: {} }); }, skillflexSignOut: async () => { calls.push({ name: "signOut", body: {} }); },
  } as unknown as AdminWindow;
  render(<AdminApp window={env} />);
}
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const text = (selector: string) => $(selector)?.textContent;
const click = async (target: string | Element) => { fireEvent.click(typeof target === "string" ? $(target) : target); await settle(); };
const button = (label: string, within = "body") => [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find(item => item.textContent === label)!;
const open = async (options?: Parameters<typeof setup>[0]) => { setup(options); await settle(); };

test("the gate opens for an administrator only, and never shows data to others", async () => {
  await open();
  expect(document.body.classList.contains("admin-ready")).toBe(true);
  expect($("#admin-auth-gate").hidden).toBe(true);
  expect($("#admin-auth-gate").hasAttribute("aria-busy")).toBe(false);
  cleanup();
  const db = tables();
  db.profiles[0].role = "student";
  await open({ db });
  expect(replaced).toEqual(["index.html"]);
  expect($(".app-shell")).toBeNull();
  cleanup();
  await open({ session: false });
  expect(replaced.at(-1)).toBe("login.html?next=admin");
});

test("an expired server session returns to sign-in; other failures offer Try again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await open({ sync: async () => { throw Object.assign(new Error("expired"), { status: 401 }); } });
  expect(calls.map(call => call.name)).toContain("clearExpired");
  expect(replaced).toEqual(["login.html?next=admin"]);
  cleanup();
  await open({ fail: { "read:reports": { message: "offline" } } });
  expect(text("#admin-auth-status")).toContain("Could not verify administrator access. offline");
  expect(button("Try again")).toBeTruthy();
  expect(document.body.classList.contains("admin-locked")).toBe(true);
});

test("overview numbers and menu badges count what needs attention", async () => {
  await open();
  expect([...document.querySelectorAll(".stat-value")].map(node => node.textContent)).toEqual(["2", "1", "2", "1"]);
  const badge = (id: string) => $(`.side-nav [href="#${id}"] .nav-count`)?.textContent;
  expect(["bookings", "verification", "safety", "support-tickets", "students"].map(badge)).toEqual(["2", "1", "1", "1", "4"]);
  expect(text(".attention-total")).toBe("4");
  expect(text("#verified-rate")).toBe("50");
});

test("unknown completion counts hide the badges and explain why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let bookingReads = 0;
  await open({ intercept: table => table === "bookings" && ++bookingReads === 5 ? Promise.resolve({ data: null, error: { code: "42703", message: "column provider_completed_at does not exist" } }) : undefined });
  expect($('.side-nav [href="#bookings"] .nav-count')).toBeNull();
  expect(text(".attention-total")).toBe("—");
  expect(text("#booking-completion-migration-notice")).toContain("20261107120000_client_completion_verification.sql");
});

test("the hash picks the section, also from a panel inside it; search filters bookings", async () => {
  window.history.replaceState(null, "", "/admin.html#moderation-history");
  await open();
  const visible = () => [...document.querySelectorAll<HTMLElement>(".admin-view")].filter(view => !view.hidden).map(view => view.id);
  expect(visible()).toEqual(["safety"]);
  expect(text("#admin-page-title")).toBe("Trust & safety");
  fireEvent.change($("#global-search"), { target: { value: " MATH " } });
  await settle();
  expect(visible()).toEqual(["bookings"]);
  expect(document.querySelectorAll("#booking-rows tr")).toHaveLength(1);
  expect(text(".bookings-panel .panel-heading p")).toBe("Showing 1 of 2 bookings");
  fireEvent.change($("#global-search"), { target: { value: "nobody" } });
  expect(text("#empty-state")).toBe("No bookings match “nobody”.");
  fireEvent.keyDown(document, { key: "k", ctrlKey: true });
  expect(document.activeElement?.id).toBe("global-search");
});

test("the export holds every booking, with formulas as text", async () => {
  await open();
  let csv: Blob | undefined;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => { csv = blob; return "blob:x"; }, revokeObjectURL() {} }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await click("#export-button");
  const content = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(csv!); });
  expect(content.split("\r\n")).toHaveLength(3);
  expect(content).toContain("Math tutoring");
  expect(content).not.toMatch(/(^|,)"?=Efua/m);
});

test("an ID can be approved only once its photo shows, then the photo is deleted", async () => {
  await open();
  await click("[data-verification-id='v1']");
  expect($<HTMLButtonElement>("#verification-approve").disabled).toBe(true);
  fireEvent.load($("#verification-review-image"));
  await click("#verification-approve");
  expect(calls).toContainEqual({ name: "review_verification_request", body: { p_request_id: "v1", p_approve: true } });
  expect(calls).toContainEqual({ name: "remove:student-verification-ids", body: { paths: ["s1/id.jpg"] } });
  expect(text("#toast")).toBe("Student verified. The ID photo was deleted.");
  expect(text(".queue-count")).toBe("0 pending");
});

test("a failed review keeps the dialog and photo; a photo left behind is reported", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const fail: Record<string, unknown> = { review_verification_request: { message: "Already reviewed" } };
  await open({ fail });
  await click("[data-verification-id='v1']");
  await click("#verification-reject");
  expect(text("#toast")).toBe("Already reviewed");
  expect($<HTMLButtonElement>("#verification-reject").disabled).toBe(false);
  expect(calls.some(call => call.name.startsWith("remove"))).toBe(false);
  delete fail.review_verification_request;
  fail["remove:student-verification-ids"] = { message: "offline" };
  await click("#verification-reject");
  expect(text("#toast")).toContain("the ID photo could not be deleted");
});

test("moderation: a declined ban sends nothing, a refusal keeps the form, a restore needs no action choice", async () => {
  await open();
  const sent = () => vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/admin-moderation").map(([, options]) => JSON.parse(String(options!.body)));
  await click("[data-open-moderation]");
  fireEvent.change($("#moderation-action"), { target: { value: "ban" } });
  fireEvent.change($("#moderation-reason"), { target: { value: "Fraud reports" } });
  vi.stubGlobal("confirm", () => false);
  fireEvent.submit($("#moderation-form")); await settle();
  expect(sent()).toEqual([]);
  vi.stubGlobal("confirm", () => true);
  respond = () => new Response(JSON.stringify({ error: "Report already closed." }), { status: 409 });
  fireEvent.submit($("#moderation-form")); await settle();
  expect(sent()[0]).toMatchObject({ reportId: "r1", action: "ban", reportedUserId: "s1", reason: "Fraud reports" });
  expect(text("#moderation-status")).toBe("Report already closed.");
  await click(button("Cancel", "#moderation-dialog"));
  respond = () => new Response("{}", { status: 200 });
  await click("[data-restore-user-id='s1']");
  expect($("#moderation-action")).toBeNull();
  fireEvent.submit($("#moderation-form")); await settle();
  expect(sent()[1]).toMatchObject({ reportId: null, action: "restore", reportedUserId: "s1" });
  expect(text("#toast")).toBe("Account restored and the person has been notified.");
});

test("reports: text is never markup; remove the request, then resolve", async () => {
  await open();
  expect($("#report-rows img")).toBeNull();
  expect(text("#report-rows")).toContain("<img src=x>");
  await click("[data-remove-campus-request]");
  expect(calls).toContainEqual({ name: "close_campus_request", body: { p_request_id: "c1", p_remove: true } });
  expect(text("[data-remove-campus-request]")).toBe("Request removed");
  await click("[data-report-action='resolved']");
  expect(calls.find(call => call.name === "update:reports")?.body).toMatchObject({ status: "resolved", resolved_by: "admin" });
  expect(text("#report-rows")).toBe("No open safety reports.");
});

test("support tickets ignore out-of-order answers and show their text as text", async () => {
  const pending: ((result: Result) => void)[] = [];
  let hold = false;
  await open({ intercept: (table, op) => hold && table === "support_tickets" && op === "read" ? new Promise(resolve => pending.push(resolve)) : undefined });
  expect(text(".support-ticket-message")).toBe("<b>Broken</b>");
  hold = true;
  await click("#support-queue-refresh");
  await click("[data-ticket-status='reviewing']");
  const ticket = (message: string) => ({ data: [{ ...tables().support_tickets[0], message }], error: null, count: 1 });
  await act(async () => { pending[1](ticket("new result")); }); await settle();
  await act(async () => { pending[0](ticket("old result")); }); await settle();
  expect(text("#support-ticket-rows")).toContain("new result");
  expect(text("#support-ticket-rows")).not.toContain("old result");
});

test("notifications belong to the administrator and are read one at a time", async () => {
  await open();
  expect($(".notification-button").getAttribute("aria-label")).toBe("Notifications, 1 unread");
  await click(".notification-button");
  await click(button("Mark as read"));
  expect(calls.filter(call => call.name === "update:notifications")).toHaveLength(1);
  expect($(".notification-button").getAttribute("aria-label")).toBe("Notifications");
});

test("provider demand and the discovery journey load with the dashboard", async () => {
  await open();
  expect(text("#demand-gap-focus-count")).toBe("1");
  expect(text("#demand-gap-rows")).toContain("Short by 1 provider based on current buyer interest.");
  expect(text("#journey-metrics")).toContain("Search: 7");
});

test("telemetry loads only while System status is open", async () => {
  respond = path => path === "/api/health" ? new Response(JSON.stringify({ status: "ok", supabaseConfigured: true, services: { auth: "ok", database: "ok" } }))
    : new Response(JSON.stringify({ analysis: { sampleCount: 3, windowHours: 1, alerts: [{ severity: "critical", message: "Disk nearly full" }], current: { sampled_at: now, database_bytes: 950, storage_bytes: 10, active_connections: 2, max_connections: 60, auth_ok: true, database_ok: true, auth_probe_ms: 1, database_probe_ms: 2 } }, limits: { databaseBytes: 1000 }, samples: [] }));
  await open();
  const asked = () => vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/admin-observability").length;
  expect(text("#system-status")).toBe("All systems operational");
  expect(asked()).toBe(0);
  await click('.side-nav [href="#activity"]');
  expect(asked()).toBe(1);
  expect($("#operations-database-meter").dataset.status).toBe("critical");
  expect(text("#operations-alerts")).toContain("Critical · Disk nearly full");
});

test("signing out leaves the page", async () => {
  await open();
  await click(".admin-signout-button");
  expect(calls.map(call => call.name)).toContain("signOut");
  expect(replaced).toEqual(["/"]);
});

test("demand compares distinct buyers with distinct providers", () => {
  const buyers = [["Tutoring", 1], ["tutoring", 1], ["Tutoring", 2], ["Design", 3], ["Design", 4], ["Design", 5]].map(([category, id]) => ({ category, requester_id: `b${id}` }));
  const providers = [["TUTORING", 1], ["Tutoring", 1], ["Design", 6], ["Design", 7], ["Photography", 8]].map(([category, id]) => ({ category, provider_id: `p${id}` }));
  expect(demandGapRows(buyers, providers)).toEqual([
    { category: "Design", buyerCount: 3, requestCount: 3, providerCount: 2, gap: 1, priority: "Recruit now" },
    { category: "Tutoring", buyerCount: 2, requestCount: 3, providerCount: 1, gap: 1, priority: "Build supply" },
    { category: "Photography", buyerCount: 0, requestCount: 0, providerCount: 1, gap: 0, priority: "No open demand" },
  ]);
});

test("chart, byte and quota rules", () => {
  const at = (days: number) => new Date(Date.UTC(2026, 5, 20 - days, 12)).toISOString();
  const chart = activityChart({ bookings: [at(0), at(1), at(8)], students: [at(0)] }, 7, new Date(Date.UTC(2026, 5, 20, 13)));
  expect(chart.change).toBe("+100.0%");
  expect(chart.summary).toBe("2 bookings · 1 new students");
  expect(chart.yLabels).toEqual(["4", "3", "2", "1", "0"]);
  expect([formatBytes(512), formatBytes(1536), formatBytes(-1)]).toEqual(["512 B", "1.50 KB", "Unknown"]);
  expect([quota(96, 100).status, quota(80, 100).status, quota(1, 0).label]).toEqual(["critical", "warning", "Plan quota not configured"]);
});
