import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { fallback as universities } from "../../lib/ghana-universities";
import { LoginPage, type AuthClient, type AuthMode, type AuthSession, type LoginEnvironment } from "./LoginPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
const reply = ({ status = 200, body = {}, headers = {} }: Reply) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// A fake browser for the page: navigation is recorded and timers run at once.
type Options = {
  mode?: AuthMode;
  fetch?: () => Promise<Response>;
  restore?: () => Promise<AuthSession | null>;
  sync?: (session: AuthSession | null) => Promise<void>;
  client?: Partial<AuthClient["auth"]>;
};

function setup({ mode = "signin", fetch = async () => reply({}), restore = async () => null, sync = async () => {}, client = {} }: Options = {}) {
  const requests: { url: string; options: RequestInit; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit = {}) => {
    requests.push({ url, options, body: options.body ? JSON.parse(String(options.body)) : undefined });
    return fetch();
  }));
  const navigations: string[] = [];
  const auth: AuthClient["auth"] = {
    getSession: async () => ({ data: { session: null }, error: null }),
    setSession: async tokens => ({ data: { session: tokens }, error: null }),
    signOut: async () => ({}),
    signInWithOAuth: async () => ({ error: null }),
    updateUser: async () => ({ error: null }),
    onAuthStateChange: () => undefined,
    ...client,
  };
  const environment: LoginEnvironment = {
    location: { search: "", href: "https://skillflex.test/login.html", pathname: "/login.html", assign: (url: string) => navigations.push(url), replace: (url: string) => navigations.push(url) } as unknown as Location,
    history: { state: null, replaceState() {} } as unknown as History,
    sessionStorage,
    setTimeout: ((callback: () => void) => { callback(); return 0; }) as unknown as Window["setTimeout"],
    skillflexSupabase: { auth },
    skillflexRestoreSession: restore,
    syncSkillflexServerSession: sync,
    clearExpiredSkillflexSession: async () => {},
  };
  const view = render(<LoginPage initialMode={mode} window={environment} />);
  const $ = <T extends Element = HTMLInputElement>(selector: string) => view.container.querySelector<T>(selector)!;
  const digits = () => [...view.container.querySelectorAll<HTMLInputElement>(".auth-otp-inputs input")];
  return { $, digits, requests, navigations, environment };
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const typeDigit = (input: HTMLInputElement, value: string) => { input.value = value; fireEvent.input(input); };
const submit = (form: HTMLFormElement) => act(async () => { fireEvent.submit(form); await new Promise(resolve => setTimeout(resolve, 0)); });

async function openOtp(page: ReturnType<typeof setup>) {
  page.$("#auth-email").value = "student@example.test";
  page.$("#auth-password").value = "valid-password";
  await submit(page.$<HTMLFormElement>("#auth-form"));
  expect(page.$("#auth-otp").hidden).toBe(false);
}

test("OTP screen has exactly six one-digit inputs", () => {
  const { digits, $ } = setup();
  expect(digits()).toHaveLength(6);
  expect(digits().every(input => input.maxLength === 1 && input.getAttribute("pattern") === "[0-9]")).toBe(true);
  expect($("#auth-otp").textContent).toContain("6-digit code");
});

test("OTP input filters digits, handles navigation and paste, gates and auto-submits verification", async () => {
  let signedIn = false;
  const page = setup({ fetch: async () => {
    if (!signedIn) { signedIn = true; return reply({ body: { message: "Code sent" } }); }
    return reply({ status: 400, body: { error: "That code doesn’t match." } });
  } });
  await openOtp(page);
  const inputs = page.digits();
  expect(page.$<HTMLButtonElement>("#otp-submit").disabled).toBe(true);
  typeDigit(inputs[0], "x1");
  expect(inputs[0].value).toBe("1");
  expect(document.activeElement).toBe(inputs[1]);
  fireEvent.keyDown(inputs[2], { key: "Backspace" });
  expect(document.activeElement).toBe(inputs[1]);
  page.requests.length = 0;
  await act(async () => {
    fireEvent.paste(inputs[3], { clipboardData: { getData: () => "12a3456" } });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(page.requests.map(request => request.url)).toEqual(["/api/auth/verify"]);
  expect(page.requests[0].body).toEqual({ code: "123456" });
});

test("OTP verification rejects incorrect codes with retry feedback and accepts six digits", async () => {
  let attempts = 0;
  const page = setup({ fetch: async () => {
    attempts++;
    if (attempts === 1) return reply({ body: { message: "Code sent" } });
    return attempts === 2
      ? reply({ status: 400, body: { error: "That code doesn’t match." } })
      : reply({ body: { session: { access_token: "access", refresh_token: "refresh" } } });
  } });
  await openOtp(page);
  page.digits().forEach((input, index) => { input.value = String(index); });
  await submit(page.$<HTMLFormElement>("#otp-form"));
  expect(page.requests[1].body).toEqual({ code: "012345" });
  expect(page.$("#auth-otp").classList.contains("is-error")).toBe(true);
  expect(page.$("#otp-message").textContent).toBe("That code doesn’t match.");
  expect(page.$<HTMLButtonElement>("#otp-submit").disabled).toBe(true);
  expect(page.digits().every(input => !input.disabled && input.value === "")).toBe(true);
  expect(document.activeElement).toBe(page.digits()[0]);

  page.digits().forEach((input, index) => { input.value = String(index); });
  await submit(page.$<HTMLFormElement>("#otp-form"));
  expect(page.requests[2].body).toEqual({ code: "012345" });
  expect(page.$("#auth-otp").classList.contains("is-success")).toBe(true);
  expect(page.$("#otp-submit-label").textContent).toBe("Verified");
  expect(page.$<HTMLButtonElement>("#otp-submit").disabled).toBe(true);
  expect(page.navigations).toEqual(["index.html"]);
});

test("a verification request that hangs times out and can be tried again", async () => {
  let attempts = 0;
  const page = setup({ fetch: async () => {
    if (++attempts === 2) throw new DOMException("The operation timed out.", "TimeoutError");
    return reply({ body: { message: "Code sent" } });
  } });
  await openOtp(page);
  page.digits().forEach((input, index) => { input.value = String(index); });
  await submit(page.$<HTMLFormElement>("#otp-form"));
  expect(page.requests[1].options.signal).toBeInstanceOf(AbortSignal);
  expect(page.$("#otp-message").textContent).toBe("That request took too long. Check your connection, then try again.");
  expect(page.digits().every(input => !input.disabled)).toBe(true);
});

test("accepted OTP retries session sync without consuming the code again", async () => {
  let syncCalls = 0;
  const page = setup({
    fetch: async () => reply({ body: { session: { access_token: "verified-access", refresh_token: "verified-refresh" } } }),
    sync: async session => {
      syncCalls++;
      expect(session?.access_token).toBe("verified-access");
      if (syncCalls === 1) throw new Error("Skill Flex could not validate your session. Please try again.");
    },
  });
  await openOtp(page);
  page.digits().forEach((input, index) => { input.value = String(index); });
  await submit(page.$<HTMLFormElement>("#otp-form"));
  const verifies = () => page.requests.filter(request => request.url === "/api/auth/verify").length;
  expect(verifies()).toBe(1);
  expect(page.$("#otp-message").textContent).toBe("Your code was accepted, but sign-in could not finish. Check your connection, then retry sign-in.");
  expect(page.$("#otp-submit-label").textContent).toBe("Retry sign-in");
  expect(page.$<HTMLButtonElement>("#otp-submit").disabled).toBe(false);
  expect(page.digits().every(input => input.disabled && input.value === "")).toBe(true);

  await submit(page.$<HTMLFormElement>("#otp-form"));
  expect(verifies()).toBe(1);
  expect(syncCalls).toBe(2);
  expect(page.$("#auth-otp").classList.contains("is-success")).toBe(true);
  expect(page.navigations).toEqual(["index.html"]);
});

test("OTP resend handles success and honors the server cooldown", async () => {
  let next: Reply = { body: { message: "Code sent" } };
  const page = setup({ fetch: async () => reply(next) });
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  await openOtp(page);
  const button = page.$<HTMLButtonElement>("#otp-resend");
  expect(button.disabled).toBe(true);
  expect(page.$("#otp-countdown").textContent).toBe("0:30");
  act(() => { vi.setSystemTime(Date.now() + 31_000); vi.advanceTimersByTime(1000); });
  expect(page.$("#otp-countdown").textContent).toBe("Resend code");
  expect(button.disabled).toBe(false);

  next = { body: { message: "A new code was sent to your email." } };
  await act(async () => { fireEvent.click(button); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  const resend = page.requests.at(-1)!;
  expect(resend.url).toBe("/api/auth/resend");
  expect(resend.options.method).toBe("POST");
  expect(resend.options.credentials).toBe("same-origin");
  expect(page.$("#otp-message").textContent).toBe("A new code was sent to your email.");
  expect(page.$("#otp-countdown").textContent).toBe("0:30");
  expect(button.disabled).toBe(true);
  expect(button.hasAttribute("aria-busy")).toBe(false);

  act(() => { vi.setSystemTime(Date.now() + 31_000); vi.advanceTimersByTime(1000); });
  next = { status: 429, headers: { "retry-after": "19" }, body: { error: "Please wait 19 seconds before requesting another code." } };
  await act(async () => { fireEvent.click(button); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  expect(page.$("#otp-countdown").textContent).toBe("0:19");
  expect(button.disabled).toBe(true);
  expect(page.$("#otp-message").textContent).toBe("Please wait 19 seconds before requesting another code.");
});

test("OTP resend countdown uses elapsed time instead of throttled timer ticks", async () => {
  const page = setup({ fetch: async () => reply({ body: { message: "Code sent" } }) });
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  await openOtp(page);
  expect(page.$("#otp-countdown").textContent).toBe("0:30");
  // One late tick after 31 seconds finishes the countdown.
  act(() => { vi.setSystemTime(Date.now() + 31_000); vi.advanceTimersToNextTimer(); });
  expect(page.$("#otp-countdown").textContent).toBe("Resend code");
  expect(page.$<HTMLButtonElement>("#otp-resend").disabled).toBe(false);
});

test("restored sessions without OTP proof start email verification instead of redirecting", async () => {
  const session = { access_token: "unverified-access", refresh_token: "refresh", expires_in: 3600 };
  const page = setup({
    restore: async () => session,
    sync: async () => { throw Object.assign(new Error("Verify your email."), { code: "OTP_VERIFICATION_REQUIRED" }); },
    fetch: async () => reply({ body: { email: "student@example.test" } }),
  });
  await settle();
  await settle();
  expect(page.navigations).toEqual([]);
  expect(page.requests[0].url).toBe("/api/auth/session-otp");
  expect((page.requests[0].options.headers as Record<string, string>).authorization).toBe("Bearer unverified-access");
  expect(page.$("#auth-otp").hidden).toBe(false);
});

test("account modes switch visible fields, validation and the active accessible tab", () => {
  const signup = setup({ mode: "signup" });
  expect(document.body.dataset.authMode).toBe("signup");
  expect(signup.$("#name-field").hidden).toBe(false);
  expect(signup.$("#auth-university").required).toBe(true);
  expect(signup.$("#auth-confirm-password").required).toBe(false);
  expect(signup.$("#auth-confirm-password").disabled).toBe(true);
  expect(signup.$("#auth-form #auth-consent").required).toBe(true);
  expect(signup.$("#auth-password").autocomplete).toBe("new-password");
  expect(signup.$("#signup-tab").tabIndex).toBe(0);
  expect(signup.$("#auth-form").getAttribute("aria-labelledby")).toBe("signup-tab");
  expect(signup.$("#password-hint").textContent).toBe("Use at least 8 characters (0/8).");
  expect(document.title).toBe("Create account | Skill Flex");

  fireEvent.click(signup.$("#signin-tab"));
  expect(signup.$("#name-field").hidden).toBe(true);
  expect(signup.$("#auth-form #consent-field")).toBeNull();
  expect(signup.$("#auth-social-section #auth-consent").required).toBe(false);
  expect(signup.$("#auth-confirm-password").disabled).toBe(true);
  expect(signup.$("#auth-password").minLength).toBe(0);
  expect(signup.$("#forgot-password-link").hidden).toBe(false);
  expect(signup.$("#signin-tab").tabIndex).toBe(0);
  cleanup();

  const recovery = setup({ mode: "recovery" });
  expect(recovery.$("#auth-tabs").hidden).toBe(true);
  expect(recovery.$("#auth-social-section").hidden).toBe(true);
  expect(recovery.$("#consent-field")).toBeNull();
  expect(recovery.$("#auth-confirm-password").required).toBe(true);
  expect(recovery.$("#auth-confirm-password").disabled).toBe(false);
  expect(recovery.$("#auth-form").getAttribute("aria-labelledby")).toBe("auth-title");
});

test("arrow keys select and focus the account tab; mode changes are blocked during authentication", async () => {
  let finish: (response: Response) => void = () => {};
  const page = setup({ fetch: () => new Promise(resolve => { finish = resolve; }) });
  fireEvent.keyDown(page.$("#auth-tabs"), { key: "ArrowRight" });
  expect(page.$("#signup-tab").getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(page.$("#signup-tab"));
  fireEvent.keyDown(page.$("#auth-tabs"), { key: "Home" });
  expect(page.$("#signin-tab").getAttribute("aria-selected")).toBe("true");

  page.$("#auth-email").value = "student@example.test";
  page.$("#auth-password").value = "valid-password";
  fireEvent.submit(page.$<HTMLFormElement>("#auth-form"));
  fireEvent.click(page.$("#signup-tab"));
  fireEvent.keyDown(page.$("#auth-tabs"), { key: "End" });
  expect(page.$("#signin-tab").getAttribute("aria-selected")).toBe("true");
  await act(async () => { finish(reply({ body: {} })); await new Promise(resolve => setTimeout(resolve, 0)); });
});

test("Ghana university suggestions come from the built-in directory without a network request", () => {
  const page = setup({ mode: "signup" });
  const options = [...page.$("#ghana-university-options").querySelectorAll("option")].map(option => option.value);
  expect(options).toEqual([...universities]);
  expect(page.$("#university-directory-status").textContent).toBe("Choose a suggestion or type your university name.");
  expect(page.requests).toEqual([]);
});

test("duplicate password sign-in submissions share the in-flight operation", async () => {
  let finish: (response: Response) => void = () => {};
  const page = setup({
    fetch: () => new Promise(resolve => { finish = resolve; }),
    client: { signInWithPassword: () => { throw new Error("Browser password sign-in must not be used."); } } as Partial<AuthClient["auth"]>,
  });
  page.$("#auth-email").value = "student@example.test";
  page.$("#auth-password").value = "valid-password";
  fireEvent.submit(page.$<HTMLFormElement>("#auth-form"));
  fireEvent.submit(page.$<HTMLFormElement>("#auth-form"));
  expect(page.requests.map(request => request.url)).toEqual(["/api/auth/sign-in"]);
  await act(async () => { finish(reply({ body: { message: "Code sent" } })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(page.$<HTMLButtonElement>("#auth-submit").disabled).toBe(false);
  expect(document.body.dataset.authMode).toBe("verification");
  expect(page.$("#otp-email").textContent).toBe("s••••••@example.test");
  expect(page.$("#otp-title").textContent).toBe("Verify it’s you");
});

test("account creation starts an OTP challenge before a browser session is created", async () => {
  const page = setup({
    mode: "signup",
    fetch: async () => reply({ body: { message: "Code sent" } }),
    client: { signUp: async () => { throw new Error("Signup must wait for OTP before creating a user."); } } as Partial<AuthClient["auth"]>,
  });
  page.$("#auth-email").value = "student@example.test";
  page.$("#auth-password").value = "valid-password";
  page.$("#auth-name").value = "Test Student";
  page.$("#auth-university").value = "University of Ghana";
  await submit(page.$<HTMLFormElement>("#auth-form"));
  expect(page.requests[0].url).toBe("/api/auth/sign-up");
  expect(page.requests[0].body).toEqual({
    email: "student@example.test",
    password: "valid-password",
    fullName: "Test Student",
    university: "University of Ghana",
  });
  expect(page.$("#auth-password").value).toBe("");
  expect(page.$("#auth-otp").hidden).toBe(false);
  expect(page.$("#otp-title").textContent).toBe("Verify your email");
});

test("Google sign-in needs consent, then sends the user to Google with the verification callback", async () => {
  const calls: unknown[] = [];
  const page = setup({ client: { signInWithOAuth: async options => { calls.push(options); return { error: null }; } } });
  await settle();
  expect(page.$("#auth-social-section #consent-field")).not.toBeNull();
  fireEvent.click(page.$("#google-signin"));
  expect(document.activeElement?.id).toBe("auth-consent");
  expect(page.$("#consent-problem").textContent).toBe("Agree to the Terms and Privacy Policy before continuing with Google.");
  expect(calls).toEqual([]);
  fireEvent.click(page.$("#auth-consent"));
  expect(page.$("#consent-problem").textContent).toBe("");
  await act(async () => { fireEvent.click(page.$("#google-signin")); await Promise.resolve(); });
  const redirect = new URL((calls[0] as { options: { redirectTo: string } }).options.redirectTo);
  expect(redirect.pathname).toBe("/login.html");
  expect(redirect.searchParams.get("skillflex-google-otp")).toBe("1");
  expect(sessionStorage.getItem("skillflex-google-otp-pending")).toBe("1");
});

test("the policy checkbox stays on screen, with its answer, when switching tabs", () => {
  const page = setup({});
  fireEvent.click(page.$("#auth-consent"));
  for (const tab of ["#signup-tab", "#signin-tab", "#signup-tab"]) {
    fireEvent.click(page.$(tab));
    expect(document.querySelectorAll("#auth-consent")).toHaveLength(1);
    expect(page.$("#auth-consent").checked).toBe(true);
    expect(page.$("#auth-consent").closest("[hidden]")).toBeNull();
  }
});
