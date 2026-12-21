// "Book with friends": open group bookings for a provider, joining and leaving,
// and starting a group. Ported from renderGroups, the #group-grid click handler
// and the #group-form handler in user.js.
import { createContext, useCallback, useContext, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Modal } from "../account/Modal";
import { useActions } from "../actions";
import { formatDate } from "../bookings/BookingCard";
import { localDateInputValue, parseLocalAppointment } from "../bookings/data";
import { useBookings } from "../bookings/state";
import { useDashboard } from "../Dashboard";
import { getCategoryIcon } from "../marketplace/catalog";
import { loadAllRows, type MarketplaceClient } from "../marketplace/data";
import { currency, GridState, priceLabel } from "../marketplace/parts";
import { useMarketplace } from "../marketplace/state";
import { useMessages } from "../messages/state";
import type { EditorClient } from "../provider/ServiceEditor";

type Group = { id: string; hostId: string; providerId: string; service: string; title: string; host: string; date: string; capacity: number; joined: number; price: number; joinedByMe: boolean };
type Load = { state: "loading" | "failed" | "ready" };

async function loadGroups(client: MarketplaceClient, me: string): Promise<Group[]> {
  const [groups, joined] = await Promise.all([
    loadAllRows(() => client.from("group_directory").select("*").in("status", ["open", "full"]).order("scheduled_at", { ascending: true }).order("id", { ascending: true })),
    loadAllRows(() => client.from("group_booking_members").select("group_booking_id").eq("student_id", me).order("group_booking_id", { ascending: true })),
  ]);
  if (groups.error) throw groups.error;
  if (joined.error) throw joined.error;
  const mine = new Set((joined.data || []).map(row => row.group_booking_id));
  return (groups.data || []).map(row => ({
    id: String(row.id), hostId: String(row.host_id), providerId: String(row.provider_id), service: String(row.service_title), title: String(row.title), host: String(row.host_name),
    date: localDateInputValue(new Date(String(row.scheduled_at))), capacity: Number(row.capacity), joined: Number(row.member_count), price: Number(row.proposed_price_per_person), joinedByMe: mine.has(row.id),
  }));
}

const GroupsContext = createContext<{ openGroups(providerId: string): void } | null>(null);
export function useGroups() {
  const value = useContext(GroupsContext);
  if (!value) throw new Error("useGroups must be used inside <GroupsProvider>.");
  return value;
}

export function GroupsProvider({ children }: { children: ReactNode }) {
  const { profile } = useDashboard();
  const { run, showToast } = useActions();
  const { client: readClient, load: market, blocked } = useMarketplace();
  const { refresh: refreshBookings } = useBookings();
  const { openWith } = useMessages();
  const client = readClient as (MarketplaceClient & EditorClient) | null;
  const [providerId, setProviderId] = useState("");
  const [creating, setCreating] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [pending, setPending] = useState<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    try {
      if (!client) throw new Error("Supabase is not available.");
      setGroups(await loadGroups(client, profile.id));
      setLoad({ state: "ready" });
    } catch (error) {
      console.error("Group bookings failed to load.", error);
      // Keep a list that is already on screen.
      setLoad(current => current.state === "ready" ? current : { state: "failed" });
    }
  }, [client, profile.id]);
  const openGroups = useCallback((id: string) => { setProviderId(id); setLoad({ state: "loading" }); void refresh(); }, [refresh]);

  const value = useMemo(() => ({ openGroups }), [openGroups]);

  const providers = market.state === "ready" ? market.data.providers : [];
  const provider = providers.find(item => item.id === providerId);
  const visible = groups.filter(group => group.providerId === providerId && !blocked.includes(group.providerId) && group.date >= localDateInputValue());

  const toggle = (group: Group) => {
    if (!client || pending.has(group.id)) return;
    const leaving = group.joinedByMe;
    const replace = (next: Group) => setGroups(list => list.map(item => item.id === group.id ? next : item));
    setPending(ids => new Set(ids).add(group.id));
    void run(async () => {
      const { error } = await client.rpc(leaving ? "leave_group_booking" : "join_group_booking", { p_group_id: group.id });
      if (error) throw error;
      showToast(!leaving ? "You’re in! Message the host to coordinate your group booking."
        : group.hostId === profile.id ? "You cancelled the group booking. Members and the provider have been notified." : "You’ve left the group. Your place is free for another student.");
      await Promise.all([refresh(), refreshBookings()]);
    }, "Could not update your group booking.", {
      optimistic: () => replace({ ...group, joinedByMe: !leaving, joined: Math.max(1, Math.min(group.capacity, group.joined + (leaving ? -1 : 1))) }),
      rollback: () => replace(group),
    }).finally(() => setPending(ids => { const next = new Set(ids); next.delete(group.id); return next; }));
  };

  return (
    <GroupsContext.Provider value={value}>
      {children}
      <Modal id="groups-modal" open={Boolean(providerId)} onClose={() => setProviderId("")} labelledBy="groups-title">
        <p className="eyebrow">BETTER TOGETHER</p><h2 id="groups-title">Book with friends</h2><p className="modal-description">Join a group for this provider or suggest a group of your own. Confirm the price together before booking.</p>
        <div className="group-grid" id="group-grid">{load.state !== "ready" ? <GridState load={load} retry={() => openGroups(providerId)} /> : visible.length ? visible.map(group => {
          const full = group.joined >= group.capacity;
          return (
            <article className="group-card" key={group.id}><div className="group-card-heading"><span className="group-icon">{getCategoryIcon(provider?.category || "Other")}</span><span className="group-open">{full ? "Full" : "Open to join"}</span></div><h3>{group.title}</h3><p>{group.service} <span>· hosted by {group.host}</span></p><div className="group-date">{formatDate(group.date)}</div>
              <div className="group-progress"><span style={{ width: `${Math.min(100, group.joined / group.capacity * 100)}%` }}></span></div><div className="group-seats"><span>{group.joined} of {group.capacity} students joined</span><strong>{currency(group.price)} <small>/ person</small></strong></div>
              <button className={`button ${group.joinedByMe ? "button-joined" : "button-outline"} group-join`} type="button" data-join-group={group.id} disabled={pending.has(group.id) || (full && !group.joinedByMe)} onClick={() => toggle(group)}>{group.joinedByMe ? "✓ You’re in — leave group" : full ? "Group is full" : "Join group"}</button>
              <button className="group-message-link" type="button" onClick={() => { setProviderId(""); void openWith(group.providerId, provider?.name || "Student"); }}>Ask {provider?.name || "provider"} a question</button></article>
          );
        }) : <div className="empty-card"><strong>No open groups yet</strong><small>Start one and invite students on your campus.</small></div>}</div>
        <button className="button button-primary" type="button" data-open="group-modal" onClick={() => setCreating(true)}>Start a group</button>
      </Modal>
      <CreateGroupDialog open={creating} providerId={providerId} client={client} onClose={() => setCreating(false)} onCreated={async () => {
        setCreating(false);
        showToast("Group booking created. You’re the host!");
        await Promise.all([refresh(), refreshBookings()]);
      }} />
    </GroupsContext.Provider>
  );
}

const suggestedPrice = (price: number) => String(Math.max(1, Math.round(price * 0.85)));

function CreateGroupDialog({ open, providerId, client, onClose, onCreated }: { open: boolean; providerId: string; client: EditorClient | null; onClose(): void; onCreated(): Promise<void> }) {
  const { profile } = useDashboard();
  const { run, showToast } = useActions();
  const { load, blocked } = useMarketplace();
  const [saving, setSaving] = useState(false);
  const data = load.state === "ready" ? load.data : null;
  const services = (data?.services || []).filter(service => service.active && service.groups && service.providerId !== profile.id && !blocked.includes(service.providerId));
  const first = services.find(service => service.providerId === providerId) || services[0];
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    const elements = event.currentTarget.elements;
    const value = (id: string) => (elements.namedItem(id) as HTMLInputElement).value.trim();
    const service = services.find(item => item.id === value("group-service"));
    if (!client || !service || saving) return;
    const at = parseLocalAppointment(value("group-date"), "12:00");
    if (!at || at <= new Date()) { showToast("Choose a future group booking date."); return; }
    const price = Number(value("group-price"));
    if (!Number.isFinite(price) || price < 1) { showToast("Enter a valid proposed price per student."); return; }
    const message = value("group-message");
    setSaving(true);
    void run(async () => {
      const { error } = await client.rpc("create_group_booking", {
        p_service_id: service.id, p_title: (message.length >= 3 ? message : `${service.title} group booking`).slice(0, 100), p_invite_message: message,
        p_scheduled_at: at.toISOString(), p_capacity: Number(value("group-capacity")), p_price: price,
      });
      if (error) throw error;
      await onCreated();
    }, "Could not create the group booking.").finally(() => setSaving(false));
  };
  return (
    <Modal id="group-modal" open={open} onClose={onClose} onSubmit={submit}>
      <p className="eyebrow">MAKE IT A GROUP BOOKING</p><h2>Book as a group</h2><p className="modal-description">Choose a service, invite classmates, and suggest what each person should pay.</p>
      <label>Choose a service<select id="group-service" required defaultValue={first?.id} onChange={event => {
        const service = services.find(item => item.id === event.target.value);
        if (service) (event.target.form!.elements.namedItem("group-price") as HTMLInputElement).value = suggestedPrice(service.price);
      }}>{services.map(service => <option key={service.id} value={service.id}>{service.title} · {priceLabel(service)} · {data?.providers.find(item => item.id === service.providerId)?.name || "Student"}</option>)}</select></label>
      <div className="form-row"><label>Group size<select id="group-capacity" defaultValue="4">{[3, 4, 5, 6, 8].map(size => <option key={size} value={size}>Up to {size} students</option>)}</select></label><label>Preferred date<input id="group-date" type="date" required min={localDateInputValue()} defaultValue={localDateInputValue(tomorrow)} /></label></div>
      <label>Suggested price per person (GH₵)<input id="group-price" type="number" min="1" step="1" required defaultValue={first ? suggestedPrice(first.price) : ""} /></label>
      <label><span>Invite message <span className="label-hint">(optional)</span></span><input id="group-message" maxLength={100} placeholder="Need your laptop cleaned? Join our group." /></label>
      <button className="button button-primary modal-submit" type="submit" disabled={saving || !services.length} aria-busy={saving || undefined}>Post group booking</button><small className="modal-footnote">Your price is a suggestion. Confirm the final price and appointment details with the provider.</small>
    </Modal>
  );
}
