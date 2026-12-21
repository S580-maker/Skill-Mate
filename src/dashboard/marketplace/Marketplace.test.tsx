import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import type { DashboardClient } from "../session";
import { Discover } from "./Discover";
import { Saved } from "./Saved";
import { Providers } from "../providers";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => window.history.replaceState(null, "", "/#home"));
afterEach(() => { sessionStorage.clear(); cleanup(); document.body.className = ""; });

// provider_directory: one row per published service, with its provider.
const row = (provider: string, name: string, university: string, verified: boolean, service: string, title: string, category: string, description: string, price: number, created: string) => ({
  provider_id: provider, full_name: name, university, campus_verified: verified, avatar_url: null, course: "", bio: "", skills: [],
  service_id: service, service_title: title, category, service_description: description, price, currency: "GHS",
  accepts_groups: false, service_created_at: created, completed_bookings: 0,
});
const directory = [
  row("p1", "Kofi Boateng", "University of Ghana", true, "s1", "Laptop repair", "Tech Support", "Fix slow laptops", 80, "2026-12-01T00:00:00Z"),
  row("p2", "Esi Owusu", "University of Ghana", false, "s2", "Maths tutoring", "Tutoring", "Calculus help", 40, "2026-12-10T00:00:00Z"),
  row("p3", "Far Away", "Another University", false, "s3", "Poster design", "Design", "Event posters", 60, "2026-12-12T00:00:00Z"),
];

// Answers each table with its fixture rows; records saved_services writes.
function fakeClient({ saved = [] as string[], failSave = false, extra = [] as Record<string, unknown>[], reviews = [] as unknown[], portfolio = [] as unknown[], cvFails = 0 } = {}) {
  let cvCalls = 0;
  const writes: string[] = [];
  const rows: Record<string, unknown[]> = {
    provider_directory: [...directory, ...extra], services: [], saved_services: saved.map(service_id => ({ service_id })), user_blocks: [],
    reviews, portfolio_items: portfolio, provider_availability: [], bookings: [],
  };
  const from = (table: string) => {
    let write = "";
    const result = () => failSave && write ? { data: null, error: { message: "offline" } } : { data: table === "profiles" ? null : rows[table] ?? [], error: null };
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain, neq: () => chain, in: () => chain, order: () => chain, limit: () => chain,
      range: () => chain, gte: () => chain, is: () => chain, or: () => chain,
      upsert: () => { write = "upsert"; writes.push(`save:${table}`); return chain; },
      delete: () => { write = "delete"; writes.push(`remove:${table}`); return chain; },
      single: async () => ({ data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(result()).then(resolve, reject),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    storage: { from: () => ({
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.example.test/${path}` } }),
      createSignedUrl: async (path: string) => ++cvCalls <= cvFails ? { data: null, error: { message: "offline" } } : { data: { signedUrl: `https://cdn.example.test/signed/${path}` }, error: null },
    }) },
  };
  return { client: client as unknown as DashboardClient, writes };
}

function setup(options: Parameters<typeof fakeClient>[0] = {}) {
  const { client, writes } = fakeClient(options);
  const env: ShellWindow = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {},
    location: { replace: () => {} }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => '<div class="sk-stack"></div>', showError: target => { target.textContent = "Load failed"; } },
  };
  const view = render(<Dashboard window={env} sections={{ home: <Discover />, saved: <Saved /> }} wrapper={Providers} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const titles = (grid = "#marketplace-grid") => [...document.querySelectorAll(`${grid} .provider-card h3`)].map(node => node.textContent);
  return { view, $, titles, writes };
}
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)); });

test("Discover lists same-campus services only, with counts and recent listings", async () => {
  const page = setup();
  await settle();
  expect(page.titles().sort()).toEqual(["Laptop repair", "Maths tutoring"]);
  expect(page.$("#marketplace-result-count").textContent).toBe("2 services");
  expect(page.$("#marketplace-heading").textContent).toBe("Featured Services");
  expect(page.titles("#recent-grid")).toEqual(["Maths tutoring", "Laptop repair"]);
  expect(page.$("[data-student-name]").textContent).toBe("Ama");
  expect(page.$('.provider-card .verified-dot')).not.toBeNull();
});

test("search tolerates typos, reports results, and clears", async () => {
  const page = setup();
  await settle();
  const input = page.$<HTMLInputElement>("#global-search");
  fireEvent.change(input, { target: { value: "laptp" } });
  expect(page.titles()).toEqual(["Laptop repair"]);
  expect(page.$("#marketplace-heading").textContent).toBe("Search results");
  expect(page.$("#search-status").textContent).toContain("1 service found for “laptp”");
  expect(page.$("#search-suggestions").textContent).toContain("Laptop repair");
  fireEvent.click(page.$("#search-clear"));
  expect(input.value).toBe("");
  expect(page.titles()).toHaveLength(2);
});

test("categories filter the grid, including from the All categories dialog", async () => {
  const page = setup();
  await settle();
  fireEvent.click(page.$('#category-strip [data-category="Tutoring"]'));
  expect(page.titles()).toEqual(["Maths tutoring"]);
  expect(page.$('#category-strip [data-category="Tutoring"]').getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(page.$(".more-categories"));
  expect(page.$<HTMLDialogElement>("#category-modal").open).toBe(true);
  fireEvent.click(page.$('#all-categories [data-category="All"]'));
  expect(page.$<HTMLDialogElement>("#category-modal").open).toBe(false);
  expect(page.titles()).toHaveLength(2);
});

test("filters show on demand and narrow by price; View all sorts newest first", async () => {
  const page = setup();
  await settle();
  const trigger = page.$("#marketplace-filter-trigger");
  expect(page.$<HTMLFormElement>("#marketplace-filters").hidden).toBe(true);
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const max = page.$<HTMLInputElement>('#marketplace-filters [name="max"]');
  fireEvent.input(max, { target: { value: "50" } });
  expect(page.titles()).toEqual(["Maths tutoring"]);
  fireEvent.input(max, { target: { value: "" } });
  fireEvent.click(page.$("#recent-view-all"));
  expect(page.$("#marketplace-heading").textContent).toBe("Recently Added");
  expect(page.titles()).toEqual(["Maths tutoring", "Laptop repair"]);
});

test("a reload restores the search, category and filters for this tab", async () => {
  const first = setup();
  await settle();
  expect(first.$("#discovery-resume").hidden).toBe(true);
  fireEvent.change(first.$("#global-search"), { target: { value: "repair" } });
  fireEvent.click(first.$("#marketplace-filter-trigger"));
  fireEvent.change(first.$('[name="max"]'), { target: { value: "500" } });
  fireEvent.change(first.$('[name="sort"]'), { target: { value: "newest" } });
  await settle();
  const titles = first.titles();
  first.view.unmount();

  const second = setup();
  await settle();
  expect(second.$<HTMLInputElement>("#global-search").value).toBe("repair");
  expect(second.$<HTMLInputElement>('[name="max"]').value).toBe("500");
  expect(second.$<HTMLSelectElement>('[name="sort"]').value).toBe("newest");
  expect(second.$("#marketplace-filters").hidden).toBe(false);
  expect(second.titles()).toEqual(titles);
  expect(second.$("#discovery-resume").textContent).toBe("Your search and filters were restored for this tab.");
  fireEvent.click(second.$("[data-clear-filters]"));
  expect(second.$<HTMLInputElement>('[name="max"]').value).toBe("");
});

test("damaged saved filters are ignored", async () => {
  sessionStorage.setItem("skillflex-journey-v1:me:discovery", JSON.stringify({ savedAt: Date.now(), value: { query: "", category: "Nope", filters: { sort: "x", min: "abc", verified: "yes" } } }));
  const page = setup();
  await settle();
  expect(page.$("#discovery-resume").hidden).toBe(true);
  expect(page.titles()).toHaveLength(2);
});

test("saving a provider writes once, updates the heart and the Saved page", async () => {
  const page = setup();
  await settle();
  const heart = () => page.$<HTMLButtonElement>('#marketplace-grid .save-button');
  const name = heart().closest(".provider-card")!.querySelector("h3")!.textContent;
  await act(async () => { fireEvent.click(heart()); });
  await settle();
  expect(page.writes).toEqual(["save:saved_services"]);
  expect(heart().getAttribute("aria-pressed")).toBe("true");
  expect(page.$('[data-activity-count="saved"]').textContent).toBe("1");
  expect(page.titles("#saved-grid")).toEqual([name]);
});

test("a failed save restores the heart and reports the error", async () => {
  const page = setup({ failSave: true });
  await settle();
  const heart = () => page.$<HTMLButtonElement>('#marketplace-grid .save-button');
  await act(async () => { fireEvent.click(heart()); });
  await settle();
  expect(heart().getAttribute("aria-pressed")).toBe("false");
  expect(page.$("#toast").textContent).toBe("Could not update your saved providers.");
});

test("Saved shows an empty shortlist that leads back to Discover", async () => {
  window.history.replaceState(null, "", "/#saved");
  const page = setup();
  await settle();
  expect(page.$("#saved-grid .empty-card strong").textContent).toBe("Your shortlist starts here");
  fireEvent.click(page.$("#saved-grid .empty-card button"));
  expect(window.location.hash).toBe("#home");
});

const CV_PROVIDER = "11111111-1111-1111-1111-111111111111";
const cvRow = { ...row(CV_PROVIDER, "Yaw Darko", "University of Ghana", true, "s9", "Essay coaching", "Writing", "Essay structure help", 50, "2026-12-14T00:00:00Z"),
  course: "BA English", bio: "Writing tutor", skills: ["Editing", "APA"], cv_path: `${CV_PROVIDER}/22222222-2222-2222-2222-222222222222.pdf`, cv_name: "Yaw CV.pdf" };

test("the provider profile shows services, skills, work, reviews and a CV link", async () => {
  const page = setup({ extra: [cvRow],
    reviews: [{ booking_id: "b1", provider_id: CV_PROVIDER, rating: 4, body: "Clear feedback", created_at: "2026-12-01T00:00:00Z" }],
    portfolio: [{ provider_id: CV_PROVIDER, title: "Thesis edit", description: "40 pages", image_path: null }] });
  await settle();
  const trigger = page.$('[aria-label="View Yaw Darko’s provider profile"]');
  trigger.focus();
  fireEvent.click(trigger);
  await settle();
  const modal = page.$("#provider-detail-modal");
  expect(modal.hasAttribute("open")).toBe(true);
  expect(page.$("#provider-detail-title").textContent).toBe("Essay coaching");
  expect(modal.querySelector(".showcase-identity h2")!.textContent).toBe("Yaw Darko");
  expect(modal.querySelector(".showcase-bio")!.textContent).toBe("Writing tutor");
  expect([...modal.querySelectorAll(".showcase-skills span")].map(node => node.textContent)).toEqual(["Editing", "APA"]);
  expect(modal.querySelector(".showcase-work-card strong")!.textContent).toBe("Thesis edit");
  expect(modal.querySelector(".showcase-review-card p")!.textContent).toBe("Clear feedback");
  expect(modal.querySelector(".showcase-review-score")!.textContent).toBe("★ 4.0");
  const link = modal.querySelector<HTMLAnchorElement>(".showcase-cv-link")!;
  expect(link.href).toBe(`https://cdn.example.test/signed/${cvRow.cv_path}`);
  expect(link.rel).toBe("noopener noreferrer");
  fireEvent.click(modal.querySelector(".modal-close")!);
  expect(modal.hasAttribute("open")).toBe(false);
  expect(document.activeElement).toBe(trigger);
});

test("a failed CV link can be retried", async () => {
  const page = setup({ extra: [cvRow], cvFails: 1 });
  await settle();
  fireEvent.click(page.$('[aria-label="View Yaw Darko’s provider profile"]'));
  await settle();
  const region = page.$("[data-provider-cv]");
  expect(region.getAttribute("role")).toBe("alert");
  expect(region.textContent).toContain("The CV is unavailable.");
  fireEvent.click(region.querySelector("button")!);
  await settle();
  expect(page.$(".showcase-cv-link")).not.toBeNull();
});

test("a provider without a valid CV path shows no CV and an empty work note", async () => {
  const page = setup();
  await settle();
  fireEvent.click(page.$('[aria-label="View Kofi Boateng’s provider profile"]'));
  await settle();
  expect(page.$("[data-provider-cv]")).toBeNull();
  expect(page.$("#provider-detail-content").textContent).toContain("No work samples added yet.");
});
