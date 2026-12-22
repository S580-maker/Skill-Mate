import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Dashboard, initialsFor, type ShellWindow } from "./Dashboard";
import type { DashboardClient } from "./session";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => window.history.replaceState(null, "", "/#home"));
afterEach(() => { cleanup(); document.body.className = ""; });

function setup({ profile = {}, signedIn = true } = {}) {
  const replaced: string[] = [];
  let signOuts = 0;
  const row = { full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true, ...profile };
  const chain: Record<string, unknown> = {};
  Object.assign(chain, { select: () => chain, eq: () => chain, update: () => chain, single: async () => ({ data: row, error: null }) });
  const env: ShellWindow = {
    skillflexSupabase: {
      auth: {
        getSession: async () => ({ data: { session: signedIn ? { user: { id: "me", email: "ama@example.test" } } : null }, error: null }),
        onAuthStateChange: () => {},
      },
      from: () => chain,
    } as unknown as DashboardClient,
    syncSkillflexServerSession: async () => {},
    skillflexSignOut: async () => { signOuts++; },
    location: { replace: (url: string) => replaced.push(url) },
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: route => `<div data-route="${route}"></div>`, showError: () => {} },
  };
  const view = render(<Dashboard window={env} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => view.container.ownerDocument.querySelector<T>(selector)!;
  return { view, $, replaced, signOuts: () => signOuts };
}
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });

test("initials use the first two names", () => {
  expect(initialsFor("ama kofi mensah")).toBe("AK");
  expect(initialsFor()).toBe("S");
});

test("startup shows the skeleton for the route, then the shell with the student's details", async () => {
  window.history.replaceState(null, "", "/#bookings");
  const page = setup({ profile: { role: "admin", campus_verified: false } });
  expect(document.body.classList.contains("app-auth-pending")).toBe(true);
  expect(page.$("#dashboard-loading-skeleton").innerHTML).toContain('data-route="bookings"');
  await settle();
  expect(document.body.classList.contains("app-auth-pending")).toBe(false);
  expect(page.$("#app-auth-status")).toBeNull();
  expect(page.$(".profile-copy strong").textContent).toBe("Ama Mensah");
  expect(page.$(".profile-avatar").textContent).toBe("AM");
  expect(page.$(".campus-card strong").textContent).toBe("University of Ghana");
  expect(page.$<HTMLAnchorElement>("#admin-link").hidden).toBe(false);
  expect(page.$<HTMLButtonElement>("#verification-cta").hidden).toBe(false);
  expect(page.$(".verified-mark").textContent).toBe("!");
  expect(page.$(".view.active-view").dataset.view).toBe("bookings");
  expect(document.title).toBe("My bookings | Skill Flex");
});

test("without a session the dashboard sends the student to sign in", async () => {
  const page = setup({ signedIn: false });
  await settle();
  expect(page.replaced).toEqual(["login.html"]);
  expect(page.$("#app-shell")).toBeNull();
});

test("navigation switches sections, updates history and marks links, including the mobile tab", async () => {
  const page = setup();
  await settle();
  fireEvent.click(page.$('.side-nav a[data-page="saved"]'));
  expect(window.location.hash).toBe("#saved");
  expect(page.$(".view.active-view").dataset.view).toBe("saved");
  expect(page.$('.side-nav a[data-page="saved"]').getAttribute("aria-current")).toBe("page");
  expect(page.$('.mobile-nav [aria-current="page"]').dataset.pageLink).toBe("profile-settings");
  // jsdom has no layout, so focus takes the fallback: the section, labelled with its title.
  expect(document.activeElement).toBe(page.$("#view-saved"));
  expect(page.$("#view-saved").getAttribute("aria-label")).toBe("Saved providers");
  expect(document.title).toBe("Saved providers | Skill Flex");
  fireEvent.click(page.$('.account-menu a[data-page="requests"]'));
  expect(page.$('.mobile-nav [aria-current="page"]').dataset.pageLink).toBe("home");
  // Back restores the previous section.
  window.history.replaceState({ skillflexScrollY: 0 }, "", "/#saved");
  act(() => { window.dispatchEvent(new PopStateEvent("popstate", { state: { skillflexScrollY: 0 } })); });
  expect(page.$(".view.active-view").dataset.view).toBe("saved");
  // The old #profile alias opens the profile page; unknown hashes are ignored.
  act(() => { window.history.replaceState(null, "", "/#profile"); window.dispatchEvent(new HashChangeEvent("hashchange")); });
  expect(page.$(".view.active-view").dataset.view).toBe("profile-settings");
  act(() => { window.history.replaceState(null, "", "/#nowhere"); window.dispatchEvent(new HashChangeEvent("hashchange")); });
  expect(page.$(".view.active-view").dataset.view).toBe("profile-settings");
});

test("the mobile sidebar opens, focuses the first link, and closes on Escape, backdrop or navigation", async () => {
  const page = setup();
  await settle();
  const toggle = page.$<HTMLButtonElement>("#menu-toggle");
  fireEvent.click(toggle);
  expect(page.$("#sidebar").classList.contains("open")).toBe(true);
  expect(document.body.classList.contains("sidebar-open")).toBe(true);
  expect(toggle.getAttribute("aria-label")).toBe("Close navigation");
  expect(page.$<HTMLButtonElement>("#sidebar-backdrop").hidden).toBe(false);
  expect(document.activeElement).toBe(page.$(".side-nav .nav-link"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(page.$("#sidebar").classList.contains("open")).toBe(false);
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  fireEvent.click(page.$("#sidebar-backdrop"));
  expect(page.$("#sidebar").classList.contains("open")).toBe(false);
  fireEvent.click(toggle);
  fireEvent.click(page.$('.side-nav a[data-page="messages"]'));
  expect(page.$("#sidebar").classList.contains("open")).toBe(false);
  expect(document.body.classList.contains("sidebar-open")).toBe(false);
});

test("the account menu closes on outside clicks and Escape; sign out calls the session helper", async () => {
  const page = setup();
  await settle();
  const menu = page.$<HTMLDetailsElement>(".account-menu");
  act(() => { menu.open = true; menu.dispatchEvent(new Event("toggle")); });
  fireEvent.click(document.body);
  expect(menu.open).toBe(false);
  act(() => { menu.open = true; menu.dispatchEvent(new Event("toggle")); });
  fireEvent.keyDown(document, { key: "Escape" });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(menu.querySelector("summary"));
  await act(async () => { fireEvent.click(page.$("#signout-button")); });
  expect(page.signOuts()).toBe(1);
});

test("an open phone keyboard shortens the page, and closing it restores it", async () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
  const original = { innerWidth: window.innerWidth, innerHeight: window.innerHeight };
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  Object.assign(window, { innerWidth: 390, innerHeight: 800 });
  const field = document.body.appendChild(document.createElement("textarea"));
  try {
    setup();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const value = (name: string) => document.documentElement.style.getPropertyValue(name);
    expect(value("--mobile-nav-viewport-bottom")).toBe("0px");
    field.focus();
    viewport.height = 460;
    viewport.dispatchEvent(new Event("resize"));
    expect([value("--chat-visual-height"), value("--mobile-nav-viewport-bottom")]).toEqual(["460px", "340px"]);
    expect(document.body.classList.contains("mobile-keyboard-open")).toBe(true);
    viewport.height = 800;
    viewport.dispatchEvent(new Event("resize"));
    expect(document.body.classList.contains("mobile-keyboard-open")).toBe(false);
    cleanup();
    expect(value("--chat-visual-height")).toBe("");
  } finally {
    field.remove();
    Object.assign(window, original);
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
  }
});
