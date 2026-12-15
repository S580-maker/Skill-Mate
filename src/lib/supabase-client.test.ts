import { expect, test, vi } from "vitest";
import { installSupabaseClient, type SkillflexWindow } from "./supabase-client";

function fakeWindow(extra: Partial<SkillflexWindow> = {}): SkillflexWindow {
  return { dispatchEvent: () => true, ...extra };
}

test("missing config leaves Supabase off without an error", () => {
  const window = fakeWindow();
  installSupabaseClient(window);
  expect(window.skillflexSupabase).toBeNull();
  expect(window.skillflexSupabaseError).toBe("");
  expect(window.syncSkillmateServerSession).toBe(window.syncSkillflexServerSession);
});

test("a database pooler URL is rejected before the SDK is used", () => {
  const createClient = vi.fn();
  const window = fakeWindow({
    SKILLFLEX_SUPABASE_CONFIG: { url: "https://aws-0-eu.pooler.supabase.com", anonKey: "public" },
    supabase: { createClient },
  });
  installSupabaseClient(window);
  expect(createClient).not.toHaveBeenCalled();
  expect(window.skillflexSupabaseError).toMatch(/not a database pooler URL/);
});

test("uploads get a longer transport deadline than database writes", async () => {
  let transport: ((input: string, options?: RequestInit) => Promise<Response>) | undefined;
  const request = vi.fn(async () => new Response("{}"));
  const window = fakeWindow({
    SKILLFLEX_SUPABASE_CONFIG: { url: "https://fixture.supabase.co", anonKey: "public" },
    skillflexApi: { request },
    supabase: { createClient: (_url, _key, options) => {
      transport = options.global.fetch;
      return { auth: { onAuthStateChange() {} } } as never;
    } },
  });
  installSupabaseClient(window);
  await transport!("https://fixture.supabase.co/rest/v1/bookings", { method: "POST" });
  await transport!("https://fixture.supabase.co/storage/v1/object/avatars/a.webp", { method: "PUT" });
  expect(request.mock.calls.map(call => (call as unknown[])[2])).toEqual([{ timeout: 15000 }, { timeout: 60000 }]);
});

test("an expired server session keeps its HTTP status", async () => {
  const window = fakeWindow({
    skillflexApi: { request: async () => new Response(JSON.stringify({ error: "Your sign-in session has expired." }), { status: 401 }) },
  });
  installSupabaseClient(window);
  await expect(window.syncSkillflexServerSession!({ access_token: "expired" })).rejects.toMatchObject({ status: 401 });
});
