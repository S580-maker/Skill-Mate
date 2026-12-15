import { expect, test } from "vitest";
import { bootDashboard, loadAccountProfile, type DashboardClient, type DashboardEnvironment, type ProfileRow } from "./session";

type Call = { table: string; select?: string; update?: Record<string, unknown> };

function client({ session = true as boolean | "error", profile = { onboarding_completed: true } as ProfileRow, missingColumns = [] as string[] } = {}) {
  const calls: Call[] = [];
  let listener: ((event: string, session: unknown) => void) | undefined;
  const from = (table: string) => {
    const call: Call = { table };
    calls.push(call);
    const chain = {
      select(columns: string) { call.select = columns; return chain; },
      update(values: Record<string, unknown>) { call.update = values; return chain; },
      eq() { return chain; },
      then(resolve: (value: unknown) => void) { resolve({ data: null, error: null }); },
      async single() {
        const missing = missingColumns.find(column => call.select?.includes(column));
        return missing ? { data: null, error: { code: "42703", message: `column profiles.${missing} does not exist` } } : { data: { ...profile }, error: null };
      },
    };
    return chain;
  };
  const fake = {
    auth: {
      getSession: async () => session === "error"
        ? { data: { session: null }, error: { message: "broken" } }
        : { data: { session: session ? { access_token: "a", user: { id: "me", email: "ama@example.test", app_metadata: { provider: "email" } } } : null }, error: null },
      onAuthStateChange: (callback: typeof listener) => { listener = callback; },
    },
    from,
  } as unknown as DashboardClient;
  return { fake, calls, emit: (event: string, value: unknown) => listener?.(event, value) };
}

function env(fake: DashboardClient, overrides: Partial<DashboardEnvironment> = {}) {
  const replaced: string[] = [];
  const environment: DashboardEnvironment = {
    skillflexSupabase: fake,
    syncSkillflexServerSession: async () => {},
    clearSkillflexServerSession: async () => {},
    location: { replace: (url: string) => replaced.push(url) },
    setTimeout: globalThis.setTimeout.bind(globalThis) as unknown as typeof window.setTimeout,
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    ...overrides,
  };
  return { environment, replaced };
}

test("a signed-in student with a finished profile enters, with phases reported in order", async () => {
  const { fake } = client({ profile: { full_name: "Ama Mensah", university: "University of Ghana", role: "admin", onboarding_completed: true, campus_verified: true } });
  const phases: number[] = [];
  const result = await bootDashboard(env(fake).environment, phase => phases.push(phase.progress));
  expect(phases).toEqual([12, 28, 42, 58]);
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") return;
  expect(result.profile).toMatchObject({ name: "Ama Mensah", university: "University of Ghana", verified: true, isAdmin: true, email: "ama@example.test", notifyMessages: true });
});

test("no session goes to sign-in; a session needing OTP goes to verification", async () => {
  expect(await bootDashboard(env(client({ session: false }).fake).environment, () => {})).toEqual({ kind: "redirect", to: "login.html" });
  const otp = Object.assign(new Error("OTP"), { code: "OTP_VERIFICATION_REQUIRED" });
  const { environment } = env(client().fake, { syncSkillflexServerSession: async () => { throw otp; } });
  expect(await bootDashboard(environment, () => {})).toEqual({ kind: "redirect", to: "login.html?verify=required" });
});

test("email sign-ups with a name and campus are marked onboarded; others go to onboarding", async () => {
  const complete = client({ profile: { full_name: "Ama", university: "UG", onboarding_completed: false } });
  expect((await bootDashboard(env(complete.fake).environment, () => {})).kind).toBe("ready");
  expect(complete.calls.at(-1)?.update).toEqual({ onboarding_completed: true });
  const incomplete = client({ profile: { full_name: "A", university: "", onboarding_completed: false } });
  expect(await bootDashboard(env(incomplete.fake).environment, () => {})).toEqual({ kind: "redirect", to: "onboarding.html" });
});

test("session errors and a missing client are thrown for the failure screen", async () => {
  await expect(bootDashboard(env(client({ session: "error" }).fake).environment, () => {})).rejects.toMatchObject({ message: "broken" });
  await expect(bootDashboard(env(client().fake, { skillflexSupabase: null, skillflexSupabaseError: "No config" }).environment, () => {})).rejects.toThrow("No config");
});

test("the profile read drops optional columns an older database lacks", async () => {
  const { fake, calls } = client({ missingColumns: ["phone_number", "cv_path"] });
  const available = { settings: true, showcase: true };
  const { data } = await loadAccountProfile(fake, "me", available);
  expect(available).toEqual({ settings: false, showcase: false });
  expect(calls.at(-1)?.select).not.toMatch(/phone_number|cv_path/);
  expect(data).toMatchObject({ phone_number: "", notify_messages: true, cv_path: null });
});

test("auth events clear the session on sign-out and resync refreshed tokens", async () => {
  const { fake, emit } = client();
  const synced: unknown[] = [];
  let cleared = 0;
  const { environment, replaced } = env(fake, {
    syncSkillflexServerSession: async session => { synced.push(session); },
    clearSkillflexServerSession: async () => { cleared++; },
  });
  await bootDashboard(environment, () => {});
  synced.length = 0;
  emit("TOKEN_REFRESHED", { access_token: "new" });
  emit("SIGNED_OUT", null);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(synced).toEqual([{ access_token: "new" }]);
  expect(cleared).toBe(1);
  expect(replaced).toEqual(["/"]);
});
