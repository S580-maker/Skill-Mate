import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { OTP_DIGITS, OtpMark, useErrorShake, useOtpDigits, useResendCountdown } from "../../components/otp";
import { SubmitButton } from "../../components/SubmitButton";
import { getResendRetryDelay, maskEmail, requestAuth } from "../../lib/auth-utils";
import { fallback as universities } from "../../lib/ghana-universities";
import { friendlyAuthError, isInvalidRefreshTokenError, type AuthMode } from "./auth-errors";

export type { AuthMode } from "./auth-errors";

export type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
};
type AuthError = { code?: string; message?: string };
type SessionResult = Promise<{ data: { session: AuthSession | null }; error: AuthError | null }>;

// The parts of the Supabase browser client this page uses. The client comes
// from the classic scripts the page still loads (vendored SDK + supabase-client.js).
export type AuthClient = {
  auth: {
    getSession(): SessionResult;
    setSession(tokens: { access_token: string; refresh_token: string }): SessionResult;
    signOut(options: { scope: "local" }): Promise<unknown>;
    signInWithOAuth(options: { provider: "google"; options: { redirectTo: string; queryParams: Record<string, string> } }): Promise<{ error: AuthError | null }>;
    updateUser(attributes: { password: string }): Promise<{ error: AuthError | null }>;
    onAuthStateChange(callback: (event: string, session: AuthSession | null) => void): { data?: { subscription?: { unsubscribe(): void } } } | void;
  };
};

export type LoginEnvironment = Pick<Window, "location" | "history" | "sessionStorage" | "setTimeout"> & {
  skillflexSupabase?: AuthClient | null;
  skillflexSupabaseError?: string;
  skillflexRestoreSession?: () => Promise<AuthSession | null>;
  syncSkillflexServerSession?: (session: AuthSession | null) => Promise<void>;
  syncSkillmateServerSession?: (session: AuthSession | null) => Promise<void>;
  clearExpiredSkillflexSession?: () => Promise<void>;
};

type ApiResult = { error?: string; message?: string; email?: string; verified?: boolean; provider?: string; session?: Partial<AuthSession> };
type CodedError = Error & { code?: string; isSkillflexApiError?: boolean };

const GOOGLE_CALLBACK = "skillflex-google-otp";
const GOOGLE_PENDING = "skillflex-google-otp-pending";
const GOOGLE_ACTIVE = "skillflex-google-otp-active";
const readResult = (response: Response): Promise<ApiResult> => response.json().catch(() => ({}));
const errorText = (error: unknown) => (error as Error | null)?.message || "";
const sessionBody = (session: AuthSession) => JSON.stringify({
  refresh_token: session.refresh_token,
  expires_in: session.expires_in,
  expires_at: session.expires_at,
  token_type: session.token_type,
});

const modeText = {
  signin: {
    title: "Welcome back.", intro: "Your campus community is one sign-in away.", submit: "Sign in", busy: "Signing you in…",
    note: "A space to find help, offer your skills, and get things done.", document: "Sign in | Skill Flex",
  },
  signup: {
    title: "Create your account", intro: "Just the basics. You can add a photo and verify your student status later.", submit: "Create account",
    busy: "Creating your account…", note: "Use an email address you can access. You may be asked to confirm it.", document: "Create account | Skill Flex",
  },
  recovery: {
    title: "Choose a new password", intro: "Enter a new password for your Skill Flex account.", submit: "Save new password", busy: "Saving your password…",
    note: "Choose a password you have not used on another account.", document: "Reset password | Skill Flex",
  },
} satisfies Record<AuthMode, Record<string, string>>;

export function initialAuthMode(search: string): AuthMode {
  const requested = new URLSearchParams(search).get("mode");
  return requested === "signup" || requested === "recovery" ? requested : "signin";
}

function LoginShowcase() {
  return (
    <section className="auth-showcase" aria-label="About Skill Flex">
      <a className="brand auth-brand" href="index.html">
        <span className="brand-name">Skill Flex</span>
      </a>
      <div className="showcase-copy">
        <h1>A little help.<br /> A lot of <em>possibility.</em></h1>
        <p>There is talent all around you. Find a helping hand on campus, or turn your own skills into someone's next big win.</p>
        <skillflex-illustration name="listings" className="auth-welcome-illustration" loading="eager"><img src="/assets/illustrations/storyset/listings.svg" width="500" height="500" alt="" fetchPriority="high" /></skillflex-illustration>
        <details className="auth-skills-preview"><summary>Explore skills on your campus</summary>
          <div className="campus-scene" aria-label="Examples of skills you can find on Skill Flex">
            <div className="campus-scene-orbit" aria-hidden="true"></div>
            <article className="campus-skill campus-skill-design"><span className="campus-skill-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m4 17-1 4 4-1L20 7l-3-3L4 17Zm10-10 3 3M4 17l3 3" /></svg></span><div><small>Bring your ideas to life</small><strong>Design &amp; creativity</strong><span>Made by a fellow student</span></div></article>
            <article className="campus-skill campus-skill-study"><span className="campus-skill-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5C8 2 4 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-2-1-6-2-10 1v16M5 8l4 1m6 0 4-1" /></svg></span><div><small>Make the hard stuff click</small><strong>A study buddy, with skills.</strong><span>Tutoring, tech help &amp; more</span></div></article>
            <span className="campus-scene-note"><span aria-hidden="true">&#10022;</span> Your next opportunity is closer than you think.</span>
          </div>
        </details>
      </div>
      <div className="showcase-footer"><span>Find help. Share skills. Grow together.</span><span className="showcase-campus-label"><span aria-hidden="true">&#9679;</span> Your campus, connected.</span></div>
    </section>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="var(--main)" d="M21.6 12.23c0-.72-.06-1.42-.18-2.1H12v3.97h5.38a4.6 4.6 0 0 1-2 3.02v2.47h3.24c1.9-1.75 2.98-4.33 2.98-7.36Z" /><path fill="var(--main)" d="M12 22c2.7 0 4.97-.9 6.62-2.42l-3.24-2.47c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.58-4.12H3.08v2.55A10 10 0 0 0 12 22Z" /><path fill="var(--main)" d="M6.42 13.95a6 6 0 0 1 0-3.9V7.5H3.08a10 10 0 0 0 0 9l3.34-2.55Z" /><path fill="var(--main)" d="M12 5.93c1.47 0 2.8.5 3.83 1.5l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.92 5.5l3.34 2.55C7.2 7.69 9.4 5.93 12 5.93Z" /></svg>
  );
}

// Sign in, create an account, set a password from a recovery link, and the
// six-digit email code that every password and Google sign-in must pass.
// Text inputs are uncontrolled and read on submit, as on the pre-React page.
// `window` is read only in effects and handlers, so the page also renders at
// build time; tests pass a fake environment.
export function LoginPage({ initialMode = "signin", window: environment }: { initialMode?: AuthMode; window?: LoginEnvironment }) {
  const browser = () => environment ?? (window as unknown as LoginEnvironment);
  const client = () => browser().skillflexSupabase ?? null;

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const modeRef = useRef(mode);
  const [message, setMessage] = useState("");
  const [consentShown, setConsentShown] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [passwordLength, setPasswordLength] = useState(0);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitLocked, setSubmitLocked] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleLocked, setGoogleLocked] = useState(false);

  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirmPassword = useRef<HTMLInputElement>(null);
  const fullName = useRef<HTMLInputElement>(null);
  const university = useRef<HTMLInputElement>(null);
  const consent = useRef<HTMLInputElement>(null);
  const signinTab = useRef<HTMLButtonElement>(null);
  const signupTab = useRef<HTMLButtonElement>(null);

  // Flags shared by the form, the OTP screen and the session listener.
  const submitting = useRef(false);
  const redirectStarted = useRef(false);
  const googleOtpStarted = useRef(false);
  const sessionOtpStarted = useRef(false);
  const sessionCheckStarted = useRef(false);
  const pendingSession = useRef<Partial<AuthSession> | AuthSession | null>(null);

  const [verification, setVerification] = useState<null | { signup: boolean; email: string }>(null);
  const otp = useRef<HTMLElement>(null);
  const otpForm = useRef<HTMLFormElement>(null);
  const [otpStatus, setOtpStatus] = useState<"" | "is-error" | "is-success">("");
  const [codeMessage, setCodeMessage] = useState({ text: "", success: false });
  const [codeBusy, setCodeBusy] = useState(false);
  const [digitsDisabled, setDigitsDisabled] = useState(false);
  const [retrySignIn, setRetrySignIn] = useState(false);
  const shake = useErrorShake(otp);
  const { resend, setResend, start: startCountdown, stop: stopCountdown } = useResendCountdown();
  const otpSucceeded = otpStatus === "is-success";

  function clearCodeError() {
    setOtpStatus(status => status === "is-error" ? "" : status);
    setCodeMessage({ text: "", success: false });
  }
  const digits = useOtpDigits({
    onEdit: clearCodeError,
    // A complete code submits itself.
    onFilled: () => {
      if (!submitting.current && !otp.current?.classList.contains("is-success") && /^\d{6}$/.test(digits.code())) otpForm.current?.requestSubmit();
    },
  });

  const postAuthUrl = () => new URLSearchParams(browser().location.search).get("next") === "admin" ? "admin.html" : "index.html";
  const syncServerSession = (session: AuthSession | null) => {
    const page = browser();
    return (page.syncSkillmateServerSession || page.syncSkillflexServerSession)!(session);
  };

  // Applies a mode the way the pre-React page did: fields reset, message cleared.
  function applyMode(next: AuthMode) {
    modeRef.current = next;
    setMode(next);
    setConsentShown(false);
    setPasswordVisible(false);
    setConfirmVisible(false);
    setPasswordLength([...(password.current?.value || "")].length);
    if (next !== "signup" && confirmPassword.current) confirmPassword.current.value = "";
    setMessage("");
  }

  useLayoutEffect(() => {
    document.body.dataset.authMode = verification ? "verification" : mode;
    document.title = modeText[mode].document;
  }, [mode, verification]);

  function clearGoogleCallbackParams() {
    const page = browser();
    const callbackUrl = new URL(page.location.href);
    for (const param of [GOOGLE_CALLBACK, "code", "error", "error_description", "error_code"]) callbackUrl.searchParams.delete(param);
    page.history.replaceState(page.history.state, "", callbackUrl);
  }

  function showOtpChallenge(address: string, signup = false) {
    pendingSession.current = null;
    digits.reset();
    flushSync(() => {
      setVerification({ signup, email: maskEmail(address) });
      setCodeMessage({ text: "", success: false });
      setOtpStatus("");
      setDigitsDisabled(false);
      setRetrySignIn(false);
    });
    startCountdown();
    digits.inputs()[0]?.focus();
  }

  function hideOtpChallenge() {
    stopCountdown();
    flushSync(() => setVerification(null));
  }

  async function startSessionOtp(session: AuthSession) {
    sessionOtpStarted.current = true;
    submitting.current = true;
    setSubmitLocked(true);
    setGoogleLocked(true);
    setMessage("Sending your verification code…");
    try {
      const response = await requestAuth("/api/auth/session-otp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${session.access_token}` },
        credentials: "same-origin",
        body: sessionBody(session),
      }, { timeout: 60000 });
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not start email verification.");
      if (result.verified) {
        await browser().syncSkillflexServerSession!(session);
        redirectStarted.current = true;
        browser().location.replace(postAuthUrl());
        return;
      }
      setMessage("");
      showOtpChallenge(result.email || "");
    } catch (error) {
      console.error("Skill Flex restored-session email verification failed.", error);
      setMessage(errorText(error) || "Could not start email verification. Please try again.");
      sessionOtpStarted.current = false;
    } finally {
      submitting.current = false;
      setSubmitLocked(false);
      setGoogleLocked(false);
    }
  }

  async function startGoogleOtp(session: AuthSession) {
    const page = browser();
    submitting.current = true;
    setGoogleBusy(true);
    setMessage("Sending your verification code…");
    try {
      const response = await requestAuth("/api/auth/google-2fa", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${session.access_token}` },
        credentials: "same-origin",
        body: sessionBody(session),
      }, { timeout: 60000 });
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not start Google verification.");
      page.sessionStorage.removeItem(GOOGLE_PENDING);
      page.sessionStorage.setItem(GOOGLE_ACTIVE, "1");
      clearGoogleCallbackParams();
      setMessage("");
      showOtpChallenge(result.email || "");
    } catch (error) {
      console.error("Skill Flex Google email verification failed.", error);
      page.sessionStorage.removeItem(GOOGLE_PENDING);
      page.sessionStorage.removeItem(GOOGLE_ACTIVE);
      clearGoogleCallbackParams();
      sessionOtpStarted.current = false;
      await client()!.auth.signOut({ scope: "local" }).catch((signOutError: unknown) => {
        console.error("Could not clear the unverified Google session.", signOutError);
      });
      setMessage(errorText(error) || "Could not start Google verification. Please try again.");
    } finally {
      submitting.current = false;
      googleOtpStarted.current = false;
      setGoogleBusy(false);
    }
  }

  async function redirectForSession(session: AuthSession | null) {
    const page = browser();
    if (!session || modeRef.current === "recovery") return;
    if (page.sessionStorage.getItem(GOOGLE_ACTIVE) === "1") return;
    if (page.sessionStorage.getItem(GOOGLE_PENDING) === "1") {
      if (!googleOtpStarted.current) {
        googleOtpStarted.current = true;
        page.setTimeout(() => startGoogleOtp(session), 0);
      }
      return;
    }
    if (submitting.current || redirectStarted.current || sessionOtpStarted.current || sessionCheckStarted.current) return;
    sessionCheckStarted.current = true;
    try {
      await page.syncSkillflexServerSession!(session);
      redirectStarted.current = true;
      page.location.replace(postAuthUrl());
    } catch (error) {
      if ((error as CodedError).code === "OTP_VERIFICATION_REQUIRED") {
        await startSessionOtp(session);
      } else {
        console.error("Could not verify the restored Skill Flex session.", error);
        setMessage(errorText(error) || "Could not check your sign-in session. Reload the page and try again.");
      }
    } finally {
      sessionCheckStarted.current = false;
    }
  }

  function reportMissingGoogleSession() {
    const page = browser();
    if (googleOtpStarted.current || page.sessionStorage.getItem(GOOGLE_PENDING) !== "1") return;
    page.sessionStorage.removeItem(GOOGLE_PENDING);
    clearGoogleCallbackParams();
    setMessage("Google sign-in returned without an authenticated session. Please try again.");
  }

  // Restore any session once, and follow later sign-ins (such as the Google callback).
  useEffect(() => {
    const page = browser();
    if (new URLSearchParams(page.location.search).get(GOOGLE_CALLBACK) === "1") {
      page.sessionStorage.setItem(GOOGLE_PENDING, "1");
      page.sessionStorage.removeItem(GOOGLE_ACTIVE);
    }
    const auth = client();
    if (!auth) {
      console.error("Skill Flex sign-in unavailable:", page.skillflexSupabaseError);
      setMessage("Sign-in is temporarily unavailable. Please try again shortly.");
      return;
    }
    page.skillflexRestoreSession!().then(async session => {
      if (!session) {
        reportMissingGoogleSession();
        return;
      }
      await redirectForSession(session);
    }).catch((error: unknown) => {
      console.error("Could not restore the Skill Flex sign-in session.", error);
      if (page.sessionStorage.getItem(GOOGLE_PENDING) === "1") {
        reportMissingGoogleSession();
        return;
      }
      setMessage("Could not check your sign-in session. Reload the page and try again.");
    });
    const listener = auth.auth.onAuthStateChange((_event, session) => { void redirectForSession(session); });
    return () => listener?.data?.subscription?.unsubscribe();
    // The handlers read refs and the environment, so this runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitOtpCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || otp.current?.classList.contains("is-success")) return;
    const retrying = Boolean(pendingSession.current);
    const code = retrying ? "" : digits.code();
    if (!retrying && !/^\d{6}$/.test(code)) {
      setCodeMessage({ text: "Enter all six digits to continue.", success: false });
      digits.inputs().find(input => !input.value)?.focus();
      return;
    }
    const auth = client()!;
    let succeeded = false;
    submitting.current = true;
    setCodeBusy(true);
    setDigitsDisabled(true);
    setCodeMessage({ text: "", success: false });
    setOtpStatus(status => status === "is-error" ? "" : status);
    try {
      let session = pendingSession.current as AuthSession | null;
      if (!retrying) {
        const response = await fetch("/api/auth/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ code }),
        });
        const result = await readResult(response);
        if (!response.ok) throw new Error(result.error || "Could not verify your code. Please try again.");
        if (!result.session?.access_token || !result.session?.refresh_token) {
          throw new Error("The verified sign-in session is incomplete.");
        }
        const tokens = { access_token: result.session.access_token, refresh_token: result.session.refresh_token };
        pendingSession.current = result.session;
        if (result.provider === "google") {
          const { data, error } = await auth.auth.getSession();
          session = !error ? data.session : null;
          if (!session) {
            const restored = await auth.auth.setSession(tokens);
            if (restored.error) throw restored.error;
            session = restored.data.session;
          }
        } else {
          const { data, error } = await auth.auth.setSession(tokens);
          if (error) throw error;
          session = data.session;
        }
      } else {
        const pending = pendingSession.current!;
        const { data, error } = await auth.auth.setSession({ access_token: pending.access_token!, refresh_token: pending.refresh_token! });
        if (error) throw error;
        session = data.session;
      }
      if (!session) throw new Error("Your sign-in session could not be restored. Please try again.");
      pendingSession.current = session;
      await syncServerSession(session);
      browser().sessionStorage.removeItem(GOOGLE_ACTIVE);
      sessionOtpStarted.current = false;
      pendingSession.current = null;
      succeeded = true;
      setOtpStatus("is-success");
      setCodeMessage({ text: "Code verified. Signing you in…", success: true });
      digits.inputs().forEach(input => input.classList.remove("otp-digit-entered"));
      await new Promise(resolve => browser().setTimeout(resolve, 450));
      browser().location.assign(postAuthUrl());
    } catch (error) {
      console.error("Skill Flex email verification failed.", error);
      const text = errorText(error);
      const accepted = Boolean(pendingSession.current);
      digits.inputs().forEach(input => { input.value = ""; });
      flushSync(() => {
        setOtpStatus("is-error");
        setCodeMessage({
          text: accepted
            ? "Your code was accepted, but sign-in could not finish. Check your connection, then retry sign-in."
            : text || "Could not verify your code. Please try again.",
          success: false,
        });
        setDigitsDisabled(accepted);
      });
      shake();
      if (!accepted) digits.inputs()[0]?.focus();
      if (text.includes("expired") || text.includes("Sign in again")) {
        stopCountdown();
        setResend(state => ({ ...state, disabled: true }));
      }
    } finally {
      submitting.current = false;
      setCodeBusy(false);
      if (!succeeded) {
        setRetrySignIn(Boolean(pendingSession.current));
        digits.refreshComplete();
      }
    }
  }

  async function resendCode() {
    if (resend.disabled || submitting.current) return;
    setResend({ disabled: true, busy: true, prefixHidden: true, text: "Sending…" });
    setCodeMessage({ text: "", success: false });
    let response: Response | undefined;
    try {
      response = await requestAuth("/api/auth/resend", { method: "POST", credentials: "same-origin" });
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not resend your code.");
      setCodeMessage({ text: result.message || "", success: true });
      startCountdown();
    } catch (error) {
      const text = errorText(error);
      setCodeMessage({ text: text || "Could not resend your code.", success: false });
      if (response?.status === 429) {
        startCountdown(getResendRetryDelay(response, text));
      } else if (response?.status === 410) {
        stopCountdown();
        setResend({ disabled: true, busy: false, prefixHidden: true, text: "Code expired" });
      } else {
        setResend({ disabled: false, busy: false, prefixHidden: true, text: "Resend code" });
      }
    } finally {
      setResend(state => ({ ...state, busy: false }));
    }
  }

  function leaveOtp() {
    if (submitting.current || otp.current?.classList.contains("is-success")) return;
    requestAuth("/api/auth/sign-in", { method: "DELETE", credentials: "same-origin" }).catch(() => {});
    sessionOtpStarted.current = false;
    if (browser().sessionStorage.getItem(GOOGLE_ACTIVE) === "1") {
      browser().sessionStorage.removeItem(GOOGLE_ACTIVE);
      client()?.auth.signOut({ scope: "local" }).catch((error: unknown) => {
        console.error("Could not clear the unverified sign-in session.", error);
      });
    }
    hideOtpChallenge();
    password.current!.value = "";
    email.current!.focus();
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (submitting.current || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next: AuthMode = event.key === "Home" ? "signin" : event.key === "End" ? "signup" : modeRef.current === "signin" ? "signup" : "signin";
    flushSync(() => applyMode(next));
    (next === "signup" ? signupTab : signinTab).current!.focus();
  }

  async function signInWithGoogle() {
    const auth = client();
    if (!auth || submitting.current) return;
    if (!consent.current!.checked) {
      flushSync(() => {
        setConsentShown(true);
        setMessage("Agree to the Terms and Privacy Policy before continuing with Google.");
      });
      consent.current!.focus();
      return;
    }
    const page = browser();
    submitting.current = true;
    setGoogleBusy(true);
    setMessage("");
    try {
      page.sessionStorage.setItem(GOOGLE_PENDING, "1");
      const callbackUrl = new URL("login.html", page.location.href);
      callbackUrl.searchParams.set(GOOGLE_CALLBACK, "1");
      if (new URLSearchParams(page.location.search).get("next") === "admin") callbackUrl.searchParams.set("next", "admin");
      const { error } = await auth.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: callbackUrl.href, queryParams: { prompt: "select_account" } },
      });
      if (error) throw error;
    } catch (error) {
      console.error("Skill Flex Google sign-in failed.", error);
      page.sessionStorage.removeItem(GOOGLE_PENDING);
      setMessage(friendlyAuthError(error as AuthError, modeRef.current));
      submitting.current = false;
      setGoogleBusy(false);
    }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const page = browser();
    const auth = client();
    if (!auth) {
      setMessage("Sign-in is temporarily unavailable. Please try again shortly.");
      return;
    }
    const current = modeRef.current;
    const address = email.current!.value.trim();
    const secret = password.current!.value;
    const name = fullName.current!.value.trim();
    const campus = university.current!.value.trim();
    if (current === "recovery" && secret !== confirmPassword.current!.value) {
      setMessage("Your passwords do not match.");
      confirmPassword.current!.focus();
      return;
    }
    if (new TextEncoder().encode(secret).length > 72) {
      setMessage("Choose a password with no more than 72 bytes.");
      password.current!.focus();
      return;
    }
    submitting.current = true;
    setSubmitBusy(true);
    setMessage("");
    const apiError = (text: string) => Object.assign(new Error(text), { isSkillflexApiError: true }) as CodedError;
    try {
      if (current === "signup") {
        if (name.length < 2 || campus.length < 2) {
          setMessage("Enter your name and university to create an account.");
          return;
        }
        const response = await requestAuth("/api/auth/sign-up", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ email: address, password: secret, fullName: name, university: campus }),
        });
        const result = await readResult(response);
        if (!response.ok) throw apiError(result.error || "Could not start account verification.");
        password.current!.value = "";
        showOtpChallenge(address, true);
      } else if (current === "recovery") {
        const { data: sessionData, error: sessionError } = await auth.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session) throw new Error("This reset link is invalid or expired. Request a new password reset link.");
        const { error } = await auth.auth.updateUser({ password: secret });
        if (error) throw error;
        const { data: refreshed, error: refreshedError } = await auth.auth.getSession();
        if (refreshedError) throw refreshedError;
        await page.syncSkillflexServerSession!(refreshed.session);
        page.location.assign("index.html");
      } else {
        const response = await requestAuth("/api/auth/sign-in", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ email: address, password: secret }),
        });
        const result = await readResult(response);
        if (!response.ok) throw apiError(result.error || "Could not start email verification.");
        password.current!.value = "";
        showOtpChallenge(address);
      }
    } catch (error) {
      console.error("Skill Flex authentication failed.", error);
      if (isInvalidRefreshTokenError(error as AuthError)) await page.clearExpiredSkillflexSession!();
      setMessage((error as CodedError).isSkillflexApiError ? errorText(error) : friendlyAuthError(error as AuthError, current));
    } finally {
      submitting.current = false;
      setSubmitBusy(false);
    }
  }

  const signup = mode === "signup";
  const recovery = mode === "recovery";
  const signin = mode === "signin";
  const text = modeText[mode];
  const inOtp = verification !== null;
  const passwordHint = passwordLength >= 8 ? "Minimum met." : `Use at least 8 characters (${passwordLength}/8).`;
  const verifyLabel = otpSucceeded ? "Verified" : codeBusy ? "Verifying…" : retrySignIn ? "Retry sign-in" : "Verify code";
  const tab = (id: "signin" | "signup", label: string, ref: typeof signinTab) => (
    <button ref={ref} className={mode === id ? "auth-tab active" : "auth-tab"} id={`${id}-tab`} type="button" role="tab" aria-selected={mode === id}
      aria-controls="auth-form" tabIndex={mode === id ? 0 : -1} onClick={() => { if (!submitting.current) applyMode(id); }}>{label}</button>
  );

  return (
    <>
      <LoginShowcase />
      <section className="auth-panel" aria-label="Account access">
        <div className="auth-access-top"><span>Your campus, connected.</span><details className="auth-about"><summary>How Skill Flex works</summary><p>Find a student offering the skill you need, ask a question or request a booking, and agree on the details together. Payments go directly to your provider.</p></details></div>
        <div className="auth-card">
          <h2 id="auth-title" hidden={inOtp}>{text.title}</h2>
          <p className="auth-intro" id="auth-intro" hidden={inOtp}>{text.intro}</p>
          <div className="auth-tabs" id="auth-tabs" role="tablist" aria-label="Sign in or create an account" data-mode={signup ? "signup" : "signin"}
            hidden={inOtp || recovery} onKeyDown={onTabKeyDown}>
            {tab("signin", "Sign in", signinTab)}
            {tab("signup", "Create account", signupTab)}
          </div>
          <form id="auth-form" role="tabpanel" aria-labelledby={recovery ? "auth-title" : signup ? "signup-tab" : "signin-tab"} hidden={inOtp} onSubmit={submitAuth}>
            <label id="name-field" hidden={!signup}>Your name<input id="auth-name" ref={fullName} autoComplete="name" maxLength={80} placeholder="e.g. Alex Morgan" required={signup} disabled={!signup} /></label>
            <label id="university-field" hidden={!signup}>Your university<input id="auth-university" ref={university} autoComplete="organization" list="ghana-university-options" maxLength={120} placeholder="Start typing your university" required={signup} disabled={!signup} /><datalist id="ghana-university-options">{universities.map(name => <option key={name} value={name} />)}</datalist><small className="auth-field-note" id="university-directory-status">Choose a suggestion or type your university name.</small></label>
            <label id="email-field">Email address<input id="auth-email" ref={email} aria-describedby="auth-message" type="email" autoComplete="email" required placeholder="you@university.edu" /></label>
            <label id="password-field"><span id="password-label">{recovery ? "New password" : "Password"}</span><span className="auth-password-input"><input id="auth-password" ref={password} type={passwordVisible ? "text" : "password"} autoComplete={signin ? "current-password" : "new-password"} required minLength={signin ? 0 : 8} maxLength={72} aria-describedby="password-hint" placeholder={signin ? "Enter your password" : "At least 8 characters"} onInput={event => setPasswordLength([...event.currentTarget.value].length)} /><button className="auth-password-toggle" id="password-visibility" type="button" aria-label={`${passwordVisible ? "Hide" : "Show"} password`} aria-pressed={passwordVisible} onClick={() => setPasswordVisible(!passwordVisible)}>{passwordVisible ? "Hide" : "Show"}</button></span><small className="password-hint" id="password-hint" aria-live="polite" hidden={signin}>{signin ? "Use at least 8 characters." : passwordHint}</small></label>
            <label id="confirm-password-field" hidden={!recovery}>Confirm password<span className="auth-password-input"><input id="auth-confirm-password" ref={confirmPassword} aria-describedby="auth-message" type={confirmVisible ? "text" : "password"} autoComplete="new-password" minLength={8} placeholder="Enter your password again" required={recovery} disabled={!recovery} /><button className="auth-password-toggle" id="confirm-password-visibility" type="button" aria-label={`${confirmVisible ? "Hide" : "Show"} confirm password`} aria-pressed={confirmVisible} onClick={() => setConfirmVisible(!confirmVisible)}>{confirmVisible ? "Hide" : "Show"}</button></span></label>
            <label className="auth-consent" id="consent-field" hidden={!signup && !consentShown}><input id="auth-consent" ref={consent} type="checkbox" required={signup} /><span>I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>. <small>Needed for a new account or to continue with Google.</small></span></label>
            <a className="auth-text-button" id="forgot-password-link" href="forgot-password.html" hidden={!signin}>Forgot password?</a>
            <p className="auth-message" id="auth-message" role="status" aria-live="polite">{message}</p>
            <SubmitButton id="auth-submit" labelId="auth-submit-label" label={submitBusy ? text.busy : text.submit} busy={submitBusy} disabled={submitBusy || submitLocked} />
            <button className="auth-text-button" id="return-to-signin" type="button" hidden={!recovery}
              onClick={() => { browser().history.replaceState(null, "", browser().location.pathname); applyMode("signin"); }}>Back to sign in</button>
          </form>

          <section ref={otp} className={`auth-otp${otpStatus ? ` ${otpStatus}` : ""}`} id="auth-otp" aria-labelledby="otp-title" hidden={!inOtp}>
            <OtpMark />
            <h2 id="otp-title">{verification?.signup ? "Verify your email" : "Verify it’s you"}</h2>
            <p className="auth-otp-copy">Enter the 6-digit code we just sent to <strong id="otp-email">{verification?.email}</strong></p>
            <form id="otp-form" ref={otpForm} noValidate onSubmit={submitOtpCode}>
              <div className="auth-otp-inputs" role="group" aria-label="Six-digit verification code">
                {Array.from({ length: OTP_DIGITS }, (_, index) => <input key={index} {...digits.digitProps(index)} disabled={digitsDisabled} />)}
              </div>
              <p className={codeMessage.success ? "auth-message success" : "auth-message"} id="otp-message" role="status" aria-live="polite">{codeMessage.text}</p>
              <SubmitButton id="otp-submit" labelId="otp-submit-label" label={verifyLabel} busy={codeBusy && !otpSucceeded}
                disabled={codeBusy || otpSucceeded || (!retrySignIn && !digits.complete)} />
            </form>
            <div className="auth-otp-resend"><span>Didn’t get a code?</span><button className="auth-text-button" id="otp-resend" type="button" disabled={resend.disabled} aria-busy={resend.busy || undefined} onClick={resendCode}><span id="otp-resend-prefix" hidden={resend.prefixHidden}>Resend in </span><span id="otp-countdown">{resend.text}</span></button></div>
            <button className="auth-text-button auth-otp-back" id="otp-back" type="button" onClick={leaveOtp}>Back to sign in</button>
          </section>

          <div className="auth-social-section" id="auth-social-section" hidden={inOtp || recovery}><p className="auth-divider"><span>or continue with</span></p><div className="auth-social-buttons">
            <button className="auth-google" id="google-signin" type="button" hidden={recovery} disabled={googleBusy || googleLocked} aria-busy={googleBusy || undefined} onClick={signInWithGoogle}><GoogleIcon /><span>Continue with Google</span></button>
          </div></div>
          <p className="auth-note" id="auth-note" hidden={inOtp}>{text.note}</p>
          <p className="auth-footer" hidden={inOtp}><a href="terms.html">Terms</a><span aria-hidden="true"> · </span><a href="privacy.html">Privacy</a><span aria-hidden="true"> · </span><a href="index.html">Back to Skill Flex</a><a className="storyset-credit" href="https://storyset.com">Artwork: Storyset</a></p>
        </div>
      </section>
    </>
  );
}
