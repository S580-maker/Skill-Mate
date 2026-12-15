import { StrictMode, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

// Pages render into the static <main id="main-content">, so the DOM matches
// the pre-React pages that the CSS and browser tests target.
export function mountPage(page: ReactNode): void {
  const container = document.getElementById("main-content");
  if (!container) throw new Error("This page is missing <main id=\"main-content\">.");
  const root = createRoot(container);
  // theme.js wires [data-theme-toggle] and form-validation listeners on
  // DOMContentLoaded, so the first render must commit before that event.
  flushSync(() => root.render(<StrictMode>{page}</StrictMode>));
}
