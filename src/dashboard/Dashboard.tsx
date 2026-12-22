// The student dashboard shell: startup gate, navigation, sections and toasts.
// Ported from user.js (showPage, the sidebar and mobile navigation, the
// startup loading screen and bootstrapStudentApp). index.html loads it.
import { useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, createContext, useContext, type ComponentType } from "react";
import { ActionsProvider, remainingText, useActions } from "./actions";
import { BellIcon, MenuIcon, mobileIcons, sideIcons } from "./icons";
import { mobileTab, pageTitles, toPage, type Page } from "./pages";
import { bootDashboard, type BootResult, type DashboardEnvironment, type Phase, type StudentProfile } from "./session";

type LoadingUi = {
  pageMarkup(route: string): string;
  markup?(options: { variant?: string; count?: number; label?: string }): string;
  showError(target: Element, options: Record<string, unknown>): void;
};
export type ShellWindow = DashboardEnvironment & { skillflexLoading?: LoadingUi };

const DASHBOARD_LOAD_ESTIMATE_KEY = "skillmate-dashboard-load-estimate-ms";
const STARTUP_STUCK_MS = 45000;
const DESKTOP_SIDEBAR = "(min-width:1101px)";

export { initialsFor } from "./initials";
import { initialsFor } from "./initials";

// ---------- Startup ----------

type Startup = { state: "loading" } | { state: "failed"; message: string } | { state: "ready"; profile: StudentProfile };

function readEstimate(): number {
  if (typeof window === "undefined") return 15000; // Prerendering at build time.
  try {
    const previous = Number(localStorage.getItem(DASHBOARD_LOAD_ESTIMATE_KEY));
    if (Number.isFinite(previous) && previous >= 1000 && previous <= 120000) return previous;
  } catch (error) {
    console.warn("Could not read the dashboard loading-time estimate.", error);
  }
  return 15000;
}

function saveEstimate(duration: number) {
  try {
    const previous = Number(localStorage.getItem(DASHBOARD_LOAD_ESTIMATE_KEY));
    const estimate = Number.isFinite(previous) && previous >= 1000 && previous <= 120000
      ? Math.round(previous * 0.7 + duration * 0.3)
      : Math.round(duration);
    localStorage.setItem(DASHBOARD_LOAD_ESTIMATE_KEY, String(Math.max(1000, Math.min(120000, estimate))));
  } catch (error) {
    console.warn("Could not save the dashboard loading-time estimate.", error);
  }
}

const initialPhase: Phase = { progress: 10, label: "Getting your dashboard ready…" };
function useStartup(env: ShellWindow): [Startup, Phase] {
  const [startup, setStartup] = useState<Startup>({ state: "loading" });
  const [phase, setPhase] = useState<Phase>(initialPhase);
  useEffect(() => {
    let settled = false;
    const startedAt = performance.now();
    const fail = (message: string) => { if (!settled) { settled = true; setStartup({ state: "failed", message }); } };
    // A hung request must never leave the startup skeleton on screen forever.
    const stuck = window.setTimeout(() => fail("This is taking longer than expected. Check your connection and try again."), STARTUP_STUCK_MS);
    bootDashboard(env, next => { if (!settled) setPhase(next); }).then((result: BootResult) => {
      window.clearTimeout(stuck);
      if (settled) return;
      if (result.kind === "redirect") { settled = true; env.location.replace(result.to); return; }
      settled = true;
      saveEstimate(performance.now() - startedAt);
      setStartup({ state: "ready", profile: result.profile });
    }, (error: Error) => {
      window.clearTimeout(stuck);
      console.error("Could not initialize the Skill Flex student dashboard.", error);
      if (error?.message === "SESSION_CHECK_TIMEOUT") { settled = true; env.location.replace("login.html"); return; }
      fail("Check your connection and try again. Your data is safe.");
    });
    return () => { settled = true; window.clearTimeout(stuck); };
  }, [env]);
  return [startup, phase];
}

function StartupStatus({ startup, phase, loadingUi, page }: { startup: Startup; phase: Phase; loadingUi?: LoadingUi; page: string }) {
  const [long, setLong] = useState(false);
  const [now, setNow] = useState(0);
  const startedAt = useRef(performance.now());
  const estimate = useRef(readEstimate());
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (startup.state !== "loading") return;
    let interval: number | undefined;
    const timer = window.setTimeout(() => {
      setLong(true);
      setNow(performance.now());
      interval = window.setInterval(() => setNow(performance.now()), 1000);
    }, 10000);
    return () => { window.clearTimeout(timer); window.clearInterval(interval); };
  }, [startup.state]);
  useEffect(() => {
    if (startup.state !== "failed" || !failure.current) return;
    loadingUi?.showError(failure.current, {
      title: "We couldn’t load your account", message: startup.message,
      linkHref: "login.html", linkLabel: "Return to sign in", page: true, focus: true,
      onRetry: () => window.location.reload(),
    });
  }, [startup, loadingUi]);
  if (startup.state === "ready") return null;
  const elapsed = Math.max(0, now - startedAt.current);
  const progress = Math.min(95, Math.max(phase.progress, Math.round(10 + (elapsed / estimate.current) * 85)));
  const remaining = Math.max(0, Math.ceil((estimate.current - elapsed) / 1000));
  const loading = startup.state === "loading";
  return (
    <div className="auth-screen" id="app-auth-status" role="status" aria-live="polite">
      <section className="dashboard-loading-skeleton" id="dashboard-loading-skeleton" hidden={!loading}
        aria-busy={loading || undefined} aria-label={loading ? "Loading your Skill Flex workspace" : undefined}
        data-skeleton-route={page}
        dangerouslySetInnerHTML={{ __html: loadingUi ? `<div class="sk-contents" aria-hidden="true">${loadingUi.pageMarkup(page)}</div>` : "" }} />
      <section className="dashboard-loading-progress" id="dashboard-loading-progress" hidden={!loading || !long}>
        <strong id="dashboard-loading-label">{phase.label}</strong>
        <progress id="dashboard-loading-bar" max={100} value={long ? progress : 10} aria-label="Dashboard loading progress"></progress>
        <span><span id="dashboard-loading-elapsed">{long ? Math.floor(elapsed / 1000) : 10} seconds elapsed</span><span id="dashboard-loading-remaining">{long ? remainingText(remaining) : remainingText(-1)}</span></span>
      </section>
      {startup.state === "failed" && <div className="startup-failure" ref={failure}></div>}
    </div>
  );
}

// ---------- Navigation ----------

function historyState(): Record<string, unknown> {
  const current = window.history.state;
  return current && typeof current === "object" && !Array.isArray(current) ? current : {};
}

function saveScroll() {
  window.history.replaceState({ ...historyState(), skillflexPage: window.location.hash.slice(1) || "home", skillflexScrollY: window.scrollY }, "");
}

export type Navigate = (page: string, options?: { focusHeading?: boolean }) => void;

// The current section follows the URL hash. Each section keeps its own scroll
// position in history, so Back returns to where the student was.
function useRoute(onChange: (page: Page) => void): [Page, Navigate] {
  const [page, setPage] = useState<Page>(() => toPage(window.location.hash) || "home");
  const pending = useRef<{ focusHeading?: boolean; restoreScroll?: number } | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  const show = useCallback((target: Page, options: { focusHeading?: boolean; restoreScroll?: number }) => {
    pending.current = options;
    setPage(target);
    changed.current(target);
  }, []);

  const navigate: Navigate = useCallback((name, options = {}) => {
    const target = toPage(name);
    if (!target) return;
    if (window.location.hash !== `#${target}`) {
      saveScroll();
      window.history.pushState({ ...historyState(), skillflexPage: target, skillflexScrollY: 0 }, "", `${window.location.pathname}${window.location.search}#${target}`);
    }
    show(target, options);
  }, [show]);

  useEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    let saveTimer: number | undefined;
    const onScroll = () => { window.clearTimeout(saveTimer); saveTimer = window.setTimeout(saveScroll, 120); };
    const onPop = (event: PopStateEvent) => {
      const target = toPage(window.location.hash);
      if (!target) return;
      const restore = (event.state as { skillflexScrollY?: unknown } | null)?.skillflexScrollY;
      show(target, { restoreScroll: Number.isFinite(restore) ? restore as number : 0 });
    };
    const onHash = () => { const target = toPage(window.location.hash); if (target) setPage(current => { if (current !== target) { pending.current = {}; changed.current(target); } return target; }); };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.clearTimeout(saveTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onHash);
    };
  }, [show]);

  // After the section renders: title, focus and scroll.
  useLayoutEffect(() => {
    document.title = `${pageTitles[page]} | Skill Flex`;
    const options = pending.current;
    if (!options) return;
    pending.current = null;
    if (options.focusHeading) {
      const view = document.querySelector<HTMLElement>(`[data-view="${page}"]`);
      const heading = view?.querySelector<HTMLElement>("h1, h2");
      const destination = heading?.getClientRects().length ? heading : view;
      if (destination) {
        if (destination === view) destination.setAttribute("aria-label", pageTitles[page]);
        destination.tabIndex = -1;
        destination.focus({ preventScroll: true });
      }
    }
    // Section switches and history restores jump instantly; a smooth scroll left running would override a restore.
    window.scrollTo({ top: Math.max(0, options.restoreScroll ?? 0), behavior: "instant" });
  }, [page]);

  return [page, navigate];
}

// The mobile tab bar hides while scrolling down and returns when scrolling up.
function useMobileNavVisibility(sidebarOpen: boolean) {
  const [hidden, setHidden] = useState(false);
  const forced = useRef(sidebarOpen);
  forced.current = sidebarOpen;
  useEffect(() => {
    let anchor = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (window.innerWidth > 768 || frame) return;
      frame = requestAnimationFrame(() => {
        const y = window.scrollY;
        const nav = document.querySelector(".mobile-nav");
        const forceVisible = y < 72
          || document.body.classList.contains("mobile-keyboard-open")
          || forced.current
          || Boolean(document.querySelector("dialog[open]"))
          || Boolean(nav?.contains(document.activeElement) && document.activeElement?.matches(":focus-visible"));
        if (forceVisible) { setHidden(false); anchor = y; }
        else if (y - anchor > 8) { setHidden(true); anchor = y; }
        else if (anchor - y > 20) { setHidden(false); anchor = y; }
        frame = 0;
      });
    };
    const onResize = () => { if (window.innerWidth > 768) setHidden(false); };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onResize); };
  }, []);
  return hidden;
}

// iPhones lay their keyboard over the page instead of shrinking it. This tells
// the styles how much is really visible, so an open chat and the bottom sheets
// end above the keyboard. Ported from syncChatVisualViewport in user.js.
const TEXT_ENTRY = 'textarea, input:not([type="button"], [type="submit"], [type="checkbox"], [type="radio"], [type="file"])';
function useVisibleArea() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    const sync = () => {
      const phone = window.innerWidth <= 768;
      const covered = phone ? Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height) : 0;
      root.style.setProperty("--chat-visual-height", `${Math.round(viewport.height)}px`);
      root.style.setProperty("--chat-visual-top", `${Math.round(viewport.offsetTop)}px`);
      root.style.setProperty("--mobile-nav-viewport-bottom", `${Math.round(covered)}px`);
      document.body.classList.toggle("mobile-keyboard-open", phone && Boolean(document.activeElement?.matches(TEXT_ENTRY))
        && (window.innerHeight - viewport.height > 120 || window.screen.height - viewport.height > 220));
    };
    // The next field is focused only after focusout.
    const afterBlur = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(sync); };
    sync();
    window.addEventListener("resize", sync);
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", afterBlur);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", sync);
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", afterBlur);
      for (const name of ["--chat-visual-height", "--chat-visual-top", "--mobile-nav-viewport-bottom"]) root.style.removeProperty(name);
      document.body.classList.remove("mobile-keyboard-open");
    };
  }, []);
}

// Places the marker under the open section's link; CSS slides it there. A badge
// or font that changes a link's width moves it too.
function useNavMarker(nav: React.RefObject<HTMLElement | null>, page: Page) {
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    const place = () => {
      const link = element.querySelector<HTMLElement>(".nav-link.active");
      if (link) element.style.setProperty("--marker-x", `${link.offsetLeft}px`);
      element.style.setProperty("--marker-w", String(link?.offsetWidth ?? 0));
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    element.querySelectorAll(".nav-link").forEach(link => observer.observe(link));
    return () => observer.disconnect();
  }, [nav, page]);
}

function useBodyClass(name: string, on: boolean) {
  useLayoutEffect(() => {
    document.body.classList.toggle(name, on);
    return () => document.body.classList.remove(name);
  }, [name, on]);
}

// ---------- Shell ----------

// What a section needs from the shell: the student, the page's window
// (Supabase client and helpers), and navigation.
// setCount updates a navigation badge (open bookings, unread messages).
export type DashboardContextValue = { profile: StudentProfile; env: ShellWindow; page: Page; navigate: Navigate; setCount(key: keyof Counts, value: number): void;
  // Applies saved profile changes everywhere and returns the new profile.
  updateProfile(patch: Partial<StudentProfile>): StudentProfile;
  // The account feature supplies the campus verification dialog and status to the menu.
  setVerification(verification: Verification): void;
  // The notifications feature supplies the bell.
  setBell(bell: Bell): void };
export type Bell = { count: number; ringing: boolean; open(): void };
export type Verification = { waiting: boolean; open(): void };
const DashboardContext = createContext<DashboardContextValue | null>(null);
export function useDashboard(): DashboardContextValue {
  const value = useContext(DashboardContext);
  if (!value) throw new Error("useDashboard must be used inside the dashboard shell.");
  return value;
}
export type SectionWrapper = ComponentType<{ children: ReactNode }>;
const Passthrough: SectionWrapper = ({ children }) => <>{children}</>;

const sideLinks: [Page, string][] = [["home", "Discover"], ["bookings", "My bookings"], ["messages", "Messages"], ["saved", "Saved"], ["provider", "My listings"], ["activity", "My activity"]];
const menuLinks: [Page, string][] = [["requests", "Campus requests"], ["earnings", "Estimated earnings"]];
const bottomLinks: [Page, string][] = [["profile-settings", "Profile & settings"], ["help-support", "Help & support"]];
const mobileLinks: [Page, string][] = [["home", "Discover"], ["bookings", "Bookings"], ["messages", "Messages"], ["profile-settings", "Profile"]];

export type Counts = { bookings: number; messages: number };

function Avatar({ profile }: { profile: StudentProfile }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [profile.avatarUrl]);
  const initials = initialsFor(profile.name);
  return (
    <div className="profile-avatar">
      {profile.avatarUrl && !failed
        ? <img src={profile.avatarUrl} alt="" width={48} height={48} loading="lazy" decoding="async" onError={() => setFailed(true)} />
        : initials}
    </div>
  );
}

function Shell({ profile: loadedProfile, env, sections, wrapper: Wrapper = Passthrough }: { profile: StudentProfile; env: ShellWindow; sections: Partial<Record<Page, ReactNode>>; wrapper?: SectionWrapper }) {
  const { run } = useActions();
  const [profile, setProfile] = useState(loadedProfile);
  const latestProfile = useRef(loadedProfile);
  const updateProfile = useCallback((patch: Partial<StudentProfile>) => {
    latestProfile.current = { ...latestProfile.current, ...patch };
    setProfile(latestProfile.current);
    return latestProfile.current;
  }, []);
  const [verification, setVerification] = useState<Verification>();
  const [bell, setBell] = useState<Bell>();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [counts, setCounts] = useState<Counts>({ bookings: 0, messages: 0 });
  const setCount = useCallback((key: keyof Counts, value: number) => setCounts(current => current[key] === value ? current : { ...current, [key]: value }), []);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLDivElement>(null);
  const account = useRef<HTMLDetailsElement>(null);

  const closeSidebar = useCallback((restoreFocus = false) => {
    setSidebarOpen(false);
    if (restoreFocus) menuToggle.current?.focus();
  }, []);

  const [page, navigate] = useRoute(() => {
    document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach(dialog => dialog.close());
    setAccountOpen(false);
    closeSidebar(Boolean(sidebar.current?.classList.contains("open") && sidebar.current.contains(document.activeElement)));
  });
  const mobileNavHidden = useMobileNavVisibility(sidebarOpen);
  useVisibleArea();
  const sideNav = useRef<HTMLElement>(null);
  useNavMarker(sideNav, page);
  const context = useMemo<DashboardContextValue>(() => ({ profile, env, page, navigate, setCount, updateProfile, setVerification, setBell }), [profile, env, page, navigate, setCount, updateProfile]);
  useBodyClass("sidebar-open", sidebarOpen);

  useEffect(() => {
    const desktop = window.matchMedia(DESKTOP_SIDEBAR);
    const onDesktop = (event: MediaQueryListEvent) => { if (event.matches) closeSidebar(); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (account.current?.open) { setAccountOpen(false); account.current.querySelector("summary")?.focus(); }
      if (sidebar.current?.classList.contains("open")) closeSidebar(true);
    };
    const onClick = (event: Event) => { if (!(event.target as Element | null)?.closest?.(".account-menu")) setAccountOpen(false); };
    desktop.addEventListener("change", onDesktop);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      desktop.removeEventListener("change", onDesktop);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [closeSidebar]);

  useEffect(() => { if (sidebarOpen) sidebar.current?.querySelector<HTMLElement>(".side-nav .nav-link")?.focus(); }, [sidebarOpen]);

  // Keeps Tab inside the open mobile sidebar.
  function trapFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || !sidebarOpen || !sidebar.current) return;
    const focusable = [...sidebar.current.querySelectorAll<HTMLElement>("a,button,summary")].filter(node => {
      const closedDetails = node.closest("details:not([open])");
      return !node.hidden && !(node as HTMLButtonElement).disabled && node.getClientRects().length
        && (!closedDetails || node === closedDetails.querySelector("summary"));
    });
    if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1)?.focus(); }
    else if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0]?.focus(); }
  }

  const go = (target: Page) => (event: MouseEvent) => { event.preventDefault(); navigate(target, { focusHeading: true }); };
  const navLink = ([target, label]: [Page, string], extra?: ReactNode) => (
    <a key={target} className={page === target ? "nav-link active" : "nav-link"} href={`#${target}`} data-page={target}
      aria-current={page === target ? "page" : undefined} onClick={go(target)}>{sideIcons[target]}<span>{label}</span>{extra}</a>
  );
  const verified = profile.verified;
  const verificationTitle = verified ? "Campus verified" : "Verify to earn a campus badge";
  const tab = mobileTab(page);

  return (
    <>
      <div className="app-shell" id="app-shell">
        <header className="topbar marketplace-header">
          <a className="brand" href="#home" data-page-link="home" aria-label="Skill Flex home" onClick={go("home")}>
            <span className="brand-name">Skill Flex</span>
          </a>
          <button ref={menuToggle} className="icon-button menu-toggle" id="menu-toggle" type="button" aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={sidebarOpen} aria-controls="sidebar" onClick={() => setSidebarOpen(open => !open)}><MenuIcon /></button>
          <div ref={sidebar} className={sidebarOpen ? "sidebar open" : "sidebar"} id="sidebar" onKeyDown={trapFocus}>
            <nav ref={sideNav} className="side-nav" aria-label="Student navigation">
              {sideLinks.map(link => navLink(link,
                link[0] === "bookings" ? <span className="nav-count" id="booking-count">{counts.bookings}</span>
                  : link[0] === "messages" ? <span className={counts.messages > 0 ? "nav-count nav-count-soft has-unread" : "nav-count nav-count-soft"} id="message-count">{counts.messages}</span>
                    : link[0] === "provider" ? <span className="nav-dot"></span> : undefined))}
            </nav>
            <details ref={account} className="account-menu" open={accountOpen} onToggle={event => setAccountOpen(event.currentTarget.open)}>
              <summary aria-label="More account options">More <span aria-hidden="true">{"⌄"}</span></summary>
              <div className="account-menu-content">
                <div className={verified ? "campus-card campus-verified" : "campus-card campus-unverified"}>
                  <span className="campus-icon">UG</span>
                  <span><small>{profile.course || "STUDENT ACCOUNT"}</small><strong>{profile.university || "University not set"}</strong></span>
                  <button className="verified-mark" id="verification-open" type="button" title={verificationTitle} aria-label={verificationTitle} onClick={() => verification?.open()}>{verified ? "✓" : "!"}</button>
                </div>
                {menuLinks.map(link => navLink(link))}
                <div className="sidebar-bottom">
                  <button className="trust-mini verification-cta" id="verification-cta" type="button" aria-label="Verify to earn a campus badge" hidden={verified} onClick={() => verification?.open()}>
                    <span className="trust-mini-icon" aria-hidden="true">✓</span><span><strong>Your campus, your community</strong><small>{verification?.waiting ? "Verification is waiting for review" : "Verify to earn a campus badge"}</small></span>
                  </button>
                  {bottomLinks.map(link => navLink(link))}
                  <button className="signout-button" id="signout-button" type="button"
                    onClick={() => { void run(async () => { await env.skillflexSignOut?.(); }, "Could not sign out."); }}>Sign out</button>
                  <a className="admin-link" id="admin-link" href="admin.html" hidden={!profile.isAdmin}>Admin dashboard</a>
                  <div className="profile">
                    <Avatar profile={profile} />
                    <span className="profile-copy"><strong>{profile.name}</strong><small>Student · University of Ghana</small></span>
                    <button className="icon-button" id="profile-menu" type="button" aria-label="Edit profile" onClick={() => navigate("profile-settings", { focusHeading: true })}>⋯</button>
                  </div>
                </div>
              </div>
            </details>
          </div>
          <div className="breadcrumbs" hidden><strong id="breadcrumb-title">{pageTitles[page]}</strong></div>
          <div className="topbar-actions">
            <button className={bell?.ringing ? "icon-button notification-button is-ringing" : "icon-button notification-button"} id="notifications-button" aria-haspopup="dialog" aria-controls="notifications-modal" type="button" aria-label={bell?.count ? `Notifications, ${bell.count} unread` : "Notifications"} onClick={() => bell?.open()}><BellIcon />
              <span className="notification-count" aria-hidden="true" hidden={!bell?.count}>{(bell?.count ?? 0) > 99 ? "99+" : bell?.count}</span></button>
            <a className="student-profile-link" id="student-profile-link" href="#profile-settings" data-page-link="profile-settings" aria-label="Open your profile" onClick={go("profile-settings")}>{initialsFor(profile.name)}</a>
          </div>
        </header>
        <button className="sidebar-backdrop" id="sidebar-backdrop" type="button" aria-label="Close navigation" hidden={!sidebarOpen} onClick={() => closeSidebar(true)}></button>
        <main id="main-content" tabIndex={-1} className="main-content">
          <DashboardContext.Provider value={context}>
            <div className="page-content">
              <Wrapper>
                {(Object.keys(pageTitles) as Page[]).map(view => (
                  <section key={view} className={view === page ? "view active-view" : "view"} id={`view-${view}`} data-view={view}>
                    {sections[view] ?? <PendingSection page={view} />}
                  </section>
                ))}
              </Wrapper>
            </div>
          </DashboardContext.Provider>
        </main>
      </div>
      <nav className={mobileNavHidden ? "mobile-nav is-hidden" : "mobile-nav"} aria-label="Main navigation">
        {mobileLinks.map(([target, label]) => (
          <a key={target} href={`#${target}`} data-page-link={target} aria-current={tab === target ? "page" : undefined} onClick={go(target)}>
            {mobileIcons[target]}<span>{label}</span>
            {target === "messages" && <span className="mobile-unread" id="mobile-message-count" hidden={counts.messages === 0}>{counts.messages > 99 ? "99+" : counts.messages}</span>}
          </a>
        ))}
      </nav>
    </>
  );
}

// Placeholder for a section whose feature has not moved yet (dev entry only).
function PendingSection({ page }: { page: Page }) {
  return (
    <div className="page-heading">
      <div><h1>{pageTitles[page]}</h1><p>This section still runs on the current dashboard. It moves here in a later step.</p></div>
    </div>
  );
}

// The loading screen alone, prerendered into index.html so it shows before
// JavaScript runs; loading-ui.js then fills in the skeleton.
export function DashboardStartup() {
  return <StartupStatus startup={{ state: "loading" }} phase={initialPhase} page="home" />;
}

export function Dashboard({ window: environment, sections = {}, wrapper }: { window?: ShellWindow; sections?: Partial<Record<Page, ReactNode>>; wrapper?: SectionWrapper }) {
  const env = useRef(environment ?? (window as unknown as ShellWindow)).current;
  const [startup, phase] = useStartup(env);
  useBodyClass("app-auth-pending", startup.state !== "ready");
  return (
    <ActionsProvider>
      <StartupStatus startup={startup} phase={phase} loadingUi={env.skillflexLoading} page={toPage(window.location.hash) || "home"} />
      {startup.state === "ready" && <Shell profile={startup.profile} env={env} sections={sections} wrapper={wrapper} />}
    </ActionsProvider>
  );
}
