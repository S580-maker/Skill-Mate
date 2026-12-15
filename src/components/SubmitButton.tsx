// Primary auth submit button with its loading spinner.
export function SubmitButton({ id, labelId, label, busy, disabled }: {
  id: string;
  labelId: string;
  label: string;
  busy: boolean;
  disabled?: boolean;
}) {
  return (
    <button className="button button-primary auth-submit" id={id} type="submit" disabled={disabled} aria-busy={busy || undefined}>
      <span className="auth-submit-spinner" aria-hidden="true" hidden={!busy} />
      <span id={labelId}>{label}</span>
    </button>
  );
}
