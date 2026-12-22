import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { Discover } from "../marketplace/Discover";
import { MyListings } from "../provider/MyListings";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { requiresHomeScreenInstall } from "./push";
import { Settings } from "./Settings";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => { window.history.replaceState(null, "", "/#profile-settings"); sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.className = ""; });

type Row = Record<string, unknown>;
type Fail = { code?: string; message: string };
// Keeps rows in memory and records each write. `fail` maps "rpc:name",
// "update:table", "insert:table" or "upload:bucket" to an error.
function fakeClient({ rows = {} as Record<string, Row[]>, fail = {} as Record<string, Fail>, verified = true } = {}) {
  const calls: string[] = [];
  const profile: Row = { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true, bio: "Maths tutor", phone_number: "020", campus_verified: verified, cv_path: "me/old.pdf", cv_name: "old.pdf" };
  const tables: Record<string, Row[]> = {
    student_identifiers: [{ student_id: "me", student_id_number: "10203040" }], user_locations: [{ user_id: "me", location_name: "Sarbah Hall" }],
    ...rows, profiles: [profile],
  };
  const from = (table: string) => {
    let work: "read" | "update" | "delete" = "read";
    let values: Row = {};
    const filters: [string, unknown][] = [];
    const matching = () => (tables[table] ?? []).filter(row => filters.every(([column, value]) => row[column] === undefined || row[column] === value));
    const result = () => {
      if (work === "update") {
        if (fail[`update:${table}`]) return { data: null, error: fail[`update:${table}`] };
        calls.push(`update:${table}:${JSON.stringify(values)}`);
        matching().forEach(row => Object.assign(row, values));
      }
      const data = matching();
      if (work === "delete") { calls.push(`delete:${table}:${JSON.stringify(Object.fromEntries(filters))}`); tables[table] = (tables[table] ?? []).filter(row => !data.includes(row)); }
      return { data, error: null };
    };
    const chain: Record<string, unknown> = {
      update: (next: Row) => { work = "update"; values = next; return chain; },
      delete: () => { work = "delete"; return chain; },
      eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
      insert: async (row: Row) => {
        if (fail[`insert:${table}`]) return { error: fail[`insert:${table}`] };
        calls.push(`insert:${table}:${JSON.stringify(row)}`);
        tables[table] = [...(tables[table] ?? []), row];
        return { error: null };
      },
      single: async () => ({ data: { ...matching()[0] }, error: null }),
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(result()).then(resolve, reject),
    };
    for (const name of ["select", "order", "limit", "range", "in", "or", "is", "neq", "lt", "gt"]) chain[name] = () => chain;
    return chain;
  };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {},
      updateUser: async (next: Row) => { calls.push(`updateUser:${Object.keys(next)}`); return { error: fail.updateUser ?? null }; },
      signOut: async () => { calls.push("signOut"); },
    },
    from,
    rpc: async (name: string, args: Row) => {
      if (fail[`rpc:${name}`]) return { data: null, error: fail[`rpc:${name}`] };
      if (/^save_/.test(name)) calls.push(`rpc:${name}:${JSON.stringify(args)}`);
      return { data: [], error: null };
    },
    storage: { from: (bucket: string) => ({
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://db.test/storage/v1/object/public/${bucket}/${path}` } }),
      upload: async () => { if (fail[`upload:${bucket}`]) return { error: fail[`upload:${bucket}`] }; calls.push(`upload:${bucket}`); return { error: null }; },
      remove: async (paths: string[]) => { calls.push(`remove:${bucket}:${paths[0] === "me/old.pdf" ? "old" : "new"}`); return { error: null }; },
    }) },
    channel: () => { const channel = { on: () => channel, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) }; return channel; },
    removeChannel: async () => {},
  };
  return { client: client as unknown as DashboardClient, calls };
}

const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
async function setup(options: Parameters<typeof fakeClient>[0] = {}) {
  const { client, calls } = fakeClient(options);
  const replaced: string[] = [];
  const env = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {}, clearSkillflexServerSession: async () => { calls.push("clearServer"); },
    SKILLFLEX_SUPABASE_CONFIG: { url: "https://db.test", accountDeletionAvailable: true },
    location: { replace: (to: string) => { replaced.push(to); } }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => "", showError: () => {} },
  } as unknown as ShellWindow;
  render(<Dashboard window={env} sections={{ home: <Discover />, provider: <MyListings />, "profile-settings": <Settings /> }} wrapper={Providers} />);
  await settle();
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const type = (selector: string, value: string) => fireEvent.change($(selector), { target: { value } });
  const submit = async (selector: string) => { fireEvent.submit($(selector)); await settle(); };
  const click = async (selector: string) => { fireEvent.click($(selector)); await settle(); };
  return { $, type, submit, click, calls, replaced };
}
const provider = { provider_id: "p1", full_name: "Kofi Boateng", university: "University of Ghana", service_id: "s1", service_title: "Logo design", category: "Design", price: 50, currency: "GHS" };

test("saves profile details and updates the menu", async () => {
  const page = await setup();
  expect(page.$<HTMLInputElement>("#settings-email").value).toBe("ama@example.test");
  page.type("#settings-full-name", " Ama B. Mensah ");
  await page.submit("#account-profile-form");
  expect(page.calls.find(call => call.startsWith("rpc:save_account_profile"))).toContain('"p_full_name":"Ama B. Mensah"');
  expect(page.$("#account-profile-feedback").textContent).toBe("Your profile has been saved.");
  expect(page.$(".profile-copy strong").textContent).toBe("Ama B. Mensah");
});

test("a failed save removes the new CV, restores the old one and keeps the typed values", async () => {
  const page = await setup({ fail: { "rpc:save_account_profile": { message: "offline" } } });
  page.type("#settings-bio", "New bio");
  fireEvent.change(page.$("#settings-cv-file"), { target: { files: [new File(["x"], "new.pdf", { type: "application/pdf" })] } });
  await page.submit("#account-profile-form");
  const updates = page.calls.filter(call => call.startsWith("update:profiles"));
  expect(updates.at(-1)).toContain('"cv_path":"me/old.pdf"');
  expect(page.calls).toContain("remove:provider-cvs:new");
  expect(page.calls).not.toContain("remove:provider-cvs:old");
  expect(page.$("#account-profile-feedback").textContent).toBe("Could not save your profile.");
  expect(page.$<HTMLTextAreaElement>("#settings-bio").value).toBe("New bio");
});

test("replacing a CV deletes the old file only after the profile is saved", async () => {
  const page = await setup();
  fireEvent.change(page.$("#settings-cv-file"), { target: { files: [new File(["x"], "new.pdf", { type: "application/pdf" })] } });
  await page.submit("#account-profile-form");
  const order = page.calls.map(call => call.split(":").slice(0, 3).join(":"));
  expect(order.indexOf("remove:provider-cvs:old")).toBeGreaterThan(page.calls.findIndex(call => call.startsWith("rpc:save_account_profile")));
  expect(page.$("#settings-cv-current").textContent).toContain("new.pdf");
});

test("checks the new password before changing it", async () => {
  const page = await setup();
  page.type("#settings-new-password", "long-enough");
  page.type("#settings-confirm-password", "different");
  await page.submit("#password-change-form");
  expect(page.$("#password-change-feedback").textContent).toBe("The new passwords do not match.");
  page.type("#settings-confirm-password", "long-enough");
  await page.submit("#password-change-form");
  expect(page.calls).toContain("updateUser:password");
  expect(page.$<HTMLInputElement>("#settings-new-password").value).toBe("");
});

test("saving notifications keeps unsaved profile edits", async () => {
  const page = await setup();
  page.type("#settings-bio", "Unsaved");
  await page.click("#settings-notify-messages");
  await page.click("#settings-notifications-save");
  expect(page.calls).toContain('update:profiles:{"notify_booking_updates":true,"notify_messages":false}');
  expect(page.$<HTMLTextAreaElement>("#settings-bio").value).toBe("Unsaved");
});

test("closing the account needs DELETE and then signs out", async () => {
  const request = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", request);
  const page = await setup();
  await page.click("#delete-account-open");
  page.type("#delete-account-confirmation", "delete");
  await page.submit("#delete-account-modal form");
  expect(request).not.toHaveBeenCalled();
  page.type("#delete-account-confirmation", "DELETE");
  await page.submit("#delete-account-modal form");
  expect(request).toHaveBeenCalledWith("/api/account/delete", expect.objectContaining({ method: "POST" }));
  expect(page.calls).toEqual(expect.arrayContaining(["signOut", "clearServer"]));
  expect(page.replaced).toEqual(["login.html?account=closed"]);
});

test("the reminder opens the profile editor, which saves private details", async () => {
  const page = await setup({ rows: { student_identifiers: [] } });
  expect(page.$(".profile-completeness-value strong").textContent).toBe("67%");
  await page.click(".profile-completeness-action");
  expect(page.$<HTMLInputElement>("#profile-location").value).toBe("Sarbah Hall");
  page.type("#profile-student-id", "10999");
  await page.submit("#profile-modal form");
  expect(page.calls.find(call => call.startsWith("rpc:save_student_profile"))).toContain('"p_location":"Sarbah Hall","p_student_id_number":"10999"');
  expect(page.$(".profile-completeness")).toBeNull();
  expect(page.$<HTMLDialogElement>("#profile-modal").open).toBe(false);
});

test("a campus change cancels the open verification and deletes its photo", async () => {
  const page = await setup({ rows: { verification_requests: [{ student_id: "me", status: "open", id_photo_path: "me/id.jpg" }] } });
  expect(page.$("#verification-cta small").textContent).toBe("Verification is waiting for review");
  await page.click(".provider-profile-panel [data-open='profile-modal']");
  page.type("#profile-university", "KNUST");
  await page.submit("#profile-modal form");
  expect(page.calls).toContain("remove:student-verification-ids:new");
  expect(page.$("#verification-cta small").textContent).toBe("Verify to earn a campus badge");
  expect(page.$(".campus-card").className).toContain("campus-unverified");
});

test("a failed verification request deletes the uploaded ID photo", async () => {
  const page = await setup({ verified: false, fail: { "insert:verification_requests": { message: "offline" } } });
  await page.click("#verification-open");
  fireEvent.change(page.$("#verification-photo"), { target: { files: [new File(["x"], "id.jpg", { type: "image/jpeg" })] } });
  await page.submit("#verification-modal form");
  expect(page.calls).toContain("remove:student-verification-ids:new");
  expect(page.$("#verification-feedback").textContent).toBe("Your ID photo could not be submitted. Check your connection and try again.");
});

test("publishes hours, and refuses a day too short for an appointment", async () => {
  const page = await setup();
  await page.click("#availability-enabled");
  await page.click("[data-hours-day='1'] input[type=checkbox]");
  page.type("#hours-end-1", "09:30");
  await page.submit("#availability-form");
  expect(page.$("#availability-feedback").dataset.state).toBe("error");
  page.type("#hours-end-1", "12:00");
  await page.submit("#availability-form");
  expect(page.calls.find(call => call.startsWith("rpc:save_provider_availability"))).toContain('"p_weekly_hours":[{"day":1,"start":"09:00","end":"12:00"}]');
  expect(page.$("#availability-summary-status").textContent).toBe("Published");
});

test("reports and blocks a student, then unblocks them", async () => {
  const page = await setup({ rows: { provider_directory: [provider] } });
  await page.click("[data-open='safety-modal']");
  await page.click("#safety-modal .safety-action");
  page.type("#report-target", "p1");
  page.type("#report-details", "Asked for payment elsewhere");
  await page.click("#report-block");
  await page.submit("#report-modal form");
  expect(page.calls.find(call => call.startsWith("insert:reports"))).toContain('"reported_user_id":"p1"');
  expect(page.calls).toContain('insert:user_blocks:{"blocker_id":"me","blocked_id":"p1"}');
  expect(document.querySelectorAll("#marketplace-grid article")).toHaveLength(0);
  fireEvent.click(document.querySelectorAll("#safety-modal .safety-action")[1]);
  await settle();
  expect(page.$(".blocked-person span").textContent).toBe("Kofi Boateng");
  await page.click("[data-unblock='p1']");
  expect(page.calls).toContain('delete:user_blocks:{"blocker_id":"me","blocked_id":"p1"}');
  expect(page.$("#blocked-list .empty-card")).not.toBeNull();
});

test("a failed block does not ask for the report again", async () => {
  const page = await setup({ rows: { provider_directory: [provider] }, fail: { "insert:user_blocks": { message: "offline" } } });
  await page.click("[data-open='safety-modal']");
  await page.click("#safety-modal .safety-action");
  page.type("#report-target", "p1");
  await page.click("#report-block");
  await page.submit("#report-modal form");
  expect(page.$<HTMLDialogElement>("#report-modal").open).toBe(false);
  expect(page.$("#toast").textContent).toContain("Your report was submitted, but this student could not be blocked");
});

test("Offer a service opens the editor on My listings", async () => {
  const page = await setup();
  await page.click("#mode-switch");
  expect(window.location.hash).toBe("#provider");
  expect(document.querySelector<HTMLDialogElement>("#service-modal")?.open).toBe(true);
});

test("only an uninstalled iPhone or iPad needs the Home Screen", () => {
  const iphone = { platform: "iPhone", userAgent: "iPhone", maxTouchPoints: 5, standalone: false };
  expect(requiresHomeScreenInstall(iphone)).toBe(true);
  expect(requiresHomeScreenInstall({ ...iphone, standalone: true })).toBe(false);
  expect(requiresHomeScreenInstall({ platform: "MacIntel", userAgent: "Macintosh", maxTouchPoints: 0, standalone: false })).toBe(false);
});

test("an index.html#profile link opens the profile editor", async () => {
  window.history.replaceState(null, "", "/#profile");
  const page = await setup();
  expect(page.$<HTMLDialogElement>("#profile-modal").open).toBe(true);
  expect(page.$<HTMLInputElement>("#profile-name").value).toBe("Ama Mensah");
});
