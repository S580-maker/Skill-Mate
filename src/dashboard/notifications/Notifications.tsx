// The bell's unread badge and the Notifications dialog: open the linked
// booking, chat or board, mark as read and delete, by button or by swipe.
// Ported from notifications.js.
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { Modal } from "../account/Modal";
import { useBookings } from "../bookings/state";
import { useDashboard } from "../Dashboard";
import { GridState } from "../marketplace/parts";
import { useMessages } from "../messages/state";
import { countUnread, loadNotices, markRead, NOTICE_PAGE, removeNotice, type Notice, type NotificationsClient } from "./data";

const POLL_MS = 60000;
const RING_MS = 1000;

export function Notifications() {
  const { profile, env, navigate, setBell } = useDashboard();
  const { showBooking } = useBookings();
  const { openChat, refresh: refreshMessages } = useMessages();
  const client = (env.skillflexSupabase ?? null) as unknown as NotificationsClient | null;
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notice[] | null>(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [count, setCount] = useState(0);
  const [ringing, setRinging] = useState(false);
  const known = useRef<number | null>(null);
  const countRequest = useRef(0);
  const loadRequest = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const refreshCount = useCallback(async () => {
    if (!client) return;
    const request = ++countRequest.current;
    try {
      const next = await countUnread(client, profile.id);
      if (request !== countRequest.current) return;
      if (known.current !== null && next > known.current) setRinging(true);
      known.current = next;
      setCount(next);
    } catch (error) { console.error("Could not refresh the unread notification count.", error); }
  }, [client, profile.id]);
  useEffect(() => {
    const check = () => { if (!document.hidden) void refreshCount(); };
    check();
    const timer = window.setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, [refreshCount]);
  useEffect(() => {
    if (!ringing) return;
    const timer = window.setTimeout(() => setRinging(false), RING_MS);
    return () => window.clearTimeout(timer);
  }, [ringing]);
  // Shows a change at once; the next server count corrects it.
  const shiftCount = (by: number) => { if (known.current !== null) { known.current = Math.max(0, known.current + by); setCount(known.current); } };

  const load = useCallback(async (reset: boolean) => {
    if (!client) return;
    const request = ++loadRequest.current;
    setLoading(true);
    setFailed(false);
    setStatus("Loading notifications…");
    try {
      const page = await loadNotices(client, profile.id, reset ? 0 : itemsRef.current?.length ?? 0);
      if (request !== loadRequest.current) return;
      const kept = reset ? [] : itemsRef.current ?? [];
      const next = [...kept, ...page.filter(item => !kept.some(other => other.id === item.id))];
      setItems(next);
      setMore(page.length === NOTICE_PAGE);
      setStatus(next.length ? "Swipe right to read, left or down to dismiss." : "No notifications yet.");
      void refreshCount();
    } catch (error) {
      if (request !== loadRequest.current) return;
      console.error("Could not load notifications.", error);
      setFailed(true);
      setStatus("Could not load notifications. Please try again.");
    }
    setLoading(false);
  }, [client, profile.id, refreshCount]);

  const show = useCallback(() => { setOpen(true); void load(true); }, [load]);
  useEffect(() => setBell({ count, ringing, open: show }), [count, ringing, show, setBell]);

  // Applies a change to one row, saves it, and puts the row back on failure.
  const change = async (item: Notice, apply: (list: Notice[]) => Notice[], undo: (list: Notice[]) => Notice[], save: () => Promise<void>, done: string, failure: string) => {
    if (saving.has(item.id)) return;
    const counted = !item.read_at && item.kind !== "message";
    setSaving(ids => new Set(ids).add(item.id));
    setItems(list => list && apply(list));
    if (counted) shiftCount(-1);
    try {
      await save();
      setStatus(itemsRef.current?.length ? done : "No notifications yet.");
      void refreshCount();
    } catch (error) {
      console.error(failure, error);
      setItems(list => list && undo(list));
      if (counted) shiftCount(1);
      setStatus(failure);
    } finally { setSaving(ids => { const next = new Set(ids); next.delete(item.id); return next; }); }
  };
  const read = (item: Notice) => {
    if (!client || item.read_at) return;
    const at = new Date().toISOString();
    const set = (read_at: string | null) => (list: Notice[]) => list.map(other => other.id === item.id ? { ...other, read_at } : other);
    void change(item, set(at), set(null), async () => {
      await markRead(client, profile.id, item, at);
      if (item.kind === "message") void refreshMessages().catch(error => console.error("Chats could not be refreshed.", error));
    }, "Notification marked as read.", "Could not mark this notification as read. Try again.");
  };
  const remove = (item: Notice) => {
    if (!client) return;
    const newestFirst = (a: Notice, b: Notice) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
    void change(item, list => list.filter(other => other.id !== item.id), list => list.some(other => other.id === item.id) ? list : [...list, item].sort(newestFirst),
      () => removeNotice(client, profile.id, item.id), "Notification deleted.", "Could not delete this notification. Try again.");
  };
  const leave = (action: () => void) => () => { setOpen(false); action(); };

  return (
    <Modal id="notifications-modal" open={open} onClose={() => setOpen(false)} labelledBy="notifications-title">
      <h2 id="notifications-title">Notifications</h2>
      <p id="notifications-status" role="status" aria-live="polite">{status}</p>
      {!items && !failed && <GridState variant="notifications" load={{ state: "loading" }} />}
      <ul id="notifications-list" className="notifications-list">
        {items?.map(item => <NoticeRow key={item.id} item={item} saving={saving.has(item.id)} onRead={() => read(item)} onRemove={() => remove(item)}
          onRequests={leave(() => navigate("requests", { focusHeading: true }))}
          onBooking={leave(() => void showBooking(item.booking_id!))} onChat={leave(() => void openChat(item.conversation_id!))} />)}
      </ul>
      <button id="notifications-more" className="button button-outline" type="button" hidden={!more && !failed} disabled={loading} onClick={() => void load(!items)}>{failed ? "Try again" : "Load more"}</button>
    </Modal>
  );
}

const SWIPE_ACT = 80;
const SWIPE_MAX = 132;
type RowProps = { item: Notice; saving: boolean; onRead(): void; onRemove(): void; onRequests(): void; onBooking(): void; onChat(): void };

function NoticeRow({ item, saving, onRead, onRemove, onRequests, onBooking, onChat }: RowProps) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [swipe, setSwipe] = useState<{ direction: "left" | "right" | "down"; distance: number } | null>(null);
  const measure = (event: PointerEvent) => {
    const x = event.clientX - start.current!.x, y = event.clientY - start.current!.y;
    if (y > 8 && y > Math.abs(x) * 1.2) return { direction: "down" as const, distance: Math.min(SWIPE_MAX, y) };
    if (Math.abs(x) >= 8 && Math.abs(x) > Math.abs(y) * 1.2) return { direction: x > 0 ? "right" as const : "left" as const, distance: Math.min(SWIPE_MAX, Math.abs(x)) };
    return null;
  };
  const down = (event: PointerEvent<HTMLLIElement>) => {
    if (!event.isPrimary || event.button > 0 || (event.target as Element).closest("button")) return;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const move = (event: PointerEvent) => { if (start.current?.id === event.pointerId) setSwipe(measure(event)); };
  const finish = (event: PointerEvent, cancelled = false) => {
    if (start.current?.id !== event.pointerId) return;
    const result = cancelled ? null : measure(event);
    start.current = null;
    setSwipe(null);
    if (!result || result.distance < SWIPE_ACT) return;
    if (result.direction === "right") onRead(); else onRemove();
  };
  const offset = swipe ? { "--swipe-distance": swipe.direction === "down" ? "0px" : `${swipe.direction === "left" ? -swipe.distance : swipe.distance}px`, "--swipe-y": swipe.direction === "down" ? `${swipe.distance}px` : "0px" } as React.CSSProperties : undefined;
  const link = (label: string, onClick: () => void) => <button className="button button-outline button-small" type="button" onClick={onClick}>{label}</button>;
  return (
    <li className={["notification-item", item.read_at && "is-read", saving && "is-saving", swipe && "is-swiping"].filter(Boolean).join(" ")} data-notification-id={item.id} data-swipe={swipe?.direction}
      onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={event => finish(event, true)}>
      <div className="notification-content" style={offset}>
        <h3>{item.title}</h3>
        <p>{item.kind !== "message" ? item.body : item.unreadMessages && !item.read_at ? `${item.unreadMessages} unread ${item.unreadMessages === 1 ? "message" : "messages"} in this conversation.` : "Open the conversation to view the latest message."}</p>
        <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
        {item.target_path === "requests" && link("Open campus requests", onRequests)}
        {item.booking_id && link("Open booking", onBooking)}
        {item.conversation_id && link("Open conversation", onChat)}
        <div className="notification-actions">
          {!item.read_at && <button className="button button-outline button-small" type="button" aria-label={`Mark as read: ${item.title}`} disabled={saving} onClick={onRead}>Mark as read</button>}
          <button className="button button-outline button-small notification-delete" type="button" aria-label={`Delete notification: ${item.title}`} disabled={saving} onClick={onRemove}>Delete</button>
        </div>
      </div>
    </li>
  );
}
