import { useState, type Ref } from "react";

// New-password field with a show/hide toggle and a live length hint.
export function PasswordInput({ inputId, toggleId, hintId, toggleNoun, inputRef, onInput, disabled }: {
  inputId: string;
  toggleId: string;
  hintId: string;
  toggleNoun: string;
  inputRef: Ref<HTMLInputElement>;
  onInput?: () => void;
  disabled?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const [length, setLength] = useState<number | null>(null);
  return (
    <label htmlFor={inputId}>New password
      <span className="auth-password-input">
        <input
          id={inputId} ref={inputRef} type={visible ? "text" : "password"} autoComplete="new-password" required minLength={8} maxLength={72}
          placeholder="At least 8 characters" disabled={disabled}
          onInput={event => { setLength([...event.currentTarget.value].length); onInput?.(); }}
        />
        <button className="auth-password-toggle" id={toggleId} type="button" disabled={disabled}
          aria-label={`${visible ? "Hide" : "Show"} ${toggleNoun}`} aria-pressed={visible} onClick={() => setVisible(!visible)}>
          {visible ? "Hide" : "Show"}
        </button>
      </span>
      <small id={hintId} className="password-hint" aria-live="polite">
        {length === null ? "Use at least 8 characters." : length >= 8 ? "Minimum met." : `Use at least 8 characters (${length}/8).`}
      </small>
    </label>
  );
}
