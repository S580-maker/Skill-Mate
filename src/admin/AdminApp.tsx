// The administrator dashboard: the access gate, then the shell and its sections.
// The server only sends this page to a verified administrator (server.js,
// api/admin.js); the checks here repeat that and keep the session in step.
// Ported from protectAdminDashboard in admin-auth.js and from script.js.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { encode } from "../lib/csv-utils";
import { AdminContext, type AdminValue, type AdminWindow, type History, type LoadingUi, type ModerationTarget, type Tickets } from "./context";
import {
  attentionCounts, errorMessage, initials, loadModerationHistory, loadOverview, loadTickets as fetchTickets, moderationError, ticketsError, withTimeout,
  type AdminClient, type AdminProfile, type Overview, type Verification,
} from "./data";
import { ModerationDialog, NotificationsDialog, VerificationDialog } from "./dialogs";
import { AnalyticsSection, AttentionSection, BookingsSection, DemandSection, Icon, OverviewSection, SafetySection, ServicesSection, StatusSection, SupportSection, VerificationSection } from "./sections";

const SIGN_IN = "login.html?next=admin";
type Gate = { message: string; action?: "login" | "reload" };

function AdminGate({ gate, open = false, loadingUi }: { gate: Gate; open?: boolean; loadingUi?: LoadingUi }) {
  const skeleton = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { loadingUi?.mountAdmin?.(skeleton.current); }, [loadingUi]);
  const failed = Boolean(gate.action);
  return (
    <div className={failed ? "auth-screen auth-screen--skeleton is-error" : "auth-screen auth-screen--skeleton"} id="admin-auth-gate" aria-busy={!failed && !open || undefined} hidden={open}>
      <div className="sk-admin-skeleton" id="admin-skeleton" aria-hidden="true" ref={skeleton}></div>
      <p className="sk-admin-status" id="admin-auth-status" role="status">{gate.message}
        {gate.action === "login" && <a href={SIGN_IN}>Sign in as an administrator</a>}
        {gate.action === "reload" && <button type="button" onClick={() => window.location.reload()}>Try again</button>}</p>
    </div>
  );
}
// Prerendered into admin.html: the gate alone, never any data.
export function AdminStartup() { return <AdminGate gate={{ message: "Checking administrator access…" }} />; }

export function AdminApp({ window: env }: { window: AdminWindow }) {
  const client = env.skillflexSupabase ?? null;
  const [gate, setGate] = useState<Gate>({ message: "Checking administrator access…" });
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [tickets, setTickets] = useState<Tickets>({ rows: [], count: null, status: "", failed: false });
  const [history, setHistory] = useState<History>({ rows: [], status: "Loading moderation history…" });
  const [ready, setReady] = useState(false);
  const ticketRequest = useRef(0);
  const reloadRequest = useRef(0);

  const loadTickets = useCallback(async () => {
    if (!client) return;
    const request = ++ticketRequest.current;
    setTickets(current => ({ ...current, count: null, status: "Loading support tickets…" }));
    try {
      const { tickets: rows, count } = await fetchTickets(client);
      if (request === ticketRequest.current) setTickets({ rows, count, failed: false, status: rows.length ? `${rows.length} oldest active tickets (up to 50 shown).` : "No active support tickets." });
    } catch (error) {
      if (request !== ticketRequest.current) return;
      console.error("Could not load support tickets.", error);
      setTickets({ rows: [], count: null, failed: true, status: ticketsError(error) });
    }
  }, [client]);
  const loadHistory = useCallback(async (db: AdminClient) => {
    try {
      const rows = await loadModerationHistory(db);
      setHistory({ rows, status: rows.length ? `${rows.length} most recent moderation actions.` : "No moderation actions yet." });
    } catch (error) {
      console.error("Could not load moderation history.", error);
      setHistory({ rows: [], status: moderationError(error) });
    }
  }, []);
  const reload = useCallback(async () => {
    if (!client) return;
    const request = ++reloadRequest.current;
    const next = await loadOverview(client);
    if (request === reloadRequest.current) setOverview(next);
    await Promise.all([loadHistory(client), loadTickets()]);
  }, [client, loadHistory, loadTickets]);

  useEffect(() => {
    if (!client) {
      setGate({ action: "login", message: env.skillflexSupabaseError ? `Admin access is locked. ${env.skillflexSupabaseError}` : "Admin access is locked. Configure the Supabase Project URL and public key in the server environment." });
      return;
    }
    let current = true;
    const step = <T,>(message: string, work: () => PromiseLike<T>, timeout: string, milliseconds?: number) => {
      if (current) setGate({ message });
      return withTimeout(work(), timeout, milliseconds);
    };
    (async () => {
      const { data: { session }, error } = await step("Checking your sign-in session…", () => client.auth.getSession(), "Checking your sign-in session timed out. Check your connection and try again.");
      if (error) throw error;
      if (!session) { env.location.replace(SIGN_IN); return; }
      await step("Securing your session…", () => env.syncSkillflexServerSession(session), "Securing your session timed out. Check your connection and try again.");
      const { data: profile, error: profileError } = await step("Verifying administrator role…",
        () => client.from("profiles").select("id, full_name, role").eq("id", session.user.id).single() as PromiseLike<{ data: AdminProfile; error: Error | null }>,
        "Verifying your administrator role timed out. Check your connection and try again.");
      if (profileError) throw profileError;
      if (profile.role !== "admin") { env.location.replace("index.html"); return; }
      if (!current) return;
      setAdmin(profile);
      await step("Loading administrator dashboard…", reload, "Loading administrator data timed out. Check your Supabase connection and try again.", 30000);
      if (current) setReady(true);
    })().catch(async error => {
      console.error("Administrator access check failed.", error);
      if (!current) return;
      if (error?.status === 401) {
        await env.clearExpiredSkillflexSession();
        env.location.replace(SIGN_IN);
        return;
      }
      setGate({ action: "reload", message: `Could not verify administrator access. ${errorMessage(error, "Check your Supabase connection, then try again.")}` });
    });
    const listener = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        env.clearSkillflexServerSession().catch(error => console.error("Could not clear the secure Skill Flex session.", error)).finally(() => env.location.replace(SIGN_IN));
      }
      if (event === "TOKEN_REFRESHED" && session) env.syncSkillflexServerSession(session).catch(error => console.error("Could not refresh the secure Skill Flex session.", error));
    });
    return () => { current = false; listener?.data.subscription.unsubscribe(); };
  }, [client, env, reload]);

  const open = Boolean(ready && client && admin && overview);
  // styles.css hides the shell until the gate opens.
  useLayoutEffect(() => {
    document.body.classList.toggle("admin-locked", !open);
    document.body.classList.toggle("admin-ready", open);
  }, [open]);
  return (
    <>
      <AdminGate gate={gate} open={open} loadingUi={env.skillflexLoading} />
      {open && <Shell env={env} client={client!} admin={admin!} overview={overview!} tickets={tickets} history={history} reload={reload} loadTickets={loadTickets} />}
    </>
  );
}

type Link = [id: string, label: string, icon: ReactNode];
const menu: Link[] = [
  ["overview", "Overview", <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>],
  ["bookings", "Bookings", <><rect x="3.5" y="5" width="17" height="16" rx="2.5" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 10h17M8 14h3M8 17h6" /></>],
  ["students", "Needs attention", <path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM16 4.2a4 4 0 0 1 0 7.6M17 14.6a4 4 0 0 1 4 3.9V20" />],
  ["verification", "Verification queue", <path d="M4 5.5h16v13H4zM8 9h8M8 13h5" />],
  ["support-tickets", "Support tickets", <><path d="M20 11.5a7.5 7.5 0 0 1-8 7.5 9 9 0 0 1-4-.9L3 20l1.8-4A7.2 7.2 0 0 1 4 12c0-4.1 3.6-7.5 8-7.5s8 3.1 8 7Z" /><path d="M8 12h.01M12 12h.01M16 12h.01" /></>],
  ["services", "Services", <path d="m12 3 2.5 5.2 5.7.8-4.1 4 .9 5.7-5-2.7-5 2.7.9-5.7-4.1-4 5.7-.8L12 3Z" />],
  ["demand-gaps", "Provider demand", <><path d="M4 19V9m8 10V4m8 15v-7" /><path d="M2 20h20" /></>],
  ["safety", "Trust & safety", <><path d="M12 3 20 6v5.5c0 4.6-3.3 7.8-8 9.5-4.7-1.7-8-4.9-8-9.5V6l8-3Z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></>],
];
const insights: Link[] = [
  ["performance", "Analytics", <><path d="M4 19.5V12M10 19.5V5M16 19.5v-9M22 19.5V8" /><path d="M2 20h20" /></>],
  ["activity", "System status", <><path d="M12 8v4l2.5 1.5" /><circle cx="12" cy="12" r="8.5" /><path d="M5 4 3.5 5.5M19 4l1.5 1.5" /></>],
];
const titles: Record<string, string> = { overview: "overview-title", performance: "performance-title", students: "students-title", bookings: "bookings-title", services: "services-title", "demand-gaps": "demand-gaps-title", verification: "verification-title", safety: "safety-title", "support-tickets": "support-title", activity: "activity-title" };
const narrow = () => window.matchMedia("(max-width: 680px)").matches;

function Shell(props: Omit<AdminValue, "toast">) {
  const { env, client, admin, overview, tickets } = props;
  const [view, setView] = useState("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [toastMessage, setToastMessage] = useState({ text: "", visible: false });
  const [unread, setUnread] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [review, setReview] = useState<Verification | null>(null);
  const [moderation, setModeration] = useState<ModerationTarget | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [dark] = useState(() => document.documentElement.dataset.theme === "dark");
  const toastTimer = useRef(0);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  const toast = useCallback((text: string) => {
    window.clearTimeout(toastTimer.current);
    setToastMessage({ text, visible: true });
    toastTimer.current = window.setTimeout(() => setToastMessage({ text, visible: false }), 3000);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // A hash may name a section or a panel inside one, such as #booking-list.
  const show = useCallback((id: string) => {
    const target = document.getElementById(id)?.closest(".admin-view");
    if (target) setView(target.id);
  }, []);
  useLayoutEffect(() => {
    const follow = () => show(window.location.hash.slice(1) || "overview");
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [show]);

  const closeSidebar = useCallback(() => { setSidebarOpen(false); menuToggle.current?.focus(); }, []);
  useEffect(() => {
    document.body.classList.toggle("sidebar-open", sidebarOpen);
    if (sidebarOpen) sidebar.current?.querySelector<HTMLElement>(".side-nav .nav-link")?.focus();
  }, [sidebarOpen]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (narrow()) setSearchOpen(true);
        searchInput.current?.focus();
      }
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (searchOpen) { setSearch(""); setSearchOpen(false); searchToggle.current?.focus(); }
      else if (sidebarOpen) closeSidebar();
    };
    const onPointer = (event: PointerEvent) => { if (searchOpen && narrow() && !searchBox.current?.contains(event.target as Node)) setSearchOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer); };
  }, [closeSidebar, searchOpen, sidebarOpen]);
  useEffect(() => { if (searchOpen) searchInput.current?.focus(); }, [searchOpen]);

  useEffect(() => {
    let current = true;
    (async () => {
      const { count, error } = await client.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", admin.id).is("read_at", null);
      if (error) console.error("Could not load the administrator notification count.", error);
      else if (current) setUnread(count || 0);
    })();
    return () => { current = false; };
  }, [client, admin.id]);

  const query = search.trim();
  const rows = overview.bookings.filter(row => row.search.includes(query.toLocaleLowerCase()));
  const changeSearch = (value: string) => {
    setSearch(value);
    if (value.trim() && window.location.hash !== "#bookings") { window.location.hash = "bookings"; show("bookings"); }
  };
  const exportBookings = () => {
    if (!overview.bookings.length) { toast("There are no bookings to export."); return; }
    const csv = encode([["Student", "Service", "Provider", "Date", "Type", "Status"],
      ...overview.bookings.map(row => [row.customer, row.service, row.provider, row.date, row.group ? "Group" : "Individual", row.status.charAt(0).toUpperCase() + row.status.slice(1)])]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "skillflex-bookings.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Bookings report exported.");
  };
  const signOut = async () => {
    setSigningOut(true);
    try { await env.skillflexSignOut(); env.location.replace("/"); }
    catch (error) {
      console.error("Could not sign out.", error);
      toast(errorMessage(error, "Could not sign out."));
      setSigningOut(false);
    }
  };

  const counts = attentionCounts(overview, tickets.count);
  const navLink = ([id, label, icon]: Link) => {
    const count = counts[id] || 0;
    return (
      <a className={view === id ? "nav-link active" : "nav-link"} href={`#${id}`} key={id} aria-current={view === id ? "page" : undefined} onClick={() => { show(id); if (sidebarOpen) closeSidebar(); }}>
        <Icon>{icon}</Icon><span>{label}</span>
        {count > 0 && <span className="nav-count" aria-label={`${count} ${count === 1 ? "item needs" : "items need"} attention`}>{count > 99 ? "99+" : count}</span>}
      </a>
    );
  };
  const value = useMemo<AdminValue>(() => ({ ...props, toast }), [props, toast]);
  const section = (id: string, children: ReactNode) => <section className="admin-view" id={id} aria-labelledby={titles[id]} hidden={view !== id} key={id}>{children}</section>;

  return (
    <AdminContext.Provider value={value}>
      <div className="app-shell">
        <aside className={sidebarOpen ? "sidebar open" : "sidebar"} id="sidebar" ref={sidebar}>
          <div className="brand-row"><a className="brand" href="#overview" aria-label="Skill Flex home"><span className="brand-name">Skill Flex</span></a>
            <button className="icon-button sidebar-close" id="sidebar-close" type="button" aria-label="Close navigation" onClick={closeSidebar}><Icon><path d="m6 6 12 12M18 6 6 18" /></Icon></button></div>
          <div className="workspace-switcher"><span className="workspace-avatar">S</span><span className="workspace-copy"><span className="workspace-label">Workspace</span><strong>Admin portal</strong></span></div>
          <nav className="side-nav" aria-label="Main navigation"><span className="nav-caption">MENU</span>{menu.map(navLink)}<span className="nav-caption nav-caption-spaced">Insights</span>{insights.map(navLink)}</nav>
          <div className="sidebar-bottom">
            <a className="student-dashboard-link" href="index.html">Student dashboard</a>
            <button className="admin-signout-button" type="button" disabled={signingOut} onClick={() => void signOut()}>Sign out</button>
            <div className="help-card"><div className="help-icon"><Icon><circle cx="12" cy="12" r="9" /><path d="M9.6 9a2.5 2.5 0 1 1 4.3 1.7c-.9.8-1.9 1.1-1.9 2.8M12 17h.01" /></Icon></div><strong>Need a hand?</strong><p>Our team is here to help you keep things running smoothly.</p><a href="mailto:support@skillflex.app">Contact support</a></div>
            <div className="profile" id="admin-profile"><div className="profile-avatar">{initials(admin.full_name)}</div><span className="profile-copy"><strong>{admin.full_name}</strong><small>Administrator</small></span></div>
          </div>
        </aside>
        <button className="sidebar-backdrop" id="sidebar-backdrop" type="button" aria-label="Close navigation" hidden={!sidebarOpen} onClick={closeSidebar}></button>
        <main id="main-content" tabIndex={-1} className="main-content">
          <header className="topbar">
            <button className="icon-button menu-toggle" id="menu-toggle" type="button" ref={menuToggle} aria-label={sidebarOpen ? "Close navigation" : "Open navigation"} aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)}><Icon><path d="M4 7h16M4 12h16M4 17h16" /></Icon></button>
            <div className="breadcrumbs"><span>Pages</span><span className="crumb-slash">/</span><strong id="admin-page-title">{[...menu, ...insights].find(([id]) => id === view)?.[1]}</strong></div>
            <div className="topbar-actions">
              <div className={searchOpen ? "search-box is-open" : "search-box"} id="booking-search" ref={searchBox}>
                <button className="search-toggle" id="search-toggle" type="button" ref={searchToggle} aria-label="Search bookings" aria-expanded={searchOpen} aria-controls="global-search" onClick={() => { if (narrow()) setSearchOpen(!searchOpen); else searchInput.current?.focus(); }}><Icon><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></Icon></button>
                <input id="global-search" type="search" placeholder="Search bookings..." aria-label="Search bookings" ref={searchInput} value={search} onChange={event => changeSearch(event.target.value)} /><kbd aria-hidden="true">Ctrl/⌘ K</kbd></div>
              <button className="icon-button notification-button" type="button" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} aria-haspopup="dialog" aria-controls="admin-notifications-dialog" onClick={() => setNotificationsOpen(true)}><Icon><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" /></Icon><span className="notification-dot" hidden={!unread}></span></button>
              <button className="theme-toggle" type="button" data-theme-toggle="" aria-pressed={dark} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}><span data-theme-icon="" aria-hidden="true">{dark ? "☀" : "☾"}</span></button>
              <a className="student-profile-link" href="#overview" aria-label="Go to overview">{initials(admin.full_name)}</a>
            </div>
          </header>
          <div className="page-content">
            {section("overview", <OverviewSection onExport={exportBookings} />)}
            {section("performance", <AnalyticsSection />)}
            {section("students", <AttentionSection />)}
            {section("bookings", <BookingsSection rows={rows} query={query} />)}
            {section("services", <ServicesSection />)}
            {section("demand-gaps", <DemandSection />)}
            {section("verification", <VerificationSection onReview={setReview} />)}
            {section("safety", <SafetySection onModerate={setModeration} />)}
            {section("support-tickets", <SupportSection />)}
            {section("activity", <StatusSection visible={view === "activity"} />)}
          </div>
        </main>
      </div>
      <VerificationDialog request={review} onClose={() => setReview(null)} />
      <ModerationDialog target={moderation} onClose={() => setModeration(null)} />
      <NotificationsDialog open={notificationsOpen} onClose={() => setNotificationsOpen(false)} onUnread={setUnread} />
      <div className={toastMessage.visible ? "toast visible" : "toast"} id="toast" role="status" aria-live="polite">{toastMessage.text}</div>
    </AdminContext.Provider>
  );
}
