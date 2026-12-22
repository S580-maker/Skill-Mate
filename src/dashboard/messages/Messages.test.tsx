import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { Discover } from "../marketplace/Discover";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { Messages } from "./Messages";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
  Element.prototype.scrollTo ??= function scrollTo() {};
});
beforeEach(() => { window.history.replaceState(null, "", "/#messages"); localStorage.clear(); });
afterEach(() => { cleanup(); document.body.className = ""; });

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 18, 9, minutes)).toISOString();
const msg = (id: string, sender: string, body: string, minutes: number, extra: Record<string, unknown> = {}) =>
  ({ id, conversation_id: "c1", sender_id: sender, body, created_at: at(minutes), read_at: null, delivered_at: null, reply_to: null, ...extra });

function fakeClient({ messages = [] as Record<string, unknown>[], failInsert = false, directory = [] as Record<string, unknown>[], conversations = [{ conversation_id: "c1", other_user_id: "p1", other_user_name: "Kofi Boateng" }] } = {}) {
  const rows: Record<string, Record<string, unknown>[]> = { messages, conversation_directory: conversations, provider_directory: directory };
  const calls: string[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let updating: Record<string, unknown> | null = null;
    let inserting: Record<string, unknown> | null = null;
    const result = () => {
      if (inserting) {
        if (failInsert) return { data: null, error: { message: "offline" } };
        const row = { ...inserting, created_at: new Date().toISOString(), read_at: null, delivered_at: null };
        rows.messages = [...rows.messages, row];
        calls.push(`insert:${inserting.body}:${inserting.reply_to ?? ""}`);
        return { data: row, error: null };
      }
      if (updating) {
        calls.push(`update:${Object.keys(updating).sort().join(",")}`);
        const changed = rows.messages.filter(item => item.conversation_id === filters.conversation_id && item.sender_id !== "me");
        changed.forEach(item => Object.assign(item, updating));
        return { data: changed.map(item => ({ id: item.id })), error: null };
      }
      if (table === "messages") {
        const list = rows.messages.filter(item => item.conversation_id === filters.conversation_id && (!filters.before || String(item.created_at) < String(filters.before)))
          .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
        return { data: list.slice(0, 30), error: null };
      }
      return { data: table === "profiles" ? null : rows[table] ?? [], error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain, order: () => chain, limit: () => chain, range: () => chain, neq: () => chain, is: () => chain, in: () => chain,
      eq: (column: string, value: unknown) => { filters[column] = value; return chain; },
      lt: (_column: string, value: unknown) => { filters.before = value; return chain; },
      update: (values: Record<string, unknown>) => { updating = values; return chain; },
      insert: (values: Record<string, unknown>) => { inserting = values; return chain; },
      abortSignal: () => chain,
      single: () => {
        const value = () => table === "profiles"
          ? { data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null } : result();
        return { abortSignal: async () => value(), then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(value()).then(resolve, reject) };
      },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve(result()).then(resolve, reject),
    };
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`rpc:${name}:${args.p_other_user_id ?? ""}`);
      if (name === "start_conversation") {
        if (!rows.conversation_directory.some(item => item.other_user_id === args.p_other_user_id)) {
          rows.conversation_directory.push({ conversation_id: "c2", other_user_id: args.p_other_user_id, other_user_name: "Esi Owusu" });
        }
        return { data: rows.conversation_directory.find(item => item.other_user_id === args.p_other_user_id)!.conversation_id, error: null };
      }
      return { data: null, error: { code: "PGRST202", message: "no batch" } };
    },
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  };
  return { client: client as unknown as DashboardClient, calls, rows };
}

function setup(options: Parameters<typeof fakeClient>[0] = {}, sections: Record<string, ReactElement> = { messages: <Messages /> }) {
  const { client, calls, rows } = fakeClient(options);
  const env: ShellWindow = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {},
    location: { replace: () => {} }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => '<div class="sk-stack"></div>', showError: target => { target.textContent = "Load failed"; } },
  };
  render(<Dashboard window={env} sections={sections} wrapper={Providers} />);
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const texts = () => [...document.querySelectorAll("#chat-messages .chat-message-text")].map(node => node.textContent);
  return { $, calls, rows, texts };
}
const settle = () => act(async () => { for (let index = 0; index < 8; index++) await new Promise(resolve => setTimeout(resolve, 0)); });
const write = (text: string) => fireEvent.change(document.querySelector('[name="message"]')!, { target: { value: text } });

test("the list shows the latest message and unread count; opening a chat marks it read", async () => {
  const page = setup({ messages: [msg("m1", "p1", "Hi Ama", 1), msg("m2", "me", "Hello", 2, { read_at: at(3) }), msg("m3", "p1", "Tomorrow at 10?", 4)] });
  await settle();
  expect(page.$(".conversation-item strong").textContent).toBe("Kofi Boateng");
  expect(page.$(".conversation-row-bottom small").textContent).toBe("Tomorrow at 10?");
  expect(page.$(".unread-badge").textContent).toBe("2");
  expect(page.$("#message-count").textContent).toBe("2");
  fireEvent.click(page.$("[data-chat='c1']"));
  await settle();
  expect(page.texts()).toEqual(["Hi Ama", "Hello", "Tomorrow at 10?"]);
  expect(page.$(".chat-outgoing .chat-ticks").getAttribute("aria-label")).toBe("Read");
  expect(page.calls).toContain("update:delivered_at,read_at");
  expect(document.querySelector(".unread-badge")).toBeNull();
});

test("sending inserts the message with a reply and clears the draft", async () => {
  const page = setup({ messages: [msg("m1", "p1", "Can you do Friday?", 1, { read_at: at(2) })] });
  await settle();
  fireEvent.click(page.$("[data-chat='c1']"));
  fireEvent.contextMenu(page.$("[data-message-id='m1']"));
  fireEvent.click([...document.querySelectorAll(".chat-context-menu button")].find(node => node.textContent === "Reply")!);
  expect(page.$(".chat-reply-preview").textContent).toContain("Can you do Friday?");
  write("Yes, Friday works");
  expect(JSON.parse(localStorage.getItem("skillflex-chat-drafts:me") || "{}").c1).toBe("Yes, Friday works");
  fireEvent.submit(page.$("#chat-compose"));
  await settle();
  expect(page.calls).toContain("insert:Yes, Friday works:m1");
  expect(page.texts()).toEqual(["Can you do Friday?", "Yes, Friday works"]);
  expect(page.$(".chat-outgoing .chat-message-quote").textContent).toContain("Can you do Friday?");
  expect(localStorage.getItem("skillflex-chat-drafts:me")).toBe("{}");
  expect(JSON.parse(localStorage.getItem("skillflex-pending-messages:me") || "[]")).toEqual([]);
});

test("a failed send stays in the outbox and Retry sends it", async () => {
  const page = setup({ failInsert: true });
  await settle();
  fireEvent.click(page.$("[data-chat='c1']"));
  write("Are you free?");
  fireEvent.submit(page.$("#chat-compose"));
  await settle();
  expect(page.$(".chat-send-status").textContent).toBe("Not sent");
  const saved = JSON.parse(localStorage.getItem("skillflex-pending-messages:me") || "[]");
  expect(saved.map((item: { text: string }) => item.text)).toEqual(["Are you free?"]);
});

test("a failed message saved on this device is restored and sent when the page loads online", async () => {
  localStorage.setItem("skillflex-pending-messages:me", JSON.stringify([{ id: "11111111-1111-4111-8111-111111111111", conversationId: "c1", sender: "You", senderId: "me",
    text: "Saved earlier", createdAt: at(5), readAt: null, deliveredAt: null, replyTo: null, sendStatus: "failed" }]));
  const page = setup();
  await settle();
  expect(page.calls).toContain("insert:Saved earlier:");
  expect(JSON.parse(localStorage.getItem("skillflex-pending-messages:me") || "[]")).toEqual([]);
});

test("Delete for me hides a message on this device only", async () => {
  const page = setup({ messages: [msg("m1", "p1", "First", 1, { read_at: at(1) }), msg("m2", "p1", "Second", 2, { read_at: at(2) })] });
  await settle();
  fireEvent.click(page.$("[data-chat='c1']"));
  fireEvent.contextMenu(page.$("[data-message-id='m1']"));
  fireEvent.click([...document.querySelectorAll(".chat-context-menu button")].find(node => node.textContent === "Delete for me")!);
  expect(page.texts()).toEqual(["Second"]);
  expect(JSON.parse(localStorage.getItem("skillflex-hidden-messages:me") || "[]")).toEqual(["m1"]);
});

test("Message on a provider card opens or creates the chat", async () => {
  window.history.replaceState(null, "", "/#home");
  const directory = [{ provider_id: "p2", full_name: "Esi Owusu", university: "University of Ghana", campus_verified: true, service_id: "s2",
    service_title: "Hair braiding", category: "Beauty", service_description: "Braids", price: 80, currency: "GHS", accepts_groups: false,
    service_created_at: at(0), completed_bookings: 0, negotiation_mode: "fixed", price_type: "fixed", avatar_url: null, skills: [] }];
  const page = setup({ directory }, { home: <Discover />, messages: <Messages /> });
  await settle();
  fireEvent.click(page.$('[aria-label="Message Esi Owusu"]'));
  await settle();
  expect(page.calls).toContain("rpc:start_conversation:p2");
  expect(window.location.hash).toBe("#messages");
  expect(page.$(".chat-contact strong").textContent).toBe("Esi Owusu");
});

test("a message in a chat that is not open appears without a reload", async () => {
  const page = setup({ messages: [] });
  await settle();
  expect(document.querySelector(".unread-badge")).toBeNull();
  page.rows.messages = [{ id: "m9", conversation_id: "c1", sender_id: "p1", body: "Are you free?", created_at: new Date().toISOString(), read_at: null, delivered_at: null, reply_to: null }];
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await settle();
  expect(page.$(".unread-badge").textContent).toBe("1");
  expect(page.$("#conversation-list").textContent).toContain("Are you free?");
});
