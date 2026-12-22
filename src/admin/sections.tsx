// The admin sections. Markup from admin.html; behaviour from admin-auth.js.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAdmin, type ModerationTarget } from "./context";
import {
  activityChart, attentionCounts, capitalize, demandError, errorMessage, formatBytes, formatDate, initials, loadDemandGaps, quota,
  type BookingRow, type DemandRow, type Sample, type Telemetry, type Ticket, type Verification,
} from "./data";
import { loadJourney, journeyError } from "./data";

export function Icon({ children }: { children: ReactNode }) { return <svg viewBox="0 0 24 24" aria-hidden="true">{children}</svg>; }
function Heading({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: ReactNode }) {
  return <div className="admin-page-heading"><p className="eyebrow">{eyebrow}</p><h1 id={id}>{title}</h1><p>{children}</p></div>;
}
const plural = (count: number, one: string, many = `${one}s`) => count === 1 ? one : many;

export function OverviewSection({ onExport }: { onExport(): void }) {
  const { overview, admin } = useAdmin();
  const now = new Date();
  const greeting = now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
  const stats: [string, number, string, string, ReactNode][] = [
    ["Total students", overview.students, "All accounts", "blue", <path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM16 4.2a4 4 0 0 1 0 7.6" />],
    ["Active providers", overview.providers, "Active listings", "violet", <path d="M4 20V8l8-4 8 4v12M8 20v-5h8v5M8 9h.01M12 9h.01M16 9h.01" />],
    ["Bookings this month", overview.monthBookings, "This month", "teal", <><rect x="3.5" y="5" width="17" height="16" rx="2.5" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 10h17M8 14h3M8 17h6" /></>],
    ["Group bookings", overview.groups, "All groups", "amber", <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20v-1.5a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4V20M16 5a3.5 3.5 0 0 1 0 6.8M17.5 14.5a4 4 0 0 1 4 4V20" /></>],
  ];
  return (
    <>
      <section className="welcome-row"><div>
        <p className="eyebrow" id="admin-date">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        <h1 id="overview-title">{greeting}, {admin.full_name?.trim().split(/\s+/)[0] || "Admin"}</h1>
        <p className="welcome-copy">Here’s what’s happening across your Skill Flex community today.</p></div>
        <button className="button button-primary" id="export-button" type="button" onClick={onExport}><Icon><path d="M12 3v12M7 10l5 5 5-5M5 20h14" /></Icon> Export report</button>
      </section>
      <section className="stats-grid" aria-label="Marketplace summary">{stats.map(([label, value, foot, color, icon]) => (
        <article className="stat-card" key={label}><div className="stat-top"><span className="stat-label">{label}</span><span className={`stat-icon icon-${color}`}><Icon>{icon}</Icon></span></div>
          <div className="stat-value">{value.toLocaleString()}</div><div className="stat-foot"><span>{foot}</span></div><div className={`sparkline spark-${color}`} aria-hidden="true"></div></article>))}
      </section>
      <section className="admin-shortcuts" aria-label="Quick links">
        <a className="admin-shortcut" href="#bookings"><strong>Bookings</strong><span>Review appointments and booking activity.</span><span className="text-link">Open bookings</span></a>
        <a className="admin-shortcut" href="#students"><strong>Needs attention</strong><span>Review verification requests and support tickets.</span><span className="text-link">Open tasks</span></a>
        <a className="admin-shortcut" href="#safety"><strong>Trust &amp; safety</strong><span>Monitor verification health and community reports.</span><span className="text-link">Open safety center</span></a>
      </section>
    </>
  );
}

export function AnalyticsSection() {
  const { overview } = useAdmin();
  const [days, setDays] = useState(30);
  const chart = useMemo(() => activityChart(overview.activity, days), [overview.activity, days]);
  return (
    <>
      <Heading id="performance-title" eyebrow="Insights" title="Analytics">Track bookings and new student activity over time.</Heading>
      <article className="panel performance-panel" id="performance-chart">
        <div className="panel-heading"><div><h2>Marketplace activity</h2><p>Bookings and new students over time</p></div>
          <label className="select-wrap"><span className="sr-only">Chart time range</span>
            <select id="period-select" aria-label="Chart time range" value={days} onChange={event => setDays(Number(event.target.value))}>{[7, 30, 90].map(value => <option key={value} value={value}>Last {value} days</option>)}</select>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></label></div>
        <div className="chart-legend"><span><i className="legend-dot bookings-dot"></i>Bookings</span><span><i className="legend-dot students-dot"></i>New students</span>
          <span className="chart-summary"><strong id="activity-change">{chart.change}</strong> <span id="period-comparison">{chart.summary}</span></span></div>
        <div className="chart" role="img" aria-label={`Line chart of the last ${days} days: ${chart.summary}`}>
          <div className="chart-y-labels">{chart.yLabels.map((label, index) => <span key={index}>{label}</span>)}</div>
          <div className="chart-area"><div className="chart-gridlines"><i></i><i></i><i></i><i></i><i></i></div>
            <svg className="chart-lines" viewBox="0 0 700 190" preserveAspectRatio="none" aria-hidden="true">
              <defs><linearGradient id="booking-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--main)" stopOpacity=".16" /><stop offset="1" stopColor="var(--main)" stopOpacity="0" /></linearGradient></defs>
              <path className="chart-area-fill" d={`${chart.bookingPath} L700 190 H0Z`} /><path className="chart-line chart-line-bookings" d={chart.bookingPath} /><path className="chart-line chart-line-students" d={chart.studentPath} />
              <circle cx="700" cy={chart.bookingEnd} r="4.5" className="chart-point point-bookings" /><circle cx="700" cy={chart.studentEnd} r="4.5" className="chart-point point-students" /></svg>
            <div className="chart-x-labels" id="chart-x-labels">{chart.xLabels.map((label, index) => <span key={index}>{label}</span>)}</div></div></div>
      </article>
    </>
  );
}

export function AttentionSection() {
  const { overview, tickets } = useAdmin();
  const { awaitingCompletion, pendingBookings, openReports } = overview;
  const total = attentionCounts(overview, tickets.count).students;
  const tasks = [pendingBookings && `${pendingBookings} pending booking requests`, awaitingCompletion && `${awaitingCompletion} awaiting client verification`].filter(Boolean).join(" · ");
  const items: [string, string, string, string, ReactNode][] = [
    ["verification", "blue", "Student verifications", `${overview.verifications.length} profiles waiting for review`, <path d="M4 5.5h16v13H4zM8 9h8M8 13h5" />],
    ["safety", "red", "Reports to review", `${openReports} open community reports`, <><path d="m12 3 9 16H3l9-16Z" /><path d="M12 9v4M12 16h.01" /></>],
    ["bookings", "amber", "Bookings to follow up", awaitingCompletion === null ? "Client-confirmation count unavailable; check the notice in Bookings" : tasks || "No booking requests need review", <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></>],
  ];
  return (
    <>
      <Heading id="students-title" eyebrow="Administration" title="Needs attention">Review verification requests and student support tickets.</Heading>
      <article className="panel attention-panel" id="attention-panel"><div className="panel-heading"><div><h2>Open items</h2><p>A few things to review</p></div><span className="attention-total">{total ?? "—"}</span></div>
        <div className="attention-list">{items.map(([view, color, title, detail, icon]) => (
          <a className="attention-item" href={`#${view}`} key={view}><span className={`attention-icon attention-${color}`}><Icon>{icon}</Icon></span><span className="attention-copy"><strong>{title}</strong><small>{detail}</small></span><span className="attention-arrow">›</span></a>))}</div></article>
    </>
  );
}

const STATUSES = ["confirmed", "pending", "completed", "declined", "cancelled"];
export function BookingsSection({ rows, query }: { rows: BookingRow[]; query: string }) {
  const { overview } = useAdmin();
  const total = overview.bookings.length;
  return (
    <>
      <Heading id="bookings-title" eyebrow="Marketplace" title="Bookings">Review appointments and group booking activity.</Heading>
      <article className="panel bookings-panel" id="booking-list">
        <div className="panel-heading"><div><h2>Recent bookings</h2><p>{query ? `Showing ${rows.length} of ${total} bookings` : `${total} most recent bookings`}</p></div></div>
        <p className="attention-migration-notice" id="booking-completion-migration-notice" role="status" hidden={!overview.completionNotice}>{overview.completionNotice}</p>
        <div className="table-wrap"><table><thead><tr><th>Student</th><th>Service &amp; provider</th><th>Date</th><th>Type</th><th>Status</th></tr></thead>
          <tbody id="booking-rows">{rows.map(row => {
            const type = row.group ? "Group" : "Individual";
            return <tr key={row.id}><td><span className="person"><span className="person-avatar avatar-blue">{initials(row.customer)}</span><span><strong>{row.customer}</strong><small>Booking customer</small></span></span></td>
              <td><span className="service-cell"><strong>{row.service}</strong><small>{row.provider}</small></span></td><td><span className="date-cell">{row.date}<small>{row.group ? "Group booking" : "Individual"}</small></span></td>
              <td><span className="booking-type">{type}</span></td><td><span className={`status status-${STATUSES.includes(row.status) ? row.status : "pending"}`}><i></i>{capitalize(row.status)}</span></td></tr>;
          })}</tbody></table>
          <p className="empty-state" id="empty-state" hidden={rows.length > 0}>{query ? `No bookings match “${query}”.` : "No bookings to display."}</p></div>
      </article>
    </>
  );
}

export function ServicesSection() {
  const { overview } = useAdmin();
  return (
    <>
      <Heading id="services-title" eyebrow="Marketplace" title="Services">Explore active service categories across the community.</Heading>
      <article className="panel services-panel" id="service-list"><div className="panel-heading"><div><h2>Active service categories</h2><p>Current live listings</p></div></div>
        <div className="service-list" id="service-category-rows">{overview.categories.length ? overview.categories.map(([category, count]) => (
          <div className="popular-service" key={category}><span className="service-icon service-design">{category.slice(0, 1).toUpperCase()}</span><span className="popular-copy"><strong>{category}</strong><small>{count} active {plural(count, "listing")}</small></span></div>))
          : <p className="empty-state">No active service listings yet.</p>}</div></article>
    </>
  );
}

function advice(row: DemandRow): string {
  if (row.gap) return `Short by ${row.gap} ${plural(row.gap, "provider")} based on current buyer interest.`;
  return row.buyerCount ? "No recruitment needed right now." : "Wait for buyer requests before recruiting.";
}
export function DemandSection() {
  const { client } = useAdmin();
  const [rows, setRows] = useState<DemandRow[] | null>(null);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(false);
  const [updated, setUpdated] = useState("Loading live marketplace data…");
  const refresh = useCallback(async () => {
    setLoading(true);
    setFailure("");
    try { setRows(await loadDemandGaps(client)); setUpdated(`Updated ${new Date().toLocaleTimeString()}`); }
    catch (error) {
      console.error("Could not load live marketplace demand gaps.", error);
      setRows(null);
      setUpdated("Live marketplace data could not be refreshed.");
      setFailure(demandError(error));
    } finally { setLoading(false); }
  }, [client]);
  useEffect(() => { void refresh(); }, [refresh]);
  const recruit = rows?.filter(row => row.gap > 0).length ?? 0;
  const requests = rows?.reduce((total, row) => total + row.requestCount, 0) ?? 0;
  const status = loading ? "Loading live buyer requests and active providers…" : !rows ? "Demand-gap data is unavailable."
    : recruit ? `${recruit} ${plural(recruit, "category needs", "categories need")} more providers. Highest buyer interest appears first.` : "No category currently has more interested buyers than active providers.";
  const cards: [string, number, string, string][] = [["Categories to recruit", recruit, "More buyers than providers", "focus"], ["Open buyer requests", requests, "Currently accepting responses", "request"], ["Categories tracked", rows?.length ?? 0, "With requests or active listings", "category"]];
  return (
    <>
      <Heading id="demand-gaps-title" eyebrow="MARKETPLACE" title="Provider demand">See where buyers are waiting and where recruiting providers can help.</Heading>
      <article className="panel demand-gap-panel" id="demand-gap-panel">
        <div className="panel-heading"><div><h2>Recruitment overview</h2><p id="demand-gap-updated">{updated}</p></div><button className="review-button" id="demand-gap-refresh" type="button" disabled={loading} onClick={() => void refresh()}>Refresh</button></div>
        <div className="demand-gap-summary" aria-label="Demand overview">{cards.map(([label, value, note, id]) => (
          <div className={id === "focus" ? "demand-gap-summary-card demand-gap-summary-focus" : "demand-gap-summary-card"} key={id}><span>{label}</span><strong id={`demand-gap-${id}-count`}>{rows ? value.toLocaleString() : "—"}</strong><small>{note}</small></div>))}</div>
        <p className="demand-gap-status" id="demand-gap-status" role="status" aria-live="polite">{status}</p>
        <p className="attention-migration-notice" id="demand-gap-error" role="alert" hidden={!failure}>{failure}</p>
        <p className="demand-gap-key">Counts show people, not provider availability. “Recruit now” means 3+ buyers and fewer providers; “Build supply” means a smaller shortfall.</p>
        <div className="demand-gap-table" role="table" aria-label="Buyer demand and provider supply by category">
          <div className="demand-gap-columns" role="row">{["Category", "Interested buyers", "Active providers", "Recommended next step"].map(label => <span role="columnheader" key={label}>{label}</span>)}</div>
          <div className="demand-gap-list" id="demand-gap-rows" role="rowgroup" aria-live="polite">
            {rows?.length === 0 && <p className="demand-gap-empty">No buyer requests or active service listings yet. New activity will appear here.</p>}
            {rows?.map(row => (
              <article className="demand-gap-row" role="row" key={row.category} data-priority={row.gap ? row.buyerCount >= 3 ? "high" : "recruit" : "covered"}>
                <div className="demand-gap-category" role="cell"><strong>{row.category}</strong><small>{row.requestCount.toLocaleString()} open {plural(row.requestCount, "request")}</small></div>
                <div className="demand-gap-number" role="cell" data-label="Interested buyers"><strong>{row.buyerCount.toLocaleString()}</strong></div>
                <div className="demand-gap-number" role="cell" data-label="Active providers"><strong>{row.providerCount.toLocaleString()}</strong></div>
                <div className="demand-gap-action" role="cell"><span className="demand-gap-priority">{row.priority}</span><p>{advice(row)}</p></div>
              </article>))}
          </div></div>
      </article>
    </>
  );
}

export function VerificationSection({ onReview }: { onReview(request: Verification): void }) {
  const { overview } = useAdmin();
  return (
    <>
      <Heading id="verification-title" eyebrow="Student trust" title="Verification queue">Review student requests to verify their campus affiliation.</Heading>
      <article className="panel verification-panel" id="verification-queue"><div className="panel-heading"><div><h2>Verification queue</h2><p>Help keep the community trusted</p></div><span className="queue-count">{overview.verifications.length} pending</span></div>
        <p className="empty-state" hidden={overview.verifications.length > 0}>No pending verification requests.</p>
        {overview.verifications.map(request => (
          <div className="verification-row" key={request.id}><span className="person-avatar avatar-sky">{initials(request.student)}</span><span className="verification-copy"><strong>{request.student}</strong><small>{request.university}</small></span>
            <span className="verified-doc">{request.email}</span><button className="review-button" type="button" data-verification-id={request.id} onClick={() => onReview(request)}>Review ID</button></div>))}
      </article>
    </>
  );
}

export function SafetySection({ onModerate }: { onModerate(target: ModerationTarget): void }) {
  const { overview, history, client, admin, reload, toast } = useAdmin();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const during = async (id: string, work: () => Promise<void>) => {
    if (busy.has(id)) return;
    setBusy(ids => new Set(ids).add(id));
    try { await work(); } finally { setBusy(ids => { const next = new Set(ids); next.delete(id); return next; }); }
  };
  const removeRequest = (reportId: string, requestId: string) => during(reportId, async () => {
    const { error } = await client.rpc("close_campus_request", { p_request_id: requestId, p_remove: true });
    if (error) { toast(error.message || "Could not remove the request."); return; }
    setRemoved(ids => new Set(ids).add(requestId));
    toast("Request removed. You can now resolve the report.");
  });
  const settle = (reportId: string, status: "resolved" | "dismissed") => during(reportId, async () => {
    const { data, error } = await client.from("reports").update({ status, resolved_by: admin.id, resolved_at: new Date().toISOString() }).eq("id", reportId).select("id");
    if (error || !data?.length) {
      console.error("Could not update the safety report.", error || new Error("No safety report row was updated."));
      toast("Could not update the safety report. Refresh and try again.");
      return;
    }
    toast(status === "resolved" ? "Safety report resolved." : "Safety report dismissed.");
    await reload().catch(failure => {
      console.error("Could not refresh the administrator dashboard.", failure);
      toast("The report was updated, but the dashboard could not refresh.");
    });
  });
  return (
    <>
      <Heading id="safety-title" eyebrow="Student trust" title="Trust &amp; safety">Monitor verification health and review community reports.</Heading>
      <article className="panel safety-panel" id="safety-panel">
        <div className="safety-heading"><span className="safety-shield"><Icon><path d="M12 3 20 6v5.5c0 4.6-3.3 7.8-8 9.5-4.7-1.7-8-4.9-8-9.5V6l8-3Z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></Icon></span><div><h2>Community trust</h2><p>Monitor verification and safety reports</p></div></div>
        <div className="trust-score"><span><strong id="verified-rate">{overview.verifiedRate}</strong><small>%</small></span><span className="score-label">Verified profiles</span></div>
        <div className="trust-progress"><span id="verified-progress" style={{ width: `${overview.verifiedRate}%` }}></span></div>
        <div className="trust-foot"><span><i></i>Open reports</span><strong id="open-reports">{overview.openReports}</strong></div>
        <div className="safety-report-list" id="report-rows">{overview.reports.length ? overview.reports.map(report => (
          <article className="admin-report-row" key={report.id}><div><strong>{report.reason}</strong><small>{report.reporter} reported {report.reported || "a student"} · {formatDate(report.createdAt)}</small><p>{report.details}</p></div>
            <span className="report-actions">
              {report.campusRequestId && <button className="review-button" type="button" data-remove-campus-request={report.campusRequestId} disabled={busy.has(report.id) || removed.has(report.campusRequestId)} onClick={() => void removeRequest(report.id, report.campusRequestId)}>{removed.has(report.campusRequestId) ? "Request removed" : "Remove request"}</button>}
              <button className="review-button" type="button" data-open-moderation="" disabled={busy.has(report.id)} onClick={() => onModerate({ reportId: report.id, userId: report.reportedId, userName: report.reported || "Student" })}>Take action</button>
              <button className="review-button" type="button" data-report-action="resolved" disabled={busy.has(report.id)} onClick={() => void settle(report.id, "resolved")}>Resolve</button>
              <button className="review-button" type="button" data-report-action="dismissed" disabled={busy.has(report.id)} onClick={() => void settle(report.id, "dismissed")}>Dismiss</button></span></article>))
          : <p className="empty-state">No open safety reports.</p>}</div>
      </article>
      <article className="panel moderation-history-panel"><div className="panel-heading"><div><h2>Moderation history</h2><p>Warnings and account restrictions issued by administrators</p></div></div>
        <p id="moderation-history-status" role="status" aria-live="polite">{history.status}</p>
        <div className="moderation-history-list" id="moderation-history">{history.rows.map(action => (
          <article className="moderation-history-row" key={action.id}><div><strong>{capitalize(action.type)} · {action.target}</strong><small>{action.details}</small><p>{action.reason}</p><p>Message sent: {action.message}</p></div>
            {action.canRestore && <button className="review-button" type="button" data-restore-user-id={action.targetId} onClick={() => onModerate({ userId: action.targetId, userName: action.target, restore: true })}>{action.type === "restore" ? "Retry restore" : "Restore account"}</button>}
            {action.unconfirmed && <small className="moderation-history-warning">Skillmate access is restricted, but the Supabase sign-in block was not confirmed.</small>}</article>))}</div>
      </article>
    </>
  );
}

function TicketRow({ ticket }: { ticket: Ticket }) {
  const { client, loadTickets, toast } = useAdmin();
  const [busy, setBusy] = useState(false);
  const [screenshot, setScreenshot] = useState("");
  const view = async () => {
    setBusy(true);
    try {
      const { data, error } = await client.storage.from("support-screenshots").createSignedUrl(ticket.screenshot_url!, 300);
      if (error) throw error;
      setScreenshot(data!.signedUrl);
    } catch (error) {
      console.error("Could not open support screenshot.", error);
      toast("Could not open the screenshot. Try again.");
    } finally { setBusy(false); }
  };
  const update = async (status: string) => {
    setBusy(true);
    try {
      const { data, error } = await client.from("support_tickets").update({ status }).eq("id", ticket.id).eq("status", ticket.status).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("The ticket changed. Refresh the queue.");
      toast("Support ticket updated.");
      await loadTickets();
    } catch (error) {
      console.error("Could not update support ticket.", error);
      toast("Could not update the ticket. Refresh and try again.");
    } finally { setBusy(false); }
  };
  return (
    <article className="admin-report-row"><div><strong>{ticket.category}</strong><small>{ticket.user_id} · {formatDate(ticket.created_at)} · {ticket.status}</small><p className="support-ticket-message">{ticket.message}</p></div>
      <span className="report-actions">
        {ticket.screenshot_url && (screenshot ? <a href={screenshot} target="_blank" rel="noopener noreferrer">Open screenshot (expires in 5 minutes)</a> : <button className="review-button" type="button" disabled={busy} onClick={() => void view()}>View screenshot</button>)}
        {[["reviewing", "Review"], ["resolved", "Resolve"], ["dismissed", "Dismiss"]].filter(([status]) => status !== ticket.status).map(([status, label]) => (
          <button className="review-button" type="button" key={status} data-ticket-status={status} disabled={busy} onClick={() => void update(status)}>{label}</button>))}</span></article>
  );
}
export function SupportSection() {
  const { env, tickets, loadTickets } = useAdmin();
  const [refreshing, setRefreshing] = useState(false);
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tickets.failed && failure.current) env.skillflexLoading?.showError?.(failure.current, { message: tickets.status, onRetry: loadTickets });
  }, [env, loadTickets, tickets.failed, tickets.status]);
  const refresh = async () => { setRefreshing(true); await loadTickets(); setRefreshing(false); };
  return (
    <>
      <Heading id="support-title" eyebrow="Student support" title="Support tickets">Review student requests and update their status.</Heading>
      <section className="panel" id="support-queue" aria-labelledby="support-queue-title">
        <div className="panel-heading"><div><h2 id="support-queue-title">Open support requests</h2><p>Manage reports submitted by students.</p></div><button className="review-button" type="button" id="support-queue-refresh" disabled={refreshing} onClick={() => void refresh()}>Refresh tickets</button></div>
        <p id="support-queue-status" role="status" aria-live="polite">{tickets.status}</p>
        <div id="support-ticket-rows">{tickets.failed ? <div ref={failure}></div> : tickets.rows.map(ticket => <TicketRow key={ticket.id} ticket={ticket} />)}</div>
      </section>
    </>
  );
}

type Health = { state: "checking" | "ok" | "degraded" | "unavailable"; label: string; auth: string; database: string; configuration: string };
function ServiceHealth() {
  const [health, setHealth] = useState<Health>({ state: "checking", label: "Checking system status…", auth: "Checking…", database: "Checking…", configuration: "Checking…" });
  useEffect(() => {
    let current = true;
    const check = async () => {
      let next: Health;
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        const result = await response.json() as { status?: string; supabaseConfigured?: boolean; services?: { auth?: string; database?: string } };
        const auth = result.services?.auth === "ok", database = result.services?.database === "ok", configured = Boolean(result.supabaseConfigured);
        const ok = response.ok && result.status === "ok" && auth && database;
        const down = [!auth && "authentication", !database && "database", !configured && "Supabase configuration"].filter(Boolean);
        next = { state: ok ? "ok" : "degraded", auth: auth ? "Operational" : "Unavailable", database: database ? "Operational" : "Unavailable", configuration: configured ? "Configured" : "Not configured",
          label: ok ? "All systems operational" : down.length ? `Service issue: ${down.join(" and ")} unavailable` : "Some services are unavailable" };
      } catch (error) {
        console.error("Could not check Skill Flex system status.", error);
        next = { state: "unavailable", label: "System status unavailable", auth: "Unavailable", database: "Unavailable", configuration: "Could not verify" };
      }
      if (current) setHealth(next);
    };
    void check();
    const timer = window.setInterval(check, 60000);
    return () => { current = false; window.clearInterval(timer); };
  }, []);
  return (
    <section className="panel system-status-panel" aria-label="Current system status"><div className="panel-heading"><div><h2>Service health</h2><p>Live checks update automatically every minute.</p></div></div>
      <p className="system-status-message" id="system-status" data-status={health.state}><i className="online-dot"></i><span>{health.label}</span></p>
      <div className="system-service-list"><div><span>Authentication</span><strong id="auth-service-status">{health.auth}</strong></div><div><span>Database</span><strong id="database-service-status">{health.database}</strong></div><div><span>Supabase configuration</span><strong id="configuration-service-status">{health.configuration}</strong></div></div></section>
  );
}

// Aggregate discovery activity. The RPC enforces verified administrator access.
function Journey() {
  const { client } = useAdmin();
  const [stages, setStages] = useState<[string, number][]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true);
    setStatus("Loading activity…");
    try {
      setStages(await loadJourney(client));
      setStatus("Unique students per stage over the last 14 days. Stages may occur in a different order; these are activity counts, not a conversion rate. Browser privacy preferences are respected.");
    } catch (error) { setStatus(journeyError(error)); }
    setBusy(false);
  }, [client]);
  useEffect(() => { void refresh(); }, [refresh]);
  return (
    <section className="panel" aria-labelledby="journey-title"><div className="panel-heading"><div><h2 id="journey-title">Discovery to booking</h2><p>Find where students need more help.</p></div><button className="review-button" type="button" id="journey-refresh" disabled={busy} onClick={() => void refresh()}>Refresh activity</button></div>
      <p id="journey-status" role="status" aria-live="polite">{status}</p><div id="journey-metrics" aria-busy={busy || undefined}>{stages.map(([label, count]) => <p key={label}>{label}: <strong>{count}</strong></p>)}</div></section>
  );
}

function Meter({ name, title, usage, limit }: { name: string; title: string; usage?: number; limit?: number }) {
  const { label, percentage, status } = quota(usage, limit);
  const known = usage !== undefined;
  return (
    <article className="operations-metric"><span>{title}</span><strong id={`operations-${name}-usage`}>{known ? formatBytes(usage) : "—"}</strong><small id={`operations-${name}-limit`}>{known ? label : "Configured quota unavailable"}</small>
      {known && percentage !== null && <div className="operations-meter" id={`operations-${name}-meter`} role="img" aria-label={`${percentage.toFixed(1)} percent of configured quota used`} data-status={status}><span style={{ width: `${Math.min(100, percentage)}%` }}></span></div>}</article>
  );
}
function Operations({ visible }: { visible: boolean }) {
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [status, setStatus] = useState("Waiting for the first telemetry sample…");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    setBusy(true);
    setStatus("Loading database telemetry…");
    try {
      const response = await fetch("/api/admin-observability", { cache: "no-store", credentials: "same-origin" });
      const result = await response.json() as Telemetry & { error?: string };
      if (!response.ok) throw new Error(result.error || `Telemetry request failed (${response.status}).`);
      const current = result.analysis?.current;
      setTelemetry(result);
      setFailed(false);
      setStatus(current ? `Latest sample ${new Date(current.sampled_at).toLocaleString()} · Auth ${current.auth_ok ? "OK" : "FAIL"} (${current.auth_probe_ms}ms) · DB ${current.database_ok ? "OK" : "FAIL"} (${current.database_probe_ms}ms)`
        : "No telemetry samples yet. Apply the system telemetry migration and schedule its collector.");
    } catch (error) {
      console.error("Could not load capacity and failure signals.", error);
      setFailed(true);
      setStatus(errorMessage(error, "System telemetry is temporarily unavailable."));
    }
    setBusy(false);
  }, []);
  // Telemetry loads only while this section is on screen.
  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = window.setInterval(refresh, 300000);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [visible, refresh]);
  const analysis = telemetry?.analysis, current = analysis?.current, samples = analysis?.sampleCount ?? 0;
  const recent = (current ? [...(telemetry?.samples || [])] : []).sort((a, b) => Date.parse(b.sampled_at) - Date.parse(a.sampled_at)).slice(0, 12);
  const probe = (sample: Sample) => `Auth ${sample.auth_ok ? "OK" : "FAIL"} · DB ${sample.database_ok ? "OK" : "FAIL"}`;
  return (
    <section className="panel operations-panel" aria-labelledby="operations-title">
      <div className="panel-heading"><div><h2 id="operations-title">Capacity &amp; failure signals</h2><p>Trend-based indicators from database telemetry; not a prediction of application-code defects.</p></div><button className="review-button" id="operations-refresh" type="button" disabled={busy} onClick={() => void refresh()}>Refresh telemetry</button></div>
      <p className="operations-updated" id="operations-updated" role="status" aria-live="polite">{status}</p>
      <div className="operations-metrics" aria-label="Current Supabase resource usage">
        <Meter name="database" title="Database footprint" usage={current?.database_bytes} limit={telemetry?.limits?.databaseBytes} />
        <Meter name="storage" title="Storage object bytes" usage={current?.storage_bytes} limit={telemetry?.limits?.storageBytes} />
        <article className="operations-metric"><span>Active database connections</span><strong id="operations-connections">{current ? `${current.active_connections} / ${current.max_connections}` : "—"}</strong><small>Compared with PostgreSQL max_connections</small></article>
        <article className="operations-metric"><span>Forecast quality</span><strong id="operations-sample-window">{!current ? "Insufficient history" : samples >= 3 ? `${samples} samples · ${analysis!.windowHours.toFixed(1)}h` : `Insufficient history · ${samples}/3`}</strong><small>5-minute samples; 24-hour trend window</small></article>
      </div>
      <div className="operations-alerts" id="operations-alerts" aria-live="polite">
        {failed ? <p className="operations-alert" data-severity="warning">Check that the telemetry migration is applied, the server role key is configured, and the five-minute collector is scheduled.</p>
          : current && analysis?.alerts?.length ? analysis.alerts.map(alert => <p className="operations-alert" data-severity={alert.severity} key={alert.message}>{alert.severity === "critical" ? "Critical" : "Warning"} · {alert.message}</p>)
            : <p>{samples < 3 ? "No active capacity alert. At least 3 samples are needed before trend forecasts are available." : "No configured capacity threshold is currently forecast to be crossed."}</p>}
      </div>
      <div className="operations-history-wrap"><h3>Recent samples</h3><div className="operations-history-scroll"><table className="operations-history"><thead><tr>{["Sampled", "Database", "Storage", "Connections", "Auth / DB probe"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody id="operations-history">{recent.length ? recent.map(sample => (
          <tr key={sample.sampled_at}><td>{new Date(sample.sampled_at).toLocaleString()}</td><td>{formatBytes(sample.database_bytes)}</td><td>{formatBytes(sample.storage_bytes)}</td><td>{sample.active_connections} / {sample.max_connections}</td><td>{probe(sample)}</td></tr>))
          : <tr><td colSpan={5}>No telemetry yet. Start the collector to record samples.</td></tr>}</tbody></table></div></div>
      <p className="operations-disclaimer">Usage is measured from PostgreSQL and Storage metadata. Supabase plan quotas are not exposed by the Management API; configure your plan limits server-side to enable quota percentages and runway estimates. Storage bytes are an object-metadata estimate, not a billing statement. Forecasts are deterministic trend/threshold alerts, not ML and not a substitute for application error tracking.</p>
    </section>
  );
}
export function StatusSection({ visible }: { visible: boolean }) {
  return (
    <>
      <Heading id="activity-title" eyebrow="System" title="System status">Current availability of Skill Flex services.</Heading>
      <ServiceHealth /><Journey /><Operations visible={visible} />
      <footer className="page-footer"><span>© 2026 Skill Flex. Built for student communities.</span></footer>
    </>
  );
}
