import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Poster } from "./Poster";

afterEach(cleanup);

test("tearing a tab changes the headline, one at a time, and pressing it again puts it back", () => {
  render(<Poster />);
  const headline = () => screen.getByRole("heading", { level: 1 }).textContent;
  const tab = (name: string) => screen.getByRole("button", { name });
  const start = headline();
  fireEvent.click(tab("Tutoring"));
  expect(headline()).toContain("calculus");
  fireEvent.click(tab("Events"));
  expect(headline()).toContain("DJ");
  expect(tab("Tutoring").getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(tab("Events"));
  expect(headline()).toBe(start);
});
