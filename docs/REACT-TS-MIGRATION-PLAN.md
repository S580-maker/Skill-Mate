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
- Each page links one stylesheet, `src/pages/<page>/styles.css`, which `@import`s the page's CSS files in the old `<link>` order. Vite inlines the imports into one hashed file under `/react-assets/`. (Phase 4 changed this; see there.)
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

### Phase 4: auth and onboarding (done)

`login.html` (was `auth.js`) and `onboarding.html` (was `onboarding.js`) are React pages, in `src/pages/login/` and `src/pages/onboarding/`. This covers sign-in, sign-up, the recovery-link password form, email OTP, Google OAuth and the Google 2FA OTP flow.

Decisions:
- Supabase stays on the vendored, SRI-pinned SDK loaded by classic scripts (SDK, `supabase-config.js`, `api-client.js`, `supabase-client.js`) at the end of `<body>`. They run before the module entry and create `window.skillflexSupabase`. Moving to npm `@supabase/supabase-js` would change the session storage and auth timing of every page at once; it belongs with Phase 5, when the dashboard (the last page using the SDK this way) moves too, or with Phase 7.
- The pages import `auth-utils`, `ghana-universities` and `service-form-utils` from `src/lib` instead of loading their generated globals.
- The page keeps every flag of the old script (in-flight submit, redirect started, Google and restored-session OTP started, the accepted-but-unsynced session) as refs, so double submits, repeated auth events and the retry without spending the code again behave as before.
- The six-digit code screen is shared with the recovery page: `src/components/otp.tsx` holds the digit inputs (filtering, auto-advance, Backspace and arrows, paste), the resend countdown and the error shake. Sign-in submits a complete code automatically; recovery does not, as before.

Stylesheet fix (all React pages): Vite turned each page's `<link>` stylesheets into CSS chunks shared between pages and loaded them in chunk order. On onboarding the shared `user.css`/`auth.css`/`typography.css` chunk loaded after `app-refresh.css`, which changed the cascade (inputs 46 px instead of 46.8 px, the card 1–3 px higher). Earlier pages matched only because their chunk order happened to agree. Each page now links a single `src/pages/<page>/styles.css` that imports its CSS in the old order, and `tests/production-build-check.cjs` fails if a React page links more than one stylesheet.

Test changes:
- `tests/auth-access.test.js` ran slices of `auth.js` in a VM. It is replaced by `src/pages/login/LoginPage.test.tsx`, which covers the same cases on the real component (OTP inputs and auto-submit, wrong code, retry without re-verifying, resend and cooldown, elapsed-time countdown, restored session needing OTP, modes, tab keys, university list, duplicate submits, sign-up before session) plus the Google consent gate. New: `src/pages/onboarding/OnboardingPage.test.tsx`.
- `otp-session`, `password-recovery` and `auth-input-validation` test the server routes, so they stay as they are.
- `browser-mobile-smoke.cjs` injects the login and onboarding fixtures before `</body>`, and starts the Google OTP step through the fixture client's `onAuthStateChange` callback (the path a real Google return takes) instead of calling the old script's global `redirectForSession`.
- `landing-page.test.js` and `auth-utils.test.js` check the React sources and entries; `production-build-check.cjs` checks that the sign-in and onboarding forms are prerendered.

Verified:
- `test:release`, `test:auth-network`, `test:ui`, `test:landing`, `test:visual` and `tests/browser-mobile-smoke.cjs` (sign-up OTP, Google OTP gate, stale and missing Google callbacks, onboarding save) pass.
- Hands-on, in Chrome against the built Express server: tab keys, mode URLs and titles, password hint and show/hide, native validation, Google consent gate, server error path, OTP auto-submit, wrong code with shake, reset and focus, accepted code with the real SDK failing `setSession` (retry does not call `/api/auth/verify` again), back to sign in, resend countdown and a 429 with `retry-after`, recovery mismatch, onboarding without a session returns to sign-in, both pages readable without JavaScript, no duplicate ids, no page errors.
- Sign-in, sign-up, onboarding and recovery match Phase 3 screenshots pixel for pixel at 375, 768 and 1280 px, in light and dark; landing, privacy, terms and reset still match their legacy screenshots.

`auth.js`, `onboarding.js`, `auth-utils.js` and `ghana-universities.js` are no longer loaded by any page. They stay until Phase 7.

### Phase 5: student dashboard (done, awaiting merge)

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

#### Phase 5 progress

Step 1, the dashboard shell (done, not live). `src/dashboard/` holds:
- `session.ts`: the startup gate from `bootstrapStudentApp` and `loadAccountProfile`. It checks the session (3-second timeout), secures the server session (OTP-required goes to `login.html?verify=required`), reads the profile while dropping optional columns an older database lacks, marks finished email sign-ups as onboarded, and sends unfinished profiles to onboarding. Auth events clear the server session on sign-out and resync refreshed tokens.
- `Dashboard.tsx`: the startup loading screen (route skeleton from `loading-ui.js`, delayed progress panel, stored load estimate, failure screen with retry), the top bar, sidebar, account menu and mobile bar with the same markup, and hash routing (`#profile` alias, titles, `aria-current`, mobile tab mapping, focus on the section heading, scroll position kept in history state and restored on Back). Also the mobile sidebar (Escape, backdrop, focus trap, closes on navigation) and sign-out.
- `actions.tsx`: the toast and the long-action progress panel (`runAction`), ready for the feature steps.
- The sections are placeholders with their old headings until each feature moves.

(Until step 11 the React dashboard ran only from a dev-only entry, `dev/dashboard.html`.)

Verified: component tests for the session gate and the shell, `test:release`, and a layout comparison against `index.html` in Chrome at 1280 and 390 px. The shell boxes match; the only offsets are the 15 px scrollbar, which the short placeholder sections do not show.

Step 2, the marketplace (done, not live). `src/dashboard/marketplace/` holds:
- `data.ts`: the marketplace part of `loadSupabaseState` (provider directory, own services, saved services, blocks, reviews, portfolio, minimum prices, published hours) and the saved-provider write.
- `state.tsx`: search (typo and synonym tolerant, via `src/lib/smart-search.ts`, now the source of the generated `smart-search.js`), categories, filters, campus ranking, newest-first mode, and saving with rollback on failure.
- `Discover.tsx` (markup generated from `#view-home` in `index.html`), `Saved.tsx`, and `parts.tsx` (provider card, category chips and dialog, search suggestions, loading and failure states).
- The shell gained the `page-content` wrapper and the Storyset footer that `index.html` has inside `<main>`, and a context (`useDashboard`) that sections use.
- Card buttons for profiles, booking and messages show a "later step" toast until those features move. Online campus requests in the featured grid come with the requests step.

Verified: component tests (search, categories, filters, newest first, save and failed save, empty Saved), `test:release`, and in Chrome against `index.html` with the same data: search keys (arrows, Escape, suggestion pick), category dialog focus, Ctrl+K, saving, and element boxes identical at 1280 and 390 px.

Step 3a, listings and the service editor (done, not live). `src/dashboard/provider/` holds:
- `MyListings.tsx`: the `#view-provider` summary, profile card and own listings with Edit and Pause/Activate (optimistic, rolled back on failure). Ported from `renderListings`, the provider part of `renderAll` and the `#listing-list` handler in `user.js`.
- `ServiceEditor.tsx`: `service-form.js` as a component. Same two-step flow (details, then preview), schema check, private minimum price load, cover image checks and re-encode, `save_service_listing` RPC, and clean-up of replaced covers.
- The marketplace state gained `ownServices`, `putOwnService` and `refresh` (a failed reload after a saved change keeps the change).
- Not moved yet: availability hours, Edit profile, and the request and earnings figures (shown as "—").

Verified: component tests (list order, empty state, pause, failed pause, validate-preview-publish, failed save), typecheck, build and `npm test`. Not checked in a browser: the dev page needs a signed-in session.

Step 3b, the portfolio and the provider profile dialog (done, not live):
- `provider/Portfolio.tsx`: "Your portfolio" with the add dialog (type and 1 MB checks, re-encode to WebP, upload, insert, image clean-up on a failed insert) and removal (row, then image). Ported from `renderPortfolio` and the `#portfolio-form` and `#portfolio-grid` handlers in `user.js`.
- `marketplace/ProviderProfile.tsx`: `provider-profile.js` as a dialog mounted by `MarketplaceProvider`, opened from a provider card's title, cover or avatar. Services, evidence and published-hours note, education and skills, a fresh signed CV link with retry, work samples, reviews newest first. Focus returns to the opener on close.
- Data gained `ownPortfolio` (with image paths for removal) and the time zone of published hours.
- Booking, messages, offers, reports and group requests in the dialog still show the "later step" toast.

Verified: component tests (add, failed add, empty form, remove with image; profile contents, CV link, CV retry, no CV), typecheck, build and `npm test`. Not checked in a browser: the dev page needs a signed-in session.

TanStack Query (decided 2026-12-19): not adopted. Each feature keeps its data in its own React context (`MarketplaceProvider`, `BookingsProvider`, combined in `src/dashboard/providers.tsx`) with an explicit `refresh()` after saved changes. A second data layer would add a dependency without a current problem to solve; revisit if caching across pages becomes one.

Step 4a, bookings list, status changes, payments and reviews (done, not live). `src/dashboard/bookings/` holds:
- `data.ts`: `booking_directory` loading with shared locations, status mapping (`toLocalBookingStatus`/`toDatabaseStatus`), payment helpers and the booking failure messages from `user.js`.
- `state.tsx`: optimistic status changes through `accept_booking_request`, `start_booking_work` and `update_booking_status` with rollback; provider and customer unpaid cancellations (a customer's cancellation verifies a processing payment first and cancels only after Paystack confirms it failed); payment checks; reviews.
- `PaymentDialog.tsx`: server quote, `/api/payments/initialize`, Paystack inline with server amounts, webhook polling through `/api/payments/verify`.
- `BookingCard.tsx`, `MyBookings.tsx`: sent/received and filters, progress steps, review reminder and dialog. The sidebar badge and the My listings request and month figures now come from bookings.
- Still showing the "later step" toast: suggesting or answering another time, Book again, Message and price chat.

Verified: component tests (status mapping, sent/received split, accept, failed decline rollback, verify completion, review, checkout amounts, processing payment not cancelled), typecheck, build and `npm test`.

Step 4b, booking requests and time suggestions (done, not live):
- `bookings/BookingRequest.tsx`: the booking dialog as a provider any section can open (`useBookingRequest().openBooking`, `rebook`). Service switch, price summary, agreed-price review and confirmation, published-hours slots through `available_provider_slots` or a free time, location choices by delivery method, notes, an optimistic pending card, the idempotent insert (or `create_booking_from_price_agreement`), duplicate handling, and reopening the draft with Retry on failure.
- `bookings/journey.ts`: the tab drafts, request ids and fixed-name journey events from `journey-state.js`.
- Suggest another time (`propose_booking_appointment`) and the customer's answer (`respond_booking_appointment`, optimistic with rollback).
- Request booking on provider cards and in the profile dialog, and Book again, now open the dialog. Quote requests and "Negotiate in chat" wait for the messages step (`RequestHooks.discuss`).

Verified: component tests (request with stable insert, past time refused, failed send keeps the draft with Retry, published slots, suggest and accept a time), typecheck, build and `npm test`.

Step 5a, messages (done, not live). `src/dashboard/messages/` holds:
- `data.ts`: conversations from `conversation_directory`, first pages through `get_conversation_message_pages` (falling back to one query per chat), older pages, the legacy columns fallback, reply linking, and drafts, the outbox and hidden messages in browser storage (legacy `skillmate-` keys are migrated).
- `state.tsx`: idempotent sends through the saved outbox (Retry, retry on load and on reconnect, duplicate-key check), delivery and read receipts, a live channel for the open chat only (messages, presence, typing) with backoff and fallback polling, older pages, `openWith` and `startWith` (`start_conversation`), the unread badge.
- `Messages.tsx`: list with search, thread with date rows, grouping, replies, ticks, emoji, context menu (Reply, Copy, Delete for me), long press, new-messages jump.
- Message on cards, in the profile dialog and on booking cards opens the chat.
- Not moved yet: the price panel and offer cards in chat (step 5b), Report.

Verified: component tests (list and unread, read receipts, reply send and draft, failed send kept for Retry, outbox restore on load, Delete for me, opening from a card), typecheck, build and `npm test`.

Step 5b, price negotiation (done, not live). `src/dashboard/negotiation/` holds:
- `state.tsx`: negotiations and offers (with the missing-schema rule from `user.js`), `create_price_negotiation`, `decide_price_offer` (accept, reject, counter; stale offers are reloaded and explained), "Discuss price" and quote requests (`start_conversation` plus a negotiation and a first message).
- `ChatPrice.tsx`: the chat's price panel (service choice, status, Propose Price or Negotiate New Order, Continue to Booking with the agreement), offer cards with Accept/Reject/Counter in the timeline, and the offer dialog (two-decimal check).
- Make an offer and Discuss price in the profile dialog, quote requests and "Negotiate in chat" in the booking dialog, and Open price chat on booking cards now work.

Verified: component tests (proposal, decimal check, accept to agreed booking, counter, fixed price), typecheck, build and `npm test`.

Step 6, earnings and payouts (done, not live). `src/dashboard/earnings/` holds:
- `data.ts`: the `/api/payouts` client (GET state; POST `banks`, `recipient`, `withdraw`, `check`), the withdrawal retry intent in browser storage (same key and reconcile rule as `user.js`: one idempotency key per destination and amount, kept until the server reports a final status), and the status, ledger and balance labels.
- `Earnings.tsx`: booking results, total and available balance, wallet metrics, Withdraw form (amount checked against the available balance before any request), payout destinations with the bank list filtered by destination type, withdrawal history with Check status, the transaction ledger, completed jobs, and CSV export. The wallet reloads each time Earnings opens, as before.
- `useChatActions` moved out of `MyBookings` so earnings cards share Message and Open price chat.

Verified: component tests (totals and lists, transfers disabled, bank filter and label, retry key reused after a non-final failure and cleared on success, over-balance refused, Withdraw without a destination, saving a destination, Check status), typecheck, build, `npm test` and the full Vitest suite. Not checked in a browser: the dev page needs a signed-in session and Paystack transfer keys.

Step 7, profile and settings (done, not live):
- `src/dashboard/settings/`: profile details with photo and CV (a failed save removes the new uploads and restores the previous CV), password, notification preferences, browser push, the seller entry, account closure and the "Add your student details" reminder.
- `src/dashboard/account/`: private details (student ID, location, open verification request) and the dialogs any section can open: Edit profile, campus verification, safety tips, Report and blocked students. Report works from the provider profile, the chat menu and the safety tips.
- `src/dashboard/provider/Availability.tsx`: weekly hours, time zone, appointment length and days off.
- The shell keeps the profile in state (`updateProfile`), so a save shows everywhere without reloading the marketplace from scratch.
- `src/lib/theme.ts` (and the generated `theme.js`) now handles theme toggles with one delegated click listener, because React renders the toggle after page load.
- Differences from `user.js`: when a report is saved but the block fails, the dialog closes and says so, instead of asking for the report again. Edit profile does not open until the private details have loaded, because saving writes all of them.

Verified: component tests (save, failed save with CV rollback, CV replacement order, password, notifications, account closure, reminder and editor, campus change, verification cleanup, hours, report, block and unblock), typecheck, build, `npm test`, the full Vitest suite, `test:build`, `test:landing` and `test:ui`. Not checked in a browser: the dev page needs a signed-in session.

Step 8, requests and activity (done, not live):
- `src/dashboard/requests/`: the campus request board (filters, Refresh, Load more), Post a request, Offer to help, Report, Close (rolled back on failure) and Message student. A failed refresh keeps the last board.
- Discover shows up to two online requests after the services, and "Post what you need" opens the post dialog.
- `src/dashboard/activity/Activity.tsx`: My activity. Discover's activity card uses the same counts, so bookings and messages are no longer fixed at 0.

Verified: component tests (board filters, post and failed post, reply, duplicate report, close and rollback, messaging a responder, load failure and paging, featured requests, activity counts), typecheck, build, `npm test`, the full Vitest suite and `test:build`. Not checked in a browser: the dev page needs a signed-in session.

Step 9, support, notifications, groups and a signed-in browser check (done, not live):
- `src/dashboard/support/`: common questions, support tickets (an uploaded screenshot is deleted when the ticket fails) and contact links.
- `src/dashboard/notifications/`: the bell badge (refreshed each minute and when the tab returns) and the dialog: open the booking, chat or board, mark as read and delete by button or swipe, with rollback.
- `src/dashboard/groups/`: "Book with friends": join, leave and start a group.
- `npm run test:dashboard` (`tests/react-dashboard-browser-check.cjs`): builds the dev entry, serves it with the production CSP and drives it signed in, in headless Chrome. The real Supabase SDK talks to an in-memory server (`tests/support/fake-supabase.cjs`), so database rules, Paystack, push delivery and realtime are not covered.
- Fixed by that check: My bookings and Messages were invisible, because each wrapped itself in a second `.view` section that the CSS hides.

Step 10, saved search (done, not live): Discover restores the search, category and filters after a reload (`src/dashboard/marketplace/discovery.ts`, same storage as `journey-state.js`) and records the `discover` and `search` journey events. The filter fields are controlled, so "View all" also shows in Sort by.

Dashboard redesign (branch `dashboard-redesign`, not live): `src/dashboard/redesign.css` holds the new look. `src/dashboard/styles.css` puts the shared stylesheets in the `base` cascade layer, so `redesign.css` overrides them and `index.html` is unaffected. Plain white cards on a cool page, navy for actions; a cover without a photo shows its category icon on a tint from `categoryPaper()`.

Step 11, the switch (done on `react-migration-phase-5`; live once merged to `main` and deployed):
- `index.html` loads `src/dashboard/main.tsx`; its loading screen is prerendered. `dev/dashboard.html` is gone: use `npm run dev:web` and open `/index.html`.
- Closed on the way: bookings refresh every 30 seconds and when the tab returns, `index.html#profile` opens the profile editor, and "Upcoming bookings" opens the Upcoming filter.
- `test:dashboard` now drives the built `index.html` and is part of `test:release`. It gained booking retry and drafts, keyboard and touch navigation, and contrast and control names on every section.
- Removed with the page they tested: `journey-browser-check`, `modernization-journey-check`, `navigation-focus-check`, `illustrations-browser-checks` and `polish-layout-checks`. `browser-mobile-smoke` keeps the account pages. The Storyset empty-state art did not move to React.
- `user.js` and its helpers are no longer loaded, but stay with their unit tests until Phase 7, so reverting the switch commit restores the old page.

Still to check with a real account before merging to `main`: sign-in, a booking, a Paystack payment, live chat and push notifications.

Chat price offers (branch `chat-price-offers`): `src/dashboard/negotiation/` shows one price line above the chat ("GH₵100 · Negotiate"), one card per price round, and bottom sheets for an offer, a counteroffer and an itemised quote. The + button beside the message box lists only the actions that apply.
- It uses the existing `price_negotiations` and `price_offers` tables and functions. A quote is an offer whose note lists items (`quote.ts`); the offer amount is always the price.
- Offers refresh through a `price` broadcast on the chat's private channel, and every 15 seconds while the chat is open.
- **Deploy `supabase/migrations/20261222130000_agreed_price_updates_waiting_booking.sql` with it.** An agreed price then updates the one booking request still waiting for the provider. Accepted, paid and group bookings never change. Without it, an agreed price applies only to a new booking.

### Phase 6: admin (done on `react-migration-phase-6`, awaiting merge)

- `admin.html` loads `src/admin/main.tsx`. `scripts/build-react.cjs` writes it to `dist/api/_lib/admin.html` only, so the server still sends it after checking the session, the email code and the role. `test:build` fails if it reaches `dist/public`. The source copy `api/_lib/admin.html` is gone.
- `src/admin/`: `AdminApp.tsx` (access gate, menu, search, export), `sections.tsx`, `dialogs.tsx` and `data.ts` (queries and rules). Only the gate is prerendered, never data.
- Fixed on the way: Approve could be pressed while a rejection was saving; a photo that could not be deleted was not reported when the refresh failed too; the selected section, the drawer's close button on desktop and dark alerts.
- In development, Vite serves `/admin.html` without the server gate; the page's own role check and row-level security still apply.
- `admin-auth.js`, `admin-journey.js` and `script.js` are no longer loaded and stay with their unit tests until Phase 7.

### Phase 7: cleanup (destructive, separate approval)

Early cleanup (approved 2026-12-15): files no page loads anymore were deleted on the Phase 5 branch: `auth.js`, `onboarding.js`, `forgot-password.js`, `reset.js`, `landing.js`, `landing.css`, `landing-gold.css`, `landing-motion.js`, `landing-motion.css`, `aurora.js`, `aurora.css`, `journey.css`, `booking-ui.js` (never loaded; `user.js` has its own copy), and the generated `auth-utils.js`, `ghana-universities.js` and `booking-policy.js` (removed from `scripts/build-legacy-lib.cjs`; their TypeScript sources stay). Tests that read them now use `src/lib` or were moved to Vitest. Everything `index.html` and `admin.html` load stays until those pages move.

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
