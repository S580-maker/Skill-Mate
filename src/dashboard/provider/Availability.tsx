// "Your availability" on My listings: weekly hours, time zone, appointment
// length and days off. Ported from the #availability-form code in
// marketplace-growth.js.
import { useEffect, useState, type FormEvent } from "react";
import { validSchedule } from "../../lib/marketplace-growth-utils";
import { useDashboard } from "../Dashboard";
import type { OwnSchedule } from "../marketplace/data";
import { useMarketplace } from "../marketplace/state";
import type { EditorClient } from "./ServiceEditor";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LENGTHS: [number, string][] = [[15, "15 minutes"], [30, "30 minutes"], [45, "45 minutes"], [60, "1 hour"], [90, "90 minutes"], [120, "2 hours"], [180, "3 hours"], [240, "4 hours"]];
type Day = { on: boolean; start: string; end: string };
type Draft = { published: boolean; timezone: string; length: number; daysOff: string; week: Day[] };

function toDraft(schedule: OwnSchedule | null): Draft {
  return {
    published: Boolean(schedule?.is_published),
    timezone: schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Accra",
    length: schedule?.slot_minutes || 60,
    daysOff: (schedule?.blocked_dates || []).join(", "),
    week: DAYS.map((_, day) => {
      const hours = schedule?.weekly_hours.find(item => item.day === day);
      return { on: Boolean(hours), start: hours?.start || "09:00", end: hours?.end || "17:00" };
    }),
  };
}

const realDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export function Availability() {
  const { profile } = useDashboard();
  const { load, client: readClient, putOwnSchedule } = useMarketplace();
  const client = readClient as unknown as EditorClient | null;
  const data = load.state === "ready" ? load.data : null;
  const schedule = data?.ownSchedule ?? null;
  const available = Boolean(data?.schedulesAvailable);
  const [draft, setDraft] = useState(() => toDraft(schedule));
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ message: string; error?: boolean } | null>(null);
  // Loaded hours fill the form, but never over unsaved edits.
  useEffect(() => { if (!status) setDraft(toDraft(schedule)); }, [schedule, status]);

  const edit = (patch: Partial<Draft>) => { setDraft(current => ({ ...current, ...patch })); setStatus("Unsaved changes"); };
  const editDay = (day: number, patch: Partial<Day>) => edit({ week: draft.week.map((item, index) => index === day ? { ...item, ...patch } : item) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || saving) return;
    const next: OwnSchedule & { provider_id: string; blocked_dates: string[] } = {
      provider_id: profile.id, timezone: draft.timezone.trim(), slot_minutes: draft.length, is_published: draft.published,
      weekly_hours: draft.week.flatMap((item, day) => item.on ? [{ day, start: item.start, end: item.end }] : []),
      blocked_dates: draft.daysOff.split(",").map(item => item.trim()).filter(Boolean),
    };
    if (!validSchedule(next) || (next.is_published && !next.weekly_hours.length) || !next.blocked_dates.every(realDate)) {
      setResult({ message: "Check the time zone, working hours and dates off. Each day must fit a full appointment.", error: true });
      return;
    }
    setSaving(true);
    setStatus(next.is_published ? "Publishing…" : "Saving privately…");
    setResult({ message: "Saving…" });
    try {
      const { error } = await client.rpc("save_provider_availability", {
        p_timezone: next.timezone, p_slot_minutes: next.slot_minutes, p_weekly_hours: next.weekly_hours,
        p_blocked_dates: next.blocked_dates, p_is_published: next.is_published,
      });
      if (error) throw new Error(["PGRST202", "42P01", "PGRST205"].includes(error.code || "") ? "This feature is not available yet. Please try again later." : error.message);
      putOwnSchedule(next);
      setStatus("");
      setResult({ message: next.is_published ? "Your hours are published. Existing appointments keep their agreed time and length." : "Your hours are saved privately. Students can request a preferred time." });
    } catch (error) {
      console.error("Could not save the provider's hours.", error);
      setStatus("Not saved");
      setResult({ message: (error as Error).message || "Could not save. Your details are still here; please try again.", error: true });
    } finally { setSaving(false); }
  };

  const saved = !data ? "Optional" : schedule ? schedule.is_published ? "Published" : "Saved privately" : available ? "Optional" : "Unavailable";
  const note = result ?? (!data ? null : { message: available ? "Confirmed appointments are removed from your available times. Pending requests still need your reply."
    : "Published hours are not available yet. Students can still request a preferred time." });
  return (
    <details className="panel availability-panel" id="availability-settings">
      <summary className="availability-summary">
        <span className="availability-heading"><strong>Your availability</strong><small>Optional · Set hours students can request</small></span>
        <span className="availability-summary-state" id="availability-summary-status">{status || saved}</span>
      </summary>
      <form id="availability-form" className="availability-form" onSubmit={event => void submit(event)}>
        <label className="availability-enabled"><input id="availability-enabled" type="checkbox" checked={draft.published} onChange={event => edit({ published: event.target.checked })} /><span><strong>Publish available hours</strong><small>Let students choose from your schedule</small></span></label>
        <fieldset className="availability-days"><legend>Weekly hours</legend><p className="availability-hint">Choose the days you’re available, then set the hours.</p><div id="availability-week">
          {draft.week.map((item, day) => (
            <div className="availability-row" data-hours-day={day} key={DAYS[day]}>
              <label className="availability-day-toggle"><input type="checkbox" aria-label={DAYS[day]} checked={item.on} onChange={event => editDay(day, { on: event.target.checked })} /><span aria-hidden="true">{DAYS[day].slice(0, 3)}</span></label>
              <div className="availability-time-range" hidden={!item.on}>
                <input id={`hours-start-${day}`} aria-label={`${DAYS[day]} start`} type="time" value={item.start} disabled={!item.on} required={item.on} onChange={event => editDay(day, { start: event.target.value })} />
                <span aria-hidden="true">to</span>
                <input id={`hours-end-${day}`} aria-label={`${DAYS[day]} end`} type="time" value={item.end} disabled={!item.on} required={item.on} onChange={event => editDay(day, { end: event.target.value })} />
              </div>
            </div>))}
        </div></fieldset>
        <details className="availability-advanced"><summary>Time zone, appointment length &amp; days off</summary>
          <div className="availability-settings-row"><label>Time zone<input id="availability-timezone" required maxLength={80} placeholder="Africa/Accra" value={draft.timezone} onChange={event => edit({ timezone: event.target.value })} /><small>All hours use this time zone.</small></label><label>Appointment length<select id="availability-duration" value={draft.length} onChange={event => edit({ length: Number(event.target.value) })}>{LENGTHS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
          <label className="availability-days-off">Dates off<input id="availability-days-off" placeholder="2026-12-24, 2026-12-25" value={draft.daysOff} onChange={event => edit({ daysOff: event.target.value })} /><small>Separate dates with commas (YYYY-MM-DD).</small></label>
        </details>
        <p className="growth-feedback availability-feedback" id="availability-feedback" role="status" aria-live="polite" data-state={result?.error ? "error" : "info"}>{note?.message}</p>
        <button className="button button-primary" type="submit" disabled={!available || saving}>Save availability</button>
      </form>
    </details>
  );
}
