import { StrictMode, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

// A page renders into one or more static containers, by element id (for
// example <main id="main-content">), so the DOM matches the pre-React pages
// that the CSS and browser tests target.
//
// The build prerenders the same markup into each container (src/prerender.tsx),
// so content shows before and without JavaScript. createRoot replaces it with an
// identical tree synchronously; hydration is avoided on purpose, because it
// finishes asynchronously and a click could land before handlers attach.
export function mountPage(parts: Record<string, ReactNode>): void {
  const roots = Object.entries(parts).map(([id, node]) => {
    const container = document.getElementById(id);
    if (!container) throw new Error(`This page is missing the #${id} container.`);
    return { root: createRoot(container), node };
  });
  // theme.js and page scripts wire listeners on DOMContentLoaded, so every
  // part must commit before that event. One flushSync commits them together.
  flushSync(() => roots.forEach(({ root, node }) => root.render(<StrictMode>{node}</StrictMode>)));
}
