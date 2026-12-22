import type { ComponentType } from "react";
import { AdminStartup } from "../admin/AdminApp";
import { DashboardStartup } from "../dashboard/Dashboard";
import { ForgotPasswordPage } from "./forgot-password/ForgotPasswordPage";
import { LandingFooter, LandingHeader, LandingMain } from "./landing/Landing";
import { LoginPage } from "./login/LoginPage";
import { OnboardingPage } from "./onboarding/OnboardingPage";
import { PrivacyPage } from "./privacy/PrivacyPage";
import { ResetPage } from "./reset/ResetPage";
import { TermsPage } from "./terms/TermsPage";

// Every React page, by HTML file, then by container id. The build prerenders
// each part into its empty container, so content shows before JavaScript runs
// and without it. Keep this in step with each page's main.tsx.
export const pages: Record<string, Record<string, ComponentType>> = {
  "admin.html": { "admin-root": AdminStartup },
  "forgot-password.html": { "main-content": ForgotPasswordPage },
  "index.html": { "dashboard-root": DashboardStartup },
  "landing.html": { "site-header": LandingHeader, main: LandingMain, "site-footer": LandingFooter },
  "login.html": { "main-content": LoginPage },
  "onboarding.html": { "main-content": OnboardingPage },
  "privacy.html": { "main-content": PrivacyPage },
  "reset.html": { "main-content": ResetPage },
  "terms.html": { "main-content": TermsPage },
};
