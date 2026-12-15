import { expect, test } from "vitest";
import { getResendRetryDelay, maskEmail, requestAuth } from "./auth-utils";

const headers = (values: Record<string, string>) => ({ headers: { get: (name: string) => values[name] ?? null } });

test("maskEmail keeps the first character and domain, and passes through invalid input", () => {
  expect(maskEmail("ama@school.edu")).toBe("a••••@school.edu");
  expect(maskEmail("abcdefghijk@school.edu")).toBe("a•••••••@school.edu");
  expect(maskEmail("not-an-email")).toBe("not-an-email");
});

test("getResendRetryDelay prefers retry-after, then ratelimit-reset, then the error text", () => {
  expect(getResendRetryDelay(headers({ "retry-after": "12" }), "")).toBe(12);
  expect(getResendRetryDelay(headers({ "ratelimit-reset": "7.2" }), "")).toBe(8);
  expect(getResendRetryDelay(headers({}), "Please wait 45 seconds")).toBe(45);
  expect(getResendRetryDelay(headers({}), "boom")).toBe(30);
});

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
