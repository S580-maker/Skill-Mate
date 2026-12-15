import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type InputHTMLAttributes, type KeyboardEvent, type RefCallback, type RefObject } from "react";

// Shared parts of the six-digit email code screens (sign-in and password recovery).

export const OTP_DIGITS = 6;

export function OtpMark() {
  return (
    <div className="auth-otp-mark" aria-hidden="true">
      <svg className="auth-otp-lock" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" /></svg>
      <svg className="auth-otp-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6" /></svg>
    </div>
  );
}

function animateDigit(input: HTMLInputElement) {
  input.classList.remove("otp-digit-entered");
  void input.offsetWidth;
  input.classList.add("otp-digit-entered");
}

type DigitProps = InputHTMLAttributes<HTMLInputElement> & { ref: RefCallback<HTMLInputElement> };

// Six uncontrolled one-digit inputs: digits only, auto-advance, Backspace and
// arrow navigation, and paste of a whole or partial code. `onEdit` runs after
// every change (clear errors there); `onFilled` runs after typing or pasting,
// so a page can submit a complete code automatically.
export function useOtpDigits({ onEdit, onFilled }: { onEdit: () => void; onFilled?: () => void }) {
  const elements = useRef<(HTMLInputElement | null)[]>([]);
  const [complete, setComplete] = useState(false);

  const inputs = () => elements.current.filter((input): input is HTMLInputElement => Boolean(input));
  const code = () => inputs().map(input => input.value).join("");
  const refreshComplete = () => {
    const done = /^\d{6}$/.test(code());
    setComplete(done);
    return done;
  };

  function fill(value: string, startIndex: number) {
    [...value].forEach((digit, offset) => {
      const input = inputs()[startIndex + offset];
      if (!input) return;
      input.value = digit;
      animateDigit(input);
    });
    refreshComplete();
  }

  function onInput(index: number) {
    const all = inputs();
    const input = all[index];
    const value = input.value.replace(/\D/g, "");
    if (value.length > 1) {
      const startIndex = index === 0 ? 0 : index;
      fill(value.slice(0, all.length - startIndex), startIndex);
      all[Math.min(startIndex + value.length, all.length) - 1]?.focus();
      onEdit();
      onFilled?.();
      return;
    }
    input.value = value.slice(-1);
    if (input.value) {
      animateDigit(input);
      all[index + 1]?.focus();
    }
    onEdit();
    refreshComplete();
    onFilled?.();
  }

  function onKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    const all = inputs();
    if (event.key === "Backspace" && !all[index].value && index > 0) all[index - 1].focus();
    if (event.key === "ArrowLeft" && index > 0) all[index - 1].focus();
    if (event.key === "ArrowRight" && index < all.length - 1) all[index + 1].focus();
  }

  function onPaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    const all = inputs();
    const value = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, all.length);
    if (!value) return;
    event.preventDefault();
    onEdit();
    const startIndex = value.length === all.length ? 0 : index;
    if (startIndex + value.length > all.length) return;
    fill(value, startIndex);
    all[Math.min(startIndex + value.length, all.length) - 1].focus();
    onFilled?.();
  }

  // Empties every digit; `disabled` is left to the page's render.
  function reset() {
    inputs().forEach(input => {
      input.value = "";
      input.classList.remove("otp-digit-entered");
    });
    setComplete(false);
  }

  const digitProps = (index: number): DigitProps => ({
    ref: input => { elements.current[index] = input; },
    "aria-label": `Digit ${index + 1}`,
    inputMode: "numeric",
    autoComplete: index === 0 ? "one-time-code" : undefined,
    maxLength: 1,
    pattern: "[0-9]",
    required: true,
    onInput: () => onInput(index),
    onKeyDown: event => onKeyDown(index, event),
    onPaste: event => onPaste(index, event),
  });

  return { inputs, code, complete, refreshComplete, reset, digitProps };
}

export type ResendState = { disabled: boolean; busy: boolean; prefixHidden: boolean; text: string };

// The "Resend in 0:30" countdown. It counts against a deadline, not ticks,
// so throttled background timers still finish on time.
export function useResendCountdown() {
  const timer = useRef<number | undefined>(undefined);
  const [resend, setResend] = useState<ResendState>({ disabled: true, busy: false, prefixHidden: false, text: "0:30" });
  const stop = () => window.clearInterval(timer.current);
  useEffect(() => stop, []);

  function start(seconds = 30) {
    stop();
    const deadline = Date.now() + Math.max(0, Number(seconds) || 0) * 1000;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (remaining <= 0) {
        stop();
        setResend({ disabled: false, busy: false, prefixHidden: true, text: "Resend code" });
        return;
      }
      setResend({ disabled: true, busy: false, prefixHidden: false, text: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}` });
    };
    update();
    timer.current = window.setInterval(update, 1000);
  }

  return { resend, setResend, start, stop };
}

// Restarts the shake animation on every failed attempt, not only the first.
// Call the returned function after each failure.
export function useErrorShake(target: RefObject<HTMLElement | null>) {
  const [tick, setTick] = useState(0);
  useLayoutEffect(() => {
    const element = target.current;
    if (!tick || !element) return;
    element.classList.remove("is-error");
    void element.offsetWidth;
    element.classList.add("is-error");
  }, [tick, target]);
  return () => setTick(value => value + 1);
}
