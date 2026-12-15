// Build-time only (scripts/build-react.cjs): the static markup of a page's <main>.
import { renderToStaticMarkup } from "react-dom/server";
import { pages } from "./pages/registry";

export function render(page: string): string {
  const Page = pages[page];
  if (!Page) throw new Error(`${page} is a React page but is missing from src/pages/registry.ts.`);
  return renderToStaticMarkup(<Page />);
}
