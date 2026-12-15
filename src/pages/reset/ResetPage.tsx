import { useEffect, useRef, useState, type FormEvent } from "react";
import { AuthShowcase, ThemeToggle } from "../../components/AuthShowcase";
import { PasswordInput } from "../../components/PasswordInput";
import { SubmitButton } from "../../components/SubmitButton";
import type { SkillflexWindow } from "../../lib/supabase-client";

const invalidLink = "This reset link is invalid or expired. Request a new password reset link.";

function friendlyResetError(error: { message?: string; code?: string }): string {
  const message = (error.message || "").toLowerCase();
  if (error.code === "weak_password" || message.includes("password should be")) {
    return "Choose a password with at least 8 characters.";
  }
  if (message.includes("session") || message.includes("token") || message.includes("expired")) {
    return invalidLink;
  }
  return "We couldn’t update your password. Please try again.";
}

type ResetEnvironment = SkillflexWindow & Pick<Window, "setTimeout" | "location">;

// Sets a new password from a Supabase recovery link. The Supabase client comes
// from the classic scripts this page still loads (vendored SDK + supabase-client.js).
// `window` is read only in effects and handlers, so the page also renders at build time.
export function ResetPage({ window: environment }: { window?: ResetEnvironment }) {
  const browser = () => environment ?? (window as unknown as ResetEnvironment);
  const password = useRef<HTMLInputElement>(null);
  const sessionReady = useRef(false);
  const [message, setMessage] = useState({ text: "", success: false });
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const page = browser();
    const client = page.skillflexSupabase;
    if (!client) {
      setMessage({ text: page.skillflexSupabaseError || "Password reset is unavailable because Supabase is not connected.", success: false });
      setBlocked(true);
      return;
    }
    let active = true;
    (async () => {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (!active) return;
      sessionReady.current = Boolean(data.session);
      if (!sessionReady.current) {
        setMessage({ text: invalidLink, success: false });
        setBlocked(true);
      }
    })().catch((error) => {
      console.error("Could not validate the Skill Flex password reset link.", error);
      if (!active) return;
      setMessage({ text: friendlyResetError(error), success: false });
      setBlocked(true);
    });
    const listener = client.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") {
        sessionReady.current = Boolean(session);
        setBlocked(!sessionReady.current);
        if (sessionReady.current) setMessage({ text: "", success: false });
      }
    });
    return () => {
      active = false;
      listener?.data?.subscription?.unsubscribe();
    };
    // The environment is fixed for the page's lifetime.
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const page = browser();
    const client = page.skillflexSupabase;
    const input = password.current!;
    if (!client || !sessionReady.current) {
      setMessage({ text: invalidLink, success: false });
      return;
    }
    if ([...input.value].length < 8 || new TextEncoder().encode(input.value).length > 72) {
      setMessage({ text: "Choose a password with at least 8 characters and no more than 72 bytes.", success: false });
      input.focus();
      return;
    }
    setBlocked(true);
    setBusy(true);
    setMessage({ text: "", success: false });
    try {
      const { error } = await client.auth.updateUser!({ password: input.value });
      if (error) throw error;
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      await page.syncSkillflexServerSession!(data.session);
      setMessage({ text: "Your password has been updated. Taking you to Skill Flex…", success: true });
      page.setTimeout(() => page.location.assign("index.html"), 700);
    } catch (error) {
      console.error("Could not update the Skill Flex password.", error);
      setMessage({ text: friendlyResetError(error as { message?: string; code?: string }), success: false });
      setBlocked(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ThemeToggle />
      <AuthShowcase kicker="ACCOUNT RECOVERY" title="Choose a new password." text="Set a new password to get back to your Skill Flex account." />
      <section className="auth-panel" aria-label="Set a new password">
        <div className="auth-card">
          <p className="eyebrow">ACCOUNT RECOVERY</p>
          <h2>Set a new password</h2>
          <p className="auth-intro">Choose a password with at least 8 characters.</p>
          <form id="reset-form" onSubmit={submit}>
            <PasswordInput inputId="new-password" toggleId="password-visibility" hintId="password-hint" toggleNoun="password" inputRef={password} />
            <SubmitButton id="reset-submit" labelId="reset-submit-label" label={busy ? "Saving password…" : "Save new password"} busy={busy} disabled={blocked} />
            <p className={message.success ? "auth-message success" : "auth-message"} id="reset-message" role="status" aria-live="polite">{message.text}</p>
          </form>
          <p className="auth-footer"><a href="forgot-password.html">Request a new reset link</a><span aria-hidden="true"> · </span><a href="login.html">Back to sign in</a></p>
        </div>
      </section>
    </>
  );
}
