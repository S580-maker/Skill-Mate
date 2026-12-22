import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Poster } from "./Poster";

afterEach(cleanup);

test("choosing a note changes the headline, one at a time, and choosing it again resets it", () => {
  render(<Poster />);
  const headline = () => screen.getByRole("heading", { level: 1 }).textContent;
  const note = (name: string) => screen.getByRole("button", { name });
  const start = headline();
  fireEvent.click(note("Tutoring"));
  expect(headline()).toContain("calculus");
  fireEvent.click(note("Events"));
  expect(headline()).toContain("DJ");
  expect(note("Tutoring").getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(note("Events"));
  expect(headline()).toBe(start);
});
