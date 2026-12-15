# React + TypeScript migration plan

Date: 2026-12-15
Status: Phase 0 done (branch `react-migration-phase-0`; tag `pre-react` marks the baseline). Phase 1a and 1b done (branch `react-migration-phase-1`). Phase 2 done (branch `react-migration-phase-2`).

## Current state

- Frontend: 10 HTML pages with classic `<script>` globals, about 12k lines of JS and 8k lines of CSS.
- The largest file is `user.js` (6,879 lines), which runs the whole student dashboard (`index.html`).
- Next largest: `admin-auth.js` (1,165), `auth.js` (794), `service-form.js` (428), `marketplace-growth.js` (418) and `notifications.js` (410).
- Backend: Express in `server.js`, Vercel functions in `api/` and Supabase. None of this changes in this migration.
- Build: `scripts/build.cjs` minifies each classic script, bundles each page's CSS and writes the output to `dist/public`.
- Types: TS 7.0.2 runs `checkJs` on `booking-policy.js` and `api-client.js` only.
- Tests: about 7.3k lines of `node --test` tests and about 20 Playwright-style `.cjs` browser checks.
  - Many unit tests read source text, for example `readFileSync('user.js')` 12 times and `admin.html` 5 times.
  - Those tests break on rewrite, so they must be replaced, not just kept passing.

## Target

- **Vite + React 19 + TypeScript (strict)**, built as a **multi-page app**: one Vite entry per existing HTML page.
  - Every URL stays the same: `/login.html`, `/index.html`, `/admin.html` and the others.
  - That keeps these working without changes: `vercel.json` rewrites, Express routes, the server-side admin gate (`server.js:124`), auth redirects (`?next=admin`) and push notification deep links (`/index.html#bookings`).
- No client router at first. The hash sections inside `index.html` become React state that is synced to `location.hash`.
- Keep the existing CSS files. Each page entry imports its stylesheets. No CSS rewrite and no new styling framework.
- The backend stays JS. You can widen `checkJs` over `api/` later as separate work.

### New dependencies

| Package | Why |
|---|---|
| `react`, `react-dom`, `@types/react`, `@types/react-dom` | UI runtime and its types |
| `vite`, `@vitejs/plugin-react` | Build tool; replaces `scripts/build.cjs` for migrated pages |
| `@supabase/supabase-js` | npm package; replaces `assets/vendor/supabase-js-2.119.0.js` |
| `vitest`, `@testing-library/react`, `jsdom` | Component tests that replace the source-text tests |

Deferred: TanStack Query. The 2026-11-11 review found it would compete with the existing realtime, outbox and loading layers. Decide in Phase 5, when the dashboard data layer gets rewritten anyway.

## Invariants every phase must keep

1. **CSP** stays `script-src 'self' https://js.paystack.co`, with no inline scripts.
   - Vite production output satisfies this.
   - In dev, run Vite with a proxy for `/api` and `/supabase-config.js` to Express.
2. **Admin page** stays behind the server gate.
   - Vite must emit the admin entry to `dist/api/_lib/admin.html`, never to `dist/public`.
   - `tests/protected-admin-browser-check.cjs` must still pass.
3. **Runtime Supabase config** still comes from `/supabase-config.js`. The anon key and URL are not baked into the bundle.
4. **`/service-worker.js`** stays at the root with no hash. It handles push only, and `user.js:5941` registers it with scope `/`.
5. **Paystack inline script** loads from `js.paystack.co` exactly as it does now.
6. **Browser checks** (`test:journey`, `test:modernization`, `test:admin`, `test:auth-network`, `test:ui`) pass after every phase. They are the parity contract, because they test behaviour, not source text.

## Phases

Each phase is one PR. Legacy and React pages ship side by side, so production runs a mix after every phase.

### Phase 0: scaffold and coexistence (done)

- `vite.config.mts`, `tsconfig.app.json` (`src/` + Vite config) and Vitest (`npm run test:components`, part of `test:release`).
- A root page counts as a React page once it loads `<script type="module" src="/src/...">`. `scripts/react-pages.cjs` detects this, so the page itself is the single source of truth.
- `npm run build`: `tsc` for both configs, then `scripts/build.cjs` for the legacy pages (React pages skipped), then `scripts/build-react.cjs`.
- `build-react.cjs` builds into `dist/.vite-out`, then copies into `dist/public`. It fails the build if any file would overwrite legacy output. Hashed assets go to `/react-assets/`.
- `npm run dev:web` runs Vite. It proxies `/api`, `/supabase-config.js` and `/admin.html` to Express on port 3000, so run `npm run dev` alongside it.
- `npm start` without a build serves source files, so it cannot run a React page. From Phase 2 on, use `dev:web` or a built `dist/`.
- Verified with a throwaway probe page: production HTML has one external module script and no inline script (CSP-safe), the component test ran under jsdom, the dev server served `.tsx`, and the overwrite guard fired. The full `test:release` suite passed (294/294 unit tests plus all browser checks).

### Phase 1a: typed shared libraries (done)

Ported to `src/lib/*.ts` as ES modules: `api-client`, `booking-policy`, `csv-utils`, `marketplace-utils`, `marketplace-growth-utils`, `service-form-utils`, `auth-utils` and `ghana-universities`.

The TypeScript is the only source. `scripts/build-legacy-lib.cjs` generates the root `.js` copies that legacy pages load.

- Each copy keeps its file name, its global (for example `window.skillflexApi`) and its UMD shape.
- So these keep working unchanged: page script order, `require()` in Node tests, vm-based tests, and serving source with `npm start`.
- A generated copy never bundles another library module. For example, `auth-utils` calls `skillflexApi.request` at call time, as the original did.
- `npm run build` and `tests/legacy-lib-generated.test.js` fail if a copy is stale. After editing `src/lib`, run `npm run build:legacy-lib`.
- The existing unit tests stay in `tests/`. They test the generated copies, which are what legacy pages ship. Vitest covers the ES module path React pages use (`src/lib/auth-utils.test.ts`).
- `tsconfig.json` now covers `src/` only. The old `checkJs` setup and `types/browser-contracts.d.ts` are gone, because their types now live in the modules.

This replaces the single `legacy-bridge.ts` bundle from the first draft of this plan, for two reasons:
- Legacy pages load different subsets of these files in a fixed order. For example, `supabase-client` must run after the vendored SDK and `supabase-config.js`.
- Tests and `npm start` serve the unbuilt files.

### Phase 1b: theme and Supabase client (done)

`theme.js` and `supabase-client.js` are page scripts, not libraries, so their generated copies call an export when they load instead of exposing a global:
- `theme.js` calls `initializeTheme()`. It still runs before first paint, and React pages load it the same way, as a classic script in `<head>`.
- `supabase-client.js` calls `installSupabaseClient(window)`. It installs the same `window` globals as before, including the `Skillmate` aliases. It still reads `skillflexApi`, `supabase` and `clearSkillflexServerSession` from `window` at call time.

Still open for Phase 4: React pages will import `@supabase/supabase-js` from npm instead of the vendored copy. Decide then whether `installSupabaseClient` takes `createClient` as an argument or React pages get their own session module.

Vitest covers the ES module path (`src/lib/theme.test.ts`, `src/lib/supabase-client.test.ts`). The existing Node and browser tests cover the generated copies.

`journey-state.js` and `profile-completeness.js` moved to Phase 5. They read `user.js` globals (`appUser`, `selectedCategory`, `renderMarketplace`), so they are dashboard code and become dashboard components.

### Phase 2: static and small pages (done)

`privacy.html`, `terms.html`, `reset.html` and `forgot-password.html` are React pages. Code lives in `src/pages/<page>/`, with shared parts in `src/components/`.

How a page is built:
- The HTML keeps `<head>`, the skip link and an empty `<main id="main-content">`. React renders into that `<main>` (`src/pages/mount.tsx`), so the DOM matches the old page: same ids, classes and `hidden` attributes.
- The build prerenders each page's markup into its `<main>` (`src/prerender.tsx`, registry in `src/pages/registry.ts`), so content shows before and without JavaScript. A component must not read `window` during render.
- In the browser, `createRoot` replaces that markup with the same tree synchronously (`flushSync`), before `DOMContentLoaded`, when `theme.js` wires the theme toggle and form-validation messages. This deliberately avoids hydration, which finishes asynchronously, so a click could arrive before handlers attach.
- The stylesheets stay as `<link>` tags. Vite bundles them in the same order into one hashed file under `/react-assets/`.
- `theme.js` stays a classic script in `<head>`. `reset.html` also keeps the SRI-pinned Supabase SDK, `supabase-config.js`, `api-client.js` and `supabase-client.js` as classic scripts, which run before the module entry. Moving React pages to npm Supabase is still a Phase 4 decision.
- Text and code inputs are uncontrolled and read on submit, so autofill and scripted input behave as before.

Test changes:
- Browser checks that serve the source tree now get React pages and `/react-assets/` from `dist/public` (`tests/support/react-build.cjs`). Run `npm run build` first; `test:release` already does.
- `loading-harness.cjs` `open()` now waits for `DOMContentLoaded`. `readyState` turns `interactive` before module scripts run.
- The recovery fixture in `browser-mobile-smoke.cjs` is injected at the end of `<head>`, not before `forgot-password.js`.
- `tests/auth-utils.test.js` checks that the React recovery page imports `src/lib/auth-utils`.
- New: `src/pages/reset/ResetPage.test.tsx`.

Found by hands-on testing after the first Phase 2 commit, and fixed:
- `server.js` only served root files and `/assets/`, so `/react-assets/` returned 404 under Express (`npm start`). Vercel serves static files directly, so it was unaffected. `tests/production-build-check.cjs` now fetches every React page and bundle through the server, and checks that each page is prerendered.
- With JavaScript off, React pages were blank. Prerendering fixes this.

Verified:
- `test:release`, `test:ui` (the full OTP recovery flow, twice), `test:landing` and `test:visual` pass.
- Hands-on, in Chrome against the built Express server with its real CSP: no console errors; inline validation; recovery error path; the full code flow with real keystrokes (auto-advance, Backspace, arrows, letters ignored, wrong code, retry, resend countdown, 429 with `retry-after`); new-password hint, show/hide, mismatch, success and redirect; reset page with the real vendored SDK (expired link); theme toggle and its persistence; skip link and Tab order; all four pages readable without JavaScript.
- The four pages' screenshots match fresh legacy screenshots pixel for pixel at 375, 768 and 1280 px, in light and dark. The only difference is one capture where the overlay scrollbar is visible.
- The screenshots committed in `docs/modernization/screenshots` date from 2026-11-11 and predate the 2026-11-12 mobile 16px input rule, so they are no longer a valid baseline.

`reset.js` and `forgot-password.js` are no longer loaded. They stay until Phase 7.

### Phase 3: landing (done)

`landing.html` is a React page. Code lives in `src/pages/landing/`.

How it differs from Phase 2:
- The page has three containers, not one: `<header id="site-header">`, `<main id="main">` and `<footer id="site-footer">`. `mountPage` and the prerender registry now take a part per container id, and the build fills each empty element with that id. The DOM keeps the old ids and classes, so `landing-home.css` and the browser checks apply unchanged.
- `landing.js` became React: the mobile menu (state, Escape with focus restore, outside click and focus, breakpoint change), FAQ exclusivity on native `<details>`, scroll reveals and the copyright year. Reveals stay imperative in a layout effect, because `reveal-pending` must only appear once JavaScript runs.
- The header and main are separate React roots, and each runs its effects when it commits. So the scroll spy lives in `LandingMain`, which owns the sections, and passes the section in view to the header through a small external store (`useSyncExternalStore`). A first version observed the sections from the header and found none, because the header commits first.
- Without JavaScript the menu button keeps `hidden` and the nav shows, as before.
- `auth-callback.js` stays a classic, blocking script in `<head>`, so OAuth callbacks reach `/login.html` before anything renders. `illustrations.js` stays a classic deferred script that defines `<skillflex-illustration>`; it runs before the module entry. `landing-motion.js` and `aurora.js` were not loaded by the landing page and are unchanged.
- React emits a `<link rel="preload">` for an image with `fetchPriority="high"`. The page already preloads the hero image in `<head>`, so the build removes React's copy from the containers.

Test changes:
- `tests/browser-landing-smoke.cjs` (`test:landing`) now runs against `dist/server.js`; run `npm run build` first.
- `tests/landing-page.test.js` checks that the source page loads its module entry. `tests/production-build-check.cjs` checks that the landing hero is prerendered, that no React container is left empty, and that there is one hero preload.
- New: `src/pages/landing/Landing.test.tsx` (no-JavaScript markup, menu, FAQ exclusivity).

Verified:
- `test:release`, `test:landing` (layout at five widths, keyboard FAQs, mobile menu, reduced motion, no-JavaScript fallback), `test:landing -- --access-audit`, `test:ui` and `test:visual` pass.
- Hands-on, in Chrome against the built Express server: an OAuth callback on `/` redirects to `/login.html` with its parameters; the mobile menu; outside click; link click; FAQ exclusivity; the scroll spy follows each section; every reveal clears while scrolling, and none is set with reduced motion; the hero illustration loads; no duplicate ids, failed requests or console errors.
- Screenshots match fresh legacy screenshots pixel for pixel at 375, 768 and 1280 px, in light and dark, except the overlay-scrollbar strip at 375 px.

`landing.js` is no longer loaded. It stays until Phase 7.

### Phase 4: auth and onboarding

Migrate `login.html` (`auth.js`) and `onboarding.html`. This covers sign-in, sign-up, email OTP, Google OAuth and the Google 2FA OTP flow, which the commit `d7ffe23` recently fixed.

- Port the matching tests to component tests: `auth-*`, `otp-session` and `password-recovery`.
- `test:auth-network` must pass.

### Phase 5: student dashboard

Migrate `index.html` with `user.js` and its 12 helper scripts. This is the bulk of the work.

Split `user.js` by feature into `src/dashboard/`, one sub-PR per feature behind the same page:

1. Shell, navigation, hash sections and theme
2. Marketplace and search (`smart-search`, `marketplace-growth`)
3. Service form and provider profile
4. Bookings, price negotiation and Paystack payments
5. Messages: chat, outbox and realtime connection status
6. Notifications and push registration
7. Account settings and deletion

Feature order inside one page:

- The page switches to the Vite entry only after all 7 features are ported.
- Until then, keep building the React page behind a dev-only entry (`index.react.html`), not served in production.
- Port each feature's source-text tests (`dashboard-improvements`, `price-*`, `chat-*` and others) to component tests in that feature's PR.

Decide about TanStack Query here, before step 4.

### Phase 6: admin

Migrate `api/_lib/admin.html` with `admin-auth.js` and `admin-journey.js`. The output goes to the protected path (Invariant 2). Port the `admin-*.test.js` tests.

### Phase 7: cleanup (destructive, separate approval)

Do this only after every page has run on React in production with no rollback needed:

- Delete the legacy JS files, `legacy-bridge.ts`, the legacy path in `build.cjs` and the vendored supabase-js.
- **Do not do this as part of any earlier phase.**

## Rollback

- Each page moves with one change: its entry is added to `vite.config.ts` and its legacy HTML is removed from the `build.cjs` set. Reverting that PR restores the legacy page, because the legacy files stay until Phase 7.
- Checkpoint branches `checkpoint/skillmate-*` already exist. Tag `pre-react` on `main` before Phase 0.
- No database or API changes, so a rollback needs no data migration.

## Risks

- **Size of `user.js`:** about 57% of all frontend JS. Phase 5 dominates effort and risk. The feature split and browser checks are the mitigation.
- **Lost tests:** text-matching tests silently stop testing anything once a file is gone. Every phase must port or replace them, so a deleted test counts as a regression.
- **TS 7.0.2:** this is the native compiler. Confirm that `@types/react` and the Vite type flow work with it in Phase 0, or pin TS 5.x for type checks.
- **CSP in dev:** helmet's CSP blocks Vite HMR if pages are served through Express. Serve the frontend from Vite in dev.
