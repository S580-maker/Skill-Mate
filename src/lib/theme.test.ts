import { expect, test } from "vitest";
import { initializeTheme } from "./theme";

// One test: initializeTheme adds document listeners, and a page runs it once.
test("a saved theme applies, and the toggle switches, saves and labels it", () => {
  localStorage.setItem("skillmate-theme", "dark");
  document.body.innerHTML = '<button data-theme-toggle><span data-theme-icon></span></button>';
  initializeTheme();
  expect(document.documentElement.dataset.theme).toBe("dark");

  document.dispatchEvent(new Event("DOMContentLoaded"));
  const button = document.querySelector<HTMLButtonElement>("[data-theme-toggle]")!;
  expect(button.getAttribute("aria-pressed")).toBe("true");
  button.click();
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(localStorage.getItem("skillflex-theme")).toBe("light");
  expect(button.getAttribute("aria-pressed")).toBe("false");
  expect(button.textContent).toBe("☾");
});
