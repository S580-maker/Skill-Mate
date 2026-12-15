// Build-time only (scripts/build-react.cjs): static markup for each container of a page.
import { renderToStaticMarkup } from "react-dom/server";
import { pages } from "./pages/registry";

export function render(page: string): Record<string, string> {
  const parts = pages[page];
  if (!parts) throw new Error(`${page} is a React page but is missing from src/pages/registry.ts.`);
  return Object.fromEntries(Object.entries(parts).map(([id, Part]) => [id, renderToStaticMarkup(<Part />)]));
}
