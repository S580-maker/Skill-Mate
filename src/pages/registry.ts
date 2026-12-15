import type { ComponentType } from "react";
import { ForgotPasswordPage } from "./forgot-password/ForgotPasswordPage";
import { PrivacyPage } from "./privacy/PrivacyPage";
import { ResetPage } from "./reset/ResetPage";
import { TermsPage } from "./terms/TermsPage";

// Every React page, by HTML file. The build prerenders each one into its
// <main>, so content shows before JavaScript runs and without it.
export const pages: Record<string, ComponentType> = {
  "forgot-password.html": ForgotPasswordPage,
  "privacy.html": PrivacyPage,
  "reset.html": ResetPage,
  "terms.html": TermsPage,
};
