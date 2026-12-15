import { StrictMode, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

// Pages render into the static <main id="main-content">, so the DOM matches
// the pre-React pages that the CSS and browser tests target.
//
// The build prerenders the same markup into <main> (src/prerender.tsx), so
// content shows before and without JavaScript. createRoot replaces it with an
// identical tree synchronously; hydration is avoided on purpose, because it
// finishes asynchronously and a click could land before handlers attach.
export function mountPage(page: ReactNode): void {
  const container = document.getElementById("main-content");
  if (!container) throw new Error("This page is missing <main id=\"main-content\">.");
  const root = createRoot(container);
  // theme.js wires [data-theme-toggle] and form-validation listeners on
  // DOMContentLoaded, so the first render must commit before that event.
  flushSync(() => root.render(<StrictMode>{page}</StrictMode>));
}
