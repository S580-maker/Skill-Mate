import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { AuthShowcase, ThemeToggle } from "../../components/AuthShowcase";
import { OTP_DIGITS, OtpMark, useErrorShake, useOtpDigits, useResendCountdown } from "../../components/otp";
import { PasswordInput } from "../../components/PasswordInput";
import { SubmitButton } from "../../components/SubmitButton";
import { getResendRetryDelay, maskEmail, requestAuth } from "../../lib/auth-utils";

type Message = { text: string; success: boolean };
type Result = { error?: string; message?: string; recoveryStarted?: boolean; recovery?: boolean };

const noMessage: Message = { text: "", success: false };
const jsonRequest = (method: string, body: unknown): RequestInit => ({
  method, headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body),
});
const readResult = (response: Response): Promise<Result> => response.json().catch(() => ({}));
const errorText = (error: unknown) => (error as Error | null)?.message || "";
const messageClass = (message: Message) => message.success ? "auth-message success" : "auth-message";

// Password recovery: email -> six-digit code -> new password.
// Inputs are uncontrolled and read on submit, so autofill and scripted input
// behave exactly as on the pre-React page.
export function ForgotPasswordPage() {
  const [heading, setHeading] = useState({
    title: "Forgot your password?",
    intro: "Enter your account email and we’ll send you a six-digit verification code.",
  });
  const [hidden, setHidden] = useState({ email: false, otp: true, password: true });

  const email = useRef<HTMLInputElement>(null);
  const emailSubmitting = useRef(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState(noMessage);
  const [maskedEmail, setMaskedEmail] = useState("");

  const otp = useRef<HTMLElement>(null);
  const codeSubmitting = useRef(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeVerified, setCodeVerified] = useState(false);
  const [digitsDisabled, setDigitsDisabled] = useState(false);
  const [otpStatus, setOtpStatus] = useState<"" | "is-error" | "is-success">("");
  const [codeMessage, setCodeMessage] = useState(noMessage);
  const shake = useErrorShake(otp);
  const { resend, setResend, start: startCountdown, stop: stopCountdown } = useResendCountdown();

  const password = useRef<HTMLInputElement>(null);
  const confirmPassword = useRef<HTMLInputElement>(null);
  const passwordSubmitting = useRef(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordDone, setPasswordDone] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState(noMessage);

  function clearCodeError() {
    setOtpStatus(status => status === "is-error" ? "" : status);
    setCodeMessage(noMessage);
  }
  const digits = useOtpDigits({ onEdit: clearCodeError });

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (emailSubmitting.current) return;
    const address = email.current!.value.trim();
    emailSubmitting.current = true;
    setEmailBusy(true);
    setEmailMessage(noMessage);
    try {
      const response = await requestAuth("/api/auth/password-recovery", jsonRequest("POST", { email: address }));
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not start password recovery.");
      if (result.recoveryStarted !== true) {
        setEmailMessage({ text: result.message || "No recovery code was sent. Check the email address and try again.", success: false });
        setHidden(state => ({ ...state, email: false, otp: true }));
        return;
      }
      digits.reset();
      flushSync(() => {
        setEmailMessage({ text: result.message || "", success: true });
        setHeading({ title: "Verify your email", intro: "Enter the six-digit code to confirm your email before resetting your password." });
        setMaskedEmail(maskEmail(address));
        setHidden(state => ({ ...state, email: true, otp: false }));
        setDigitsDisabled(false);
        setOtpStatus("");
        setCodeMessage(noMessage);
      });
      startCountdown();
      digits.inputs()[0]?.focus();
    } catch (error) {
      console.error("Could not start Skill Flex password recovery.", error);
      setEmailMessage({ text: errorText(error) || "Could not start password recovery. Please try again.", success: false });
    } finally {
      emailSubmitting.current = false;
      setEmailBusy(false);
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (codeSubmitting.current) return;
    const value = digits.code();
    if (!/^\d{6}$/.test(value)) {
      setCodeMessage({ text: "Enter all six digits to continue.", success: false });
      digits.inputs().find(input => !input.value)?.focus();
      return;
    }
    codeSubmitting.current = true;
    setCodeBusy(true);
    setOtpStatus(status => status === "is-error" ? "" : status);
    setDigitsDisabled(true);
    setCodeMessage(noMessage);
    let verified = false;
    try {
      const response = await requestAuth("/api/auth/verify", jsonRequest("POST", { code: value }));
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not verify your code. Please try again.");
      if (!result.recovery) throw new Error("This code is not valid for password recovery. Request a new code.");
      verified = true;
      setOtpStatus("is-success");
      setCodeVerified(true);
      setCodeMessage({ text: "Email verified.", success: true });
      await new Promise(resolve => window.setTimeout(resolve, 350));
      stopCountdown();
      flushSync(() => {
        setHidden(state => ({ ...state, otp: true, password: false }));
        setHeading({ title: "Set a new password", intro: "Your email is verified. Choose a new password for your account." });
      });
      password.current?.focus();
    } catch (error) {
      console.error("Could not verify the Skill Flex password recovery code.", error);
      const message = errorText(error);
      setOtpStatus("is-error");
      shake();
      setCodeMessage({ text: message || "Could not verify your code. Please try again.", success: false });
      setDigitsDisabled(false);
      const lower = message.toLowerCase();
      if (lower.includes("expired") || lower.includes("request a new code") || lower.includes("sign in again")) {
        stopCountdown();
        setResend(state => ({ ...state, disabled: true }));
      }
    } finally {
      codeSubmitting.current = false;
      setCodeBusy(false);
      if (!verified) digits.refreshComplete();
    }
  }

  async function resendCode() {
    if (resend.disabled || codeSubmitting.current) return;
    setResend({ disabled: true, busy: true, prefixHidden: true, text: "Sending…" });
    setCodeMessage(noMessage);
    let response: Response | undefined;
    try {
      response = await requestAuth("/api/auth/resend", { method: "POST", credentials: "same-origin" });
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not resend your code.");
      setCodeMessage({ text: result.message || "", success: true });
      startCountdown();
    } catch (error) {
      const message = errorText(error);
      setCodeMessage({ text: message || "Could not resend your code.", success: false });
      if (response?.status === 429) {
        startCountdown(getResendRetryDelay(response, message));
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

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordSubmitting.current) return;
    const value = password.current!.value;
    if (value !== confirmPassword.current!.value) {
      setPasswordMessage({ text: "Your passwords do not match.", success: false });
      confirmPassword.current!.focus();
      return;
    }
    if (new TextEncoder().encode(value).length > 72) {
      setPasswordMessage({ text: "Choose a password with no more than 72 bytes.", success: false });
      password.current!.focus();
      return;
    }
    passwordSubmitting.current = true;
    setPasswordBusy(true);
    setPasswordMessage(noMessage);
    try {
      const response = await requestAuth("/api/auth/password-recovery", jsonRequest("PUT", { password: value }));
      const result = await readResult(response);
      if (!response.ok) throw new Error(result.error || "Could not update your password.");
      setPasswordMessage({ text: "Your password has been updated. Taking you to sign in…", success: true });
      setPasswordDone(true);
      window.setTimeout(() => window.location.assign("login.html"), 900);
    } catch (error) {
      console.error("Could not update the Skill Flex password.", error);
      setPasswordMessage({ text: errorText(error) || "Could not update your password. Please try again.", success: false });
    } finally {
      passwordSubmitting.current = false;
      setPasswordBusy(false);
    }
  }

  const verifyLabel = codeVerified ? "Verified" : codeBusy ? "Verifying…" : "Verify code";
  return (
    <>
      <ThemeToggle />
      <AuthShowcase kicker="ACCOUNT RECOVERY" title="A fresh start is just one email away."
        text="Enter the email address linked to your Skill Flex account. We’ll send a verification code before you choose a new password." />
      <section className="auth-panel" aria-label="Reset your password">
        <div className="auth-card">
          <p className="eyebrow">ACCOUNT RECOVERY</p>
          <h2 id="recovery-title">{heading.title}</h2>
          <p className="auth-intro" id="recovery-intro">{heading.intro}</p>
          <form id="forgot-password-form" hidden={hidden.email} onSubmit={submitEmail}>
            <label htmlFor="recovery-email">Email address<input id="recovery-email" ref={email} name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@university.edu" /></label>
            <SubmitButton id="recovery-submit" labelId="recovery-submit-label" label={emailBusy ? "Sending code…" : "Send verification code"} busy={emailBusy} disabled={emailBusy} />
            <p className={messageClass(emailMessage)} id="recovery-message" role="status" aria-live="polite">{emailMessage.text}</p>
          </form>
          <section ref={otp} className={`auth-otp recovery-otp${otpStatus ? ` ${otpStatus}` : ""}`} id="recovery-otp" aria-labelledby="recovery-otp-title" hidden={hidden.otp}>
            <OtpMark />
            <h2 id="recovery-otp-title">Verify your email</h2>
            <p className="auth-otp-copy">Enter the 6-digit code we sent to <strong id="recovery-otp-email">{maskedEmail}</strong></p>
            <form id="recovery-code-form" noValidate onSubmit={submitCode}>
              <div className="auth-otp-inputs recovery-otp-inputs" role="group" aria-label="Six-digit password recovery code">
                {Array.from({ length: OTP_DIGITS }, (_, index) => <input key={index} {...digits.digitProps(index)} disabled={digitsDisabled} />)}
              </div>
              <p className={messageClass(codeMessage)} id="recovery-code-message" role="status" aria-live="polite">{codeMessage.text}</p>
              <SubmitButton id="recovery-verify" labelId="recovery-verify-label" label={verifyLabel} busy={codeBusy && !codeVerified} disabled={codeBusy || !digits.complete} />
            </form>
            <div className="auth-otp-resend">
              <span>Didn’t get a code?</span>
              <button className="auth-text-button" id="recovery-resend" type="button" disabled={resend.disabled} aria-busy={resend.busy || undefined} onClick={resendCode}>
                <span id="recovery-resend-prefix" hidden={resend.prefixHidden}>Resend in </span><span id="recovery-countdown">{resend.text}</span>
              </button>
            </div>
          </section>
          <form id="new-password-form" hidden={hidden.password} onSubmit={submitPassword}>
            <PasswordInput inputId="new-password" toggleId="new-password-visibility" hintId="new-password-hint" toggleNoun="new password"
              inputRef={password} disabled={passwordDone} onInput={() => setPasswordMessage(noMessage)} />
            <label htmlFor="confirm-new-password">Confirm new password<input id="confirm-new-password" ref={confirmPassword} type="password" autoComplete="new-password" required minLength={8} maxLength={72} placeholder="Enter your new password again" disabled={passwordDone} /></label>
            <SubmitButton id="new-password-submit" labelId="new-password-submit-label" label={passwordBusy || passwordDone ? "Saving password…" : "Save new password"} busy={passwordBusy} disabled={passwordBusy || passwordDone} />
            <p className={messageClass(passwordMessage)} id="new-password-message" role="status" aria-live="polite">{passwordMessage.text}</p>
          </form>
          <p className="auth-footer"><a href="login.html">Back to sign in</a></p>
        </div>
      </section>
    </>
  );
}
