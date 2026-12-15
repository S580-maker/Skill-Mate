import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { MarketplaceProvider } from "../marketplace/state";
import type { DashboardClient } from "../session";
import { MyListings } from "./MyListings";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => window.history.replaceState(null, "", "/#provider"));
afterEach(() => { cleanup(); document.body.className = ""; });

const own = (id: string, title: string, active: boolean, created: string) => ({
  id, provider_id: "me", title, category: "Tutoring", description: "Calculus and statistics help", price: 40, currency: "GHS",
  accepts_groups: false, is_active: active, created_at: created, negotiation_mode: "fixed", price_type: "fixed", delivery_method: "online",
});

// Answers each table from fixtures, keeping successful writes so reloads see
// them; records writes and RPC calls.
function fakeClient({ services = [] as Record<string, unknown>[], portfolio = [] as Record<string, unknown>[], failUpdate = false, failRpc = false, failInsert = false } = {}) {
  const calls: string[] = [];
  const rows: Record<string, Record<string, unknown>[]> = {
    provider_directory: [], services, saved_services: [], user_blocks: [], reviews: [], portfolio_items: portfolio,
    provider_availability: [], service_negotiation_settings: [],
  };
  const from = (table: string) => {
    let updating: Record<string, unknown> | null = null;
    let deleting = false;
    const filters: Record<string, unknown> = {};
    const result = () => {
      if (updating) {
        if (failUpdate) return { data: null, error: { message: "offline" } };
        calls.push(`update:${table}:${JSON.stringify(updating)}`);
        rows[table] = (rows[table] ?? []).map(item => item.id === filters.id ? { ...item, ...updating } : item);
        return { data: [{ id: "x" }], error: null };
      }
      if (deleting) {
        calls.push(`delete:${table}:${filters.id}`);
        const before = rows[table] ?? [];
        rows[table] = before.filter(item => item.id !== filters.id);
        return { data: before.filter(item => item.id === filters.id).map(item => ({ id: item.id })), error: null };
      }
      return { data: rows[table] ?? [], error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain, eq: (column: string, value: unknown) => { filters[column] = value; return chain; }, order: () => chain, limit: () => chain, range: () => chain,
      update: (values: Record<string, unknown>) => { updating = values; return chain; },
      delete: () => { deleting = true; return chain; },
      insert: async (values: Record<string, unknown>) => {
        if (failInsert) return { error: { message: "offline" } };
        calls.push(`insert:${table}:${values.title}`);
        rows[table] = [{ ...values, created_at: "2026-12-15T00:00:00Z" }, ...(rows[table] ?? [])];
        return { error: null };
      },
      single: async () => ({ data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true, bio: "Maths tutor" }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(result()).then(resolve, reject),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`rpc:${name}:${args.p_title}:${args.p_mode}:${args.p_minimum_price}`);
      if (failRpc) return { data: null, error: { message: "offline" } };
      const saved = { id: args.p_service_id, provider_id: "me", title: args.p_title, category: args.p_category, description: args.p_description, price: args.p_price,
        currency: "GHS", accepts_groups: args.p_accepts_groups, is_active: true, created_at: "2026-12-15T00:00:00Z", price_type: args.p_price_type, delivery_method: args.p_delivery_method };
      rows.services = [saved, ...rows.services.filter(item => (item as { id: unknown }).id !== saved.id)];
      return { data: [saved], error: null };
    },
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }), upload: async () => ({ error: null }), remove: async (paths: string[]) => { calls.push(`storage-remove:${paths.join(",")}`); return { error: null }; } }) },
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
  render(<Dashboard window={env} sections={{ provider: <MyListings /> }} wrapper={MarketplaceProvider} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const titles = () => [...document.querySelectorAll("#listing-list .listing-title strong")].map(node => node.textContent);
  const type = (selector: string, value: string) => fireEvent.change($(selector), { target: { value } });
  return { $, titles, type, calls };
}
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)); });

test("lists own services newest first with status and active count", async () => {
  const page = setup({ services: [own("a", "Old tutoring", true, "2026-11-01T00:00:00Z"), own("b", "New tutoring", false, "2026-12-01T00:00:00Z")] });
  await settle();
  expect(page.titles()).toEqual(["New tutoring", "Old tutoring"]);
  expect([...document.querySelectorAll(".listing-status")].map(node => node.textContent)).toEqual(["Paused", "Active"]);
  expect(page.$("#active-listings-count").textContent).toBe("1");
  expect(page.$(".provider-profile-panel h2").textContent).toBe("Ama Mensah");
});

test("shows the empty state when there are no listings", async () => {
  const page = setup();
  await settle();
  expect(page.$("#listing-list .empty-card strong").textContent).toBe("Your first service starts here");
});

test("pausing a listing writes is_active and updates the card", async () => {
  const page = setup({ services: [own("a", "Tutoring", true, "2026-11-01T00:00:00Z")] });
  await settle();
  fireEvent.click(page.$("[data-toggle-service='a']"));
  await settle();
  expect(page.calls).toContain('update:services:{"is_active":false}');
  expect(page.$(".listing-status").textContent).toBe("Paused");
  expect(page.$("#active-listings-count").textContent).toBe("0");
});

test("a failed pause rolls the card back", async () => {
  const page = setup({ services: [own("a", "Tutoring", true, "2026-11-01T00:00:00Z")], failUpdate: true });
  await settle();
  fireEvent.click(page.$("[data-toggle-service='a']"));
  await settle();
  expect(page.$(".listing-status").textContent).toBe("Active");
});

test("the editor validates, previews and publishes a new service", async () => {
  const page = setup();
  await settle();
  fireEvent.click(page.$("#listing-list .empty-card button"));
  await settle();
  expect(page.$("#service-modal").hasAttribute("open")).toBe(true);
  fireEvent.submit(page.$("#service-form"));
  await settle();
  expect(page.$("#service-title-error").hidden).toBe(false);

  page.type("#service-title", "Calculus tutoring");
  page.type("#service-description", "Weekly calculus sessions with worked examples");
  page.type("#service-delivery", "online");
  page.type("#service-price", "50");
  fireEvent.click(page.$("#service-negotiation-mode-negotiation"));
  page.type("#service-minimum-price", "35");
  fireEvent.submit(page.$("#service-form"));
  await settle();
  expect(page.$("#service-review").hidden).toBe(false);
  expect(page.$("#service-review-name").textContent).toBe("Calculus tutoring");

  fireEvent.submit(page.$("#service-form"));
  await settle();
  expect(page.calls).toContain("rpc:save_service_listing:Calculus tutoring:negotiation:35");
  expect(page.$("#service-modal").hasAttribute("open")).toBe(false);
  expect(page.titles()).toEqual(["Calculus tutoring"]);
});

test("a failed save keeps the editor open with the details", async () => {
  const page = setup({ services: [own("a", "Tutoring", true, "2026-11-01T00:00:00Z")], failRpc: true });
  await settle();
  fireEvent.click(page.$("[data-edit-service='a']"));
  await settle();
  expect(page.$<HTMLInputElement>("#service-title").value).toBe("Tutoring");
  page.type("#service-title", "Tutoring plus");
  fireEvent.submit(page.$("#service-form"));
  await settle();
  fireEvent.submit(page.$("#service-form"));
  await settle();
  expect(page.$("#service-modal").hasAttribute("open")).toBe(true);
  expect(page.$("#service-form-feedback").textContent).toContain("couldn't save your service");
  expect(page.titles()).toEqual(["Tutoring"]);
});

const work = (id: string, title: string, image_path: string | null = null) => ({ id, provider_id: "me", title, description: "Event poster", image_path, created_at: "2026-12-01T00:00:00Z" });
const workTitles = () => [...document.querySelectorAll("#portfolio-grid .portfolio-item strong")].map(node => node.textContent);

test("adding a portfolio item inserts it and closes the dialog", async () => {
  const page = setup();
  await settle();
  expect(page.$("#portfolio-grid .empty-card strong").textContent).toBe("Your portfolio is ready to grow");
  fireEvent.click(page.$("[data-open='portfolio-modal']"));
  expect(page.$("#portfolio-modal").hasAttribute("open")).toBe(true);
  page.type("#portfolio-title", "Society poster");
  page.type("#portfolio-description", "A3 poster for the debate society");
  fireEvent.submit(page.$("#portfolio-form"));
  await settle();
  expect(page.calls).toContain("insert:portfolio_items:Society poster");
  expect(workTitles()).toEqual(["Society poster"]);
  expect(page.$("#portfolio-modal").hasAttribute("open")).toBe(false);
});

test("a failed portfolio insert removes the pending item and keeps the dialog open", async () => {
  const page = setup({ failInsert: true });
  await settle();
  fireEvent.click(page.$("[data-open='portfolio-modal']"));
  page.type("#portfolio-title", "Society poster");
  page.type("#portfolio-description", "A3 poster");
  fireEvent.submit(page.$("#portfolio-form"));
  await settle();
  expect(workTitles()).toEqual([]);
  expect(page.$("#portfolio-modal").hasAttribute("open")).toBe(true);
  expect(page.$<HTMLInputElement>("#portfolio-title").value).toBe("Society poster");
});

test("an empty portfolio form is not sent", async () => {
  const page = setup();
  await settle();
  fireEvent.click(page.$("[data-open='portfolio-modal']"));
  fireEvent.submit(page.$("#portfolio-form"));
  await settle();
  expect(page.calls.some(call => call.startsWith("insert:"))).toBe(false);
});

test("removing a portfolio item deletes the row and its image", async () => {
  const path = "me/33333333-3333-3333-3333-333333333333.webp";
  const page = setup({ portfolio: [work("w1", "Poster", path), work("w2", "Logo")] });
  await settle();
  expect(workTitles()).toEqual(["Poster", "Logo"]);
  fireEvent.click(page.$("[data-remove-work='w1']"));
  await settle();
  expect(page.calls).toContain("delete:portfolio_items:w1");
  expect(page.calls).toContain(`storage-remove:${path}`);
  expect(workTitles()).toEqual(["Logo"]);
});
