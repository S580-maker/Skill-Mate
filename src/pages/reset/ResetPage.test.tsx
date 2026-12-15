import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { SkillflexWindow, SupabaseLike } from "../../lib/supabase-client";
import { ResetPage } from "./ResetPage";

function client(session: { access_token: string } | null, updateError: { message: string } | null = null) {
  return {
    auth: {
      getSession: vi.fn(async () => ({ data: { session }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      updateUser: vi.fn(async () => ({ error: updateError })),
      signOut: vi.fn(), refreshSession: vi.fn(),
    },
  } as unknown as SupabaseLike;
}

function page(supabase: SupabaseLike | null) {
  const assign = vi.fn();
  const env = {
    skillflexSupabase: supabase, skillflexSupabaseError: "", dispatchEvent: () => true,
    syncSkillflexServerSession: vi.fn(async () => {}),
    setTimeout: ((callback: () => void) => { callback(); return 0; }) as unknown as Window["setTimeout"],
    location: { assign } as unknown as Location,
  } satisfies SkillflexWindow & Pick<Window, "setTimeout" | "location">;
  return { env, assign };
}

afterEach(cleanup);

const submit = () => fireEvent.submit(document.querySelector("#reset-form")!);
const message = () => document.querySelector("#reset-message")!;

test("an expired link disables saving", async () => {
  const { env } = page(client(null));
  await act(async () => { render(<ResetPage window={env} />); });
  expect(message().textContent).toMatch(/invalid or expired/);
  expect(screen.getByRole("button", { name: "Save new password" })).toHaveProperty("disabled", true);
});

test("a valid link saves the password, syncs the server session and continues", async () => {
  const supabase = client({ access_token: "fixture" });
  const { env, assign } = page(supabase);
  await act(async () => { render(<ResetPage window={env} />); });
  fireEvent.input(document.querySelector("#new-password")!, { target: { value: "new-password-123" } });
  expect(document.querySelector("#password-hint")!.textContent).toBe("Minimum met.");
  await act(async () => { submit(); });
  expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: "new-password-123" });
  expect(env.syncSkillflexServerSession).toHaveBeenCalledWith({ access_token: "fixture" });
  expect(message().className).toBe("auth-message success");
  expect(assign).toHaveBeenCalledWith("index.html");
});

test("a short password is rejected before Supabase is called", async () => {
  const supabase = client({ access_token: "fixture" });
  const { env } = page(supabase);
  await act(async () => { render(<ResetPage window={env} />); });
  fireEvent.input(document.querySelector("#new-password")!, { target: { value: "short" } });
  await act(async () => { submit(); });
  expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  expect(message().textContent).toMatch(/at least 8 characters/);
});
