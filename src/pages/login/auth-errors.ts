// Turns Supabase and network errors into messages for the sign-in page.

export type AuthMode = "signin" | "signup" | "recovery";
type ErrorLike = { code?: string; message?: string; cause?: { name?: string } } | null | undefined;

export function isInvalidRefreshTokenError(error: ErrorLike): boolean {
  const code = (error?.code || "").toLowerCase();
  const message = (error?.message || "").toLowerCase();
  return code === "refresh_token_not_found"
    || message.includes("invalid refresh token")
    || message.includes("refresh token not found");
}

export function friendlyAuthError(error: ErrorLike, mode: AuthMode): string {
  const code = (error?.code || "").toLowerCase();
  const message = (error?.message || "").toLowerCase();
  if (error?.cause?.name === "TimeoutError") return error.message || "";
  if (isInvalidRefreshTokenError(error)) {
    return "Your sign-in session expired. Please sign in again.";
  }
  if (message.includes("redirect_uri_mismatch")) {
    return "Social sign-in is temporarily unavailable. Try signing in with email.";
  }
  if (code === "invalid_client" || message.includes("invalid_client")) {
    return "Social sign-in is temporarily unavailable. Try signing in with email.";
  }
  if (code === "email_not_confirmed" || message.includes("email not confirmed")) {
    return "Please confirm your email using the link we sent before signing in.";
  }
  if (["invalid_credentials", "user_not_found"].includes(code)
    || message.includes("invalid login credentials")
    || message.includes("user not found")) {
    return "We couldn’t sign you in with those details. Check your email and password, or create an account.";
  }
  if (code === "user_already_exists" || message.includes("already registered")) {
    return "An account already exists with this email. Sign in or use Forgot password to recover it.";
  }
  if (code === "weak_password" || message.includes("password should be")) {
    return "Choose a password with at least 8 characters.";
  }
  if (code === "over_email_send_rate_limit" || message.includes("rate limit")) {
    return "Too many emails were requested. Please wait a little while and try again.";
  }
  if (mode === "recovery" && (!error?.message || message.includes("access_token"))) {
    return "This reset link is invalid or expired. Request a new password reset link.";
  }
  return "We couldn’t complete that request. Please try again.";
}
