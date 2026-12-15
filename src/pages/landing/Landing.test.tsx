import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, expect, test } from "vitest";
import { LandingFooter, LandingHeader, LandingMain } from "./Landing";

beforeAll(() => {
  // jsdom has no matchMedia; report a wide screen without reduced motion.
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
afterEach(cleanup);

test("server markup works without JavaScript: menu button hidden, nav and FAQs native", () => {
  const header = renderToStaticMarkup(<LandingHeader />);
  expect(header).toMatch(/<button class="menu-toggle"[^>]*hidden=""/);
  expect(header).toContain('id="main-nav"');
  const main = renderToStaticMarkup(<LandingMain />);
  expect(main.match(/<details>/g)).toHaveLength(5);
  expect(main).not.toContain("reveal-pending");
  expect(renderToStaticMarkup(<LandingFooter />)).toContain(`<span id="copyright-year">${new Date().getFullYear()}</span>`);
});

test("menu opens, closes on Escape with focus restored, and closes when a link is chosen", () => {
  const { container } = render(<header className="site-header"><LandingHeader /></header>);
  const menu = container.querySelector<HTMLButtonElement>(".menu-toggle")!;
  const nav = container.querySelector("#main-nav")!;
  expect(menu.hidden).toBe(false);
  expect(document.documentElement.classList.contains("has-menu")).toBe(true);
  fireEvent.click(menu);
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  expect(nav.classList.contains("is-open")).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(menu);
  fireEvent.click(menu);
  fireEvent.click(nav.querySelector('a[href="#faqs"]')!);
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(menu);
  fireEvent.click(document.body);
  expect(menu.getAttribute("aria-expanded")).toBe("false");
});

test("opening one FAQ closes the others", () => {
  const { container } = render(<LandingMain />);
  const items = [...container.querySelectorAll<HTMLDetailsElement>(".faq-list details")];
  const open = (index: number) => act(() => { items[index].open = true; items[index].dispatchEvent(new Event("toggle")); });
  open(1);
  open(3);
  expect(items.map(item => item.open)).toEqual([false, false, false, true, false]);
});
