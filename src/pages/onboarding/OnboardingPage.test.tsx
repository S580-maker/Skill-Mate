import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { getOAuthFullName, OnboardingPage, type OnboardingClient, type OnboardingEnvironment } from "./OnboardingPage";

afterEach(cleanup);

type Profile = { full_name?: string; university?: string; skills?: string[]; avatar_url?: string; onboarding_completed?: boolean };

// A fake Supabase client: one profile row, updates recorded.
function setup({ profile = {} as Profile, session = true, updateRows = [{ id: "me" }] } = {}) {
  const updates: Record<string, unknown>[] = [];
  const navigations: string[] = [];
  let synced = 0;
  const query = (result: () => unknown) => {
    const chain = {
      select: () => chain, eq: () => chain,
      update: (values: Record<string, unknown>) => { updates.push(values); return chain; },
      single: async () => ({ data: profile, error: null }),
      then: (resolve: (value: unknown) => void) => resolve(result()),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: session ? { user: { id: "me", email: "ama@example.test", user_metadata: { given_name: "Ama", family_name: "Mensah" } } } : null }, error: null }) },
    from: () => query(() => ({ data: updateRows, error: null })),
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  } as unknown as OnboardingClient;
  const environment: OnboardingEnvironment = {
    location: { replace: (url: string) => navigations.push(url) } as unknown as Location,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    skillflexSupabase: client,
    syncSkillflexServerSession: async () => { synced++; },
  };
  const view = render(<OnboardingPage window={environment} />);
  const $ = <T extends Element = HTMLInputElement>(selector: string) => view.container.querySelector<T>(selector)!;
  return { $, view, updates, navigations, synced: () => synced };
}
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });

test("OAuth names come from full, plain or structured metadata", () => {
  expect(getOAuthFullName({ full_name: " Ama Mensah " })).toBe("Ama Mensah");
  expect(getOAuthFullName({ name: "Kofi" })).toBe("Kofi");
  expect(getOAuthFullName({ name: { firstName: "Esi", last_name: "Owusu" } })).toBe("Esi Owusu");
  expect(getOAuthFullName({ given_name: "Yaw", family_name: "Boateng" })).toBe("Yaw Boateng");
  expect(getOAuthFullName({})).toBe("");
});

test("a profile without a campus fills the name, requires the campus and hides Skip", async () => {
  const page = setup({ profile: { full_name: "", university: "", skills: ["Tutoring"] } });
  await settle();
  expect(page.$("#onboarding-name").value).toBe("Ama Mensah");
  expect(page.$("#onboarding-skip").hidden).toBe(true);
  expect(page.$("#onboarding-skip-mobile").hidden).toBe(true);
  expect(page.$(".onboarding-card > .auth-intro").textContent).toContain("Your name is filled in");
  expect([...page.view.container.querySelectorAll(".skill-chip span")].map(chip => chip.textContent)).toEqual(["Tutoring"]);
});

test("skills are added once, case-insensitively, up to ten, and can be removed", async () => {
  const page = setup({ profile: { full_name: "Ama", university: "University of Ghana" } });
  await settle();
  const chips = () => [...page.view.container.querySelectorAll(".skill-chip span")].map(chip => chip.textContent);
  fireEvent.click(page.$('[data-skill-suggestion="Tutoring"]'));
  page.$("#custom-skill").value = "  tutoring ";
  fireEvent.keyDown(page.$("#custom-skill"), { key: "Enter" });
  expect(chips()).toEqual(["Tutoring"]);
  expect(page.$("#custom-skill").value).toBe("");
  for (let i = 1; i <= 10; i++) {
    page.$("#custom-skill").value = `Skill   ${i}`;
    fireEvent.click(page.$("#add-skill"));
  }
  expect(chips()).toHaveLength(10);
  expect(chips()).toContain("Skill 9");
  expect(page.$("#onboarding-message").textContent).toBe("You can add up to 10 skills.");
  fireEvent.click(page.$('[aria-label="Remove Tutoring"]'));
  expect(chips()).not.toContain("Tutoring");
});

test("saving writes the profile, syncs the server session and opens the app", async () => {
  const page = setup({ profile: { full_name: "Ama", university: "" } });
  await settle();
  page.$("#onboarding-campus").value = "University of Ghana";
  fireEvent.click(page.$('[data-skill-suggestion="Photography"]'));
  await act(async () => { fireEvent.submit(page.$<HTMLFormElement>("#onboarding-form")); });
  await settle();
  expect(page.updates).toEqual([{ full_name: "Ama", university: "University of Ghana", skills: ["Photography"], avatar_url: null, onboarding_completed: true }]);
  expect(page.synced()).toBe(1);
  expect(page.navigations).toEqual(["index.html"]);
});

test("a save that changes no row keeps the user on the page with an error", async () => {
  const page = setup({ profile: { full_name: "Ama", university: "University of Ghana" }, updateRows: [] });
  await settle();
  await act(async () => { fireEvent.submit(page.$<HTMLFormElement>("#onboarding-form")); });
  await settle();
  expect(page.navigations).toEqual([]);
  expect(page.$("#onboarding-message").textContent).toBe("We couldn’t save your details right now. Please check your connection and try again.");
  expect(page.$<HTMLButtonElement>("#onboarding-submit").disabled).toBe(false);
});

test("without a session the page returns to sign-in; a finished profile goes to the app", async () => {
  const signedOut = setup({ session: false });
  await settle();
  expect(signedOut.navigations).toEqual(["login.html"]);
  cleanup();
  const finished = setup({ profile: { onboarding_completed: true } });
  await settle();
  expect(finished.navigations).toEqual(["index.html"]);
});
