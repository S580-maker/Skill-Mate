// The legacy copies are covered by tests/*.test.js. This covers the ES module
// path React pages use, where auth-utils imports api-client directly.
import { expect, test } from "vitest";
import { maskEmail, requestAuth } from "./auth-utils";

test("requestAuth sends through the api-client module", async () => {
  const response = new Response(null, { status: 204 });
  const seen: RequestInit[] = [];
  const result = await requestAuth("/api/auth/resend", { method: "POST" }, {
    fetch: async (_url, options) => { seen.push(options ?? {}); return response; },
  });
  expect(result).toBe(response);
  expect(seen[0].method).toBe("POST");
  expect(seen[0].signal).toBeInstanceOf(AbortSignal);
});

test("requestAuth turns a timeout into a readable message", async () => {
  const timeout = new DOMException("timed out", "TimeoutError");
  await expect(requestAuth("/api/auth/resend", {}, { fetch: async () => { throw timeout; } }))
    .rejects.toThrow("That request took too long. Check your connection, then try again.");
});

test("maskEmail keeps the domain", () => {
  expect(maskEmail("ama@ug.edu.gh")).toBe("a••••@ug.edu.gh");
});
