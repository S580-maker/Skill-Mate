// How the dashboard's shared state survives failed, slow and overlapping reads.
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { useBookings } from "./bookings/state";
import { Dashboard, type ShellWindow } from "./Dashboard";
import { useDiscovery, useMarketplace } from "./marketplace/state";
import { hasGap, mergeMessages, type Message } from "./messages/data";
import { useMessages } from "./messages/state";
import { Providers } from "./providers";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let failing: Set<string>;
// Holds back the next matching request ("read:bookings", "rpc:name") until opened.
let gates: Record<string, Promise<void>[]>;
function hold(name: string) {
  let open = () => {};
  (gates[name] ??= []).push(new Promise<void>(resolve => { open = resolve; }));
  return () => open();
}

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
});
beforeEach(() => { tables = {}; failing = new Set(); gates = {}; localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "", "/#home"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const offline = { data: null, error: { message: "offline" } };
const from = (table: string) => {
  let work = "read";
  let values: Row = {};
  const result = async () => {
    // The server answers with what it held when the request arrived.
    const rows = [...(tables[table] ?? [])];
    const failed = failing.has(`${work}:${table}`);
    await gates[`${work}:${table}`]?.shift();
    if (failed) return offline;
    if (work === "insert" || work === "upsert") tables[table] = [...(tables[table] ?? []), values];
    return { data: rows, error: null };
  };
  const query: Record<string, unknown> = {
    single: async () => {
      if (table === "messages") return offline;
      return { data: { id: "me", full_name: "Ama", university: "UG", onboarding_completed: true }, error: null };
    },
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve: (value: unknown) => void, reject: (error: unknown) => void) => result().then(resolve, reject),
  };
  for (const name of ["select", "order", "limit", "range", "in", "or", "is", "neq", "lt", "gt", "eq"]) query[name] = () => query;
  query.abortSignal = () => query;
  for (const name of ["insert", "upsert", "update", "delete"]) query[name] = (row: Row) => { work = name; values = row; return query; };
  return query;
};
const client = {
  auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
  from,
  rpc: async (name: string) => { await gates[`rpc:${name}`]?.shift(); return failing.has(`rpc:${name}`) ? offline : { data: [], error: null }; },
  storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
};

let bookings: ReturnType<typeof useBookings>;
let messages: ReturnType<typeof useMessages>;
let market: ReturnType<typeof useMarketplace>;
let discovery: ReturnType<typeof useDiscovery>;
let dataRenders = 0;
function DataProbe() { bookings = useBookings(); messages = useMessages(); market = useMarketplace(); dataRenders++; return null; }
function SearchProbe() { discovery = useDiscovery(); return null; }

const settle = () => act(async () => { for (let i = 0; i < 15; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
async function mount(strict = false) {
  const env = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {}, location: { replace() {} },
    setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
  } as unknown as ShellWindow;
  const page = <Dashboard window={env} sections={{ home: <><DataProbe /><SearchProbe /></> }} wrapper={Providers} />;
  render(strict ? <StrictMode>{page}</StrictMode> : page);
  await settle();
}
const booking = (status: string): Row => ({ id: "b1", service_id: "s1", provider_id: "me", customer_id: "c1", service_title: "Logo", status, scheduled_at: "2030-01-01T00:00:00Z" });
const chat = { conversation_id: "c1", other_user_id: "p1", other_user_name: "Kofi" };
const message = (id: string, senderId: string, day: number, extra: Partial<Message> = {}): Message => ({
  id, senderId, sender: senderId, text: id, createdAt: new Date(Date.UTC(2026, 0, day)).toISOString(), readAt: null, deliveredAt: null, replyTo: null, ...extra } as Message);

test("chats recover on Retry after a failed first load", async () => {
  failing.add("read:conversation_directory");
  tables.conversation_directory = [chat];
  await mount();
  expect(messages.load.state).toBe("failed");
  await act(async () => { await messages.refresh(); });
  expect(messages.load.state).toBe("failed");
  failing.clear();
  await act(async () => { await messages.refresh(); });
  expect([messages.load.state, messages.chats.length]).toEqual(["ready", 1]);
});

test("a failed refresh keeps loaded chats", async () => {
  tables.conversation_directory = [chat];
  await mount();
  failing.add("read:conversation_directory");
  await act(async () => { await messages.refresh(); });
  expect([messages.load.state, messages.chats.length]).toEqual(["ready", 1]);
});

test("bookings recover when a later reload succeeds", async () => {
  tables.booking_directory = [booking("pending")];
  failing.add("read:booking_directory");
  await mount();
  expect(bookings.load.state).toBe("failed");
  failing.clear();
  await act(async () => { await bookings.refresh(); });
  expect([bookings.load.state, bookings.bookings.length]).toEqual(["ready", 1]);
});

test("a slow older bookings read does not replace a newer one", async () => {
  tables.booking_directory = [booking("pending")];
  await mount();
  const open = hold("read:booking_directory");
  let slow: Promise<unknown>;
  await act(async () => { slow = bookings.refresh(); });
  tables.booking_directory = [booking("cancelled")];
  await act(async () => { await bookings.refresh(); });
  await act(async () => { open(); await slow; });
  expect(bookings.bookings[0].status).toBe("Cancelled");
});

test("a read during a booking change keeps the change, and a failed change is undone", async () => {
  tables.booking_directory = [booking("pending")];
  await mount();
  const open = hold("rpc:update_booking_status");
  failing.add("rpc:update_booking_status");
  await act(async () => { bookings.setStatus(bookings.bookings[0], "Declined"); });
  await act(async () => { await bookings.refresh(); });
  expect(bookings.bookings[0].status).toBe("Declined");
  await act(async () => { open(); });
  await settle();
  const undone = bookings.bookings[0].status;
  await act(async () => { await bookings.refresh(); });
  expect(bookings.bookings[0].status).toBe(undone);
  expect(undone).not.toBe("Declined");
});

test("a refresh during a save keeps the heart, before and after the save", async () => {
  tables.provider_directory = [{ provider_id: "p1", full_name: "Kofi", university: "UG", service_id: "s1", service_title: "Logo", category: "Design", price: 5, currency: "GHS" }];
  await mount();
  const open = [hold("upsert:saved_services"), hold("insert:saved_services")];
  await act(async () => { market.toggleSaved("p1"); });
  await act(async () => { await market.refresh(); });
  expect(market.saved).toEqual(["p1"]);
  // This read begins before the save finishes and answers after it.
  const openRead = hold("read:saved_services");
  let slow: Promise<unknown>;
  await act(async () => { slow = market.refresh(); });
  await act(async () => { open.forEach(done => done()); });
  await settle();
  await act(async () => { openRead(); await slow; });
  expect([market.saved, tables.saved_services.length]).toEqual([["p1"], 1]);
});

test("the newest page keeps older messages, unsent messages and receipts", () => {
  const shown = [message("theirs", "p1", 1), message("mine", "me", 2), message("new", "p1", 5, { readAt: "read" }), message("unsent", "me", 6, { sendStatus: "failed" })];
  const merged = mergeMessages(shown, [message("new", "p1", 5)]);
  expect(merged.map(item => item.id)).toEqual(["theirs", "mine", "new", "unsent"]);
  expect(merged[2].readAt).toBe("read");
});

test("after a gap, paging continues from the new page", () => {
  const page = Array.from({ length: 30 }, (_, index) => message(`n${index}`, "p1", 100 + index));
  const shown = [message("old", "p1", 1), message("unsent", "me", 2, { sendStatus: "failed" })];
  expect(hasGap(shown, page)).toBe(true);
  const ids = mergeMessages(shown, page).map(item => item.id);
  expect(ids).not.toContain("old");
  expect(ids).toContain("unsent");
});

test("a refresh leaves an unsent message in the saved outbox", async () => {
  tables.conversation_directory = [chat];
  await mount();
  await act(async () => { messages.send("c1", "Hello"); });
  await settle();
  const saved = () => JSON.parse(localStorage.getItem("skillflex-pending-messages:me") || "[]").map((item: { text: string }) => item.text);
  expect(saved()).toEqual(["Hello"]);
  await act(async () => { await messages.refresh(); });
  expect(saved()).toEqual(["Hello"]);
  expect(messages.chats[0].messages.map(item => item.text)).toEqual(["Hello"]);
});

test("a draft is saved once per change, also in StrictMode", async () => {
  tables.conversation_directory = [chat];
  await mount(true);
  const write = vi.spyOn(Storage.prototype, "setItem");
  await act(async () => { messages.setDraft("c1", "Hi"); messages.setDraft("c2", "Yo"); });
  expect(write.mock.calls.filter(([key]) => key.startsWith("skillflex-chat-drafts"))).toHaveLength(2);
  expect([messages.draft("c1"), messages.draft("c2")]).toEqual(["Hi", "Yo"]);
});

test("typing in search does not re-render what uses only data", async () => {
  await mount();
  const before = dataRenders;
  await act(async () => { discovery.setQuery("logo"); });
  expect(discovery.query).toBe("logo");
  expect(dataRenders).toBe(before);
});

test("bookings refresh when the student returns to the tab, only on pages that show them", async () => {
  tables.booking_directory = [];
  await mount();
  expect(bookings.bookings).toHaveLength(0);
  tables.booking_directory = [{ id: "b1", service_id: "s1", provider_id: "me", customer_id: "c", service_title: "X", status: "pending", scheduled_at: "2027-01-01T00:00:00Z" }];
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(bookings.bookings).toHaveLength(1);
});
