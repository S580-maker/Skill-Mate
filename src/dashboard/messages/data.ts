// Conversations and messages: loading, normalising, and the per-account
// browser storage for drafts, the failed-message outbox and hidden messages.
// Ported from the messaging part of user.js (loadConversationMessagePages,
// normalizeMessageRow, the chat storage helpers and the outbox).
import { loadAllRows } from "../marketplace/data";

export const MESSAGE_PAGE_SIZE = 30;
export const MESSAGE_COLUMNS = "id, conversation_id, sender_id, body, created_at, read_at, delivered_at, reply_to";
export const LEGACY_MESSAGE_COLUMNS = "id, conversation_id, sender_id, body, created_at, read_at";

type DbError = { message?: string; code?: string; details?: string } | null;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
// Supabase's builder, kept loose: messages use filters (neq, is, lt) and
// abortSignal that other features do not need.
export type Builder = PromiseLike<{ data: any; error: DbError }> & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Channel = {
  on(type: string, filter: Record<string, unknown>, callback: (payload: any) => void): Channel; // eslint-disable-line @typescript-eslint/no-explicit-any
  subscribe(callback: (status: string, error?: unknown) => void): Channel;
  track(payload: Record<string, unknown>): Promise<{ error?: unknown } | string>;
  send(message: Record<string, unknown>): Promise<string>;
  presenceState(): Record<string, { user_id?: string }[]>;
};
export type MessagesClient = {
  from(table: string): Builder;
  rpc(name: string, args: Record<string, unknown>): Builder;
  channel?(name: string, options: Record<string, unknown>): Channel;
  removeChannel?(channel: Channel): Promise<string>;
};

export type Message = {
  id: string; sender: string; senderId: string; text: string; createdAt: string;
  readAt: string | null; deliveredAt: string | null; replyTo: string | null;
  sendStatus?: "sending" | "failed";
  replyText?: string; replySender?: string;
};
export type Chat = { id: string; otherId: string; name: string; messages: Message[] };
type PendingMessage = Message & { conversationId: string };

export function isMissingMessageMetadata(error: DbError): boolean {
  return ["42703", "PGRST204"].includes(error?.code || "") && /delivered_at|reply_to/i.test(`${error?.message || ""} ${error?.details || ""}`);
}

export function toMessage(row: Row, ownId: string, otherName: string): Message {
  return {
    id: String(row.id), sender: row.sender_id === ownId ? "You" : otherName, senderId: row.sender_id, text: row.body,
    createdAt: row.created_at, readAt: row.read_at ?? null, deliveredAt: row.delivered_at ?? null, replyTo: row.reply_to ?? null,
  };
}

// Fills in each reply's quoted text and sender from the same conversation.
export function linkReplies(messages: Message[]): Message[] {
  const byId = new Map(messages.map(message => [message.id, message]));
  return messages.map(message => {
    const reply = message.replyTo ? byId.get(String(message.replyTo)) : undefined;
    return { ...message, replyText: reply?.text || "", replySender: reply?.sender || "" };
  });
}

// True when a full newest page shares no message with those on screen, so
// messages between the two were never loaded.
export function hasGap(current: Message[], refreshed: Message[]): boolean {
  const ids = new Set(refreshed.map(message => message.id));
  const known = current.filter(message => !message.sendStatus);
  return refreshed.length >= MESSAGE_PAGE_SIZE && known.length > 0 && !known.some(message => ids.has(message.id));
}

// Adds the newest page to the messages on screen: older pages and unsent
// messages stay, and a receipt is never lost to a slower read. After a gap only
// unsent messages stay, so "older" continues from the new page.
export function mergeMessages(current: Message[], refreshed: Message[]): Message[] {
  const gap = hasGap(current, refreshed);
  const merged = new Map(refreshed.map(message => [message.id, message]));
  for (const message of current) {
    const fresh = merged.get(message.id);
    if (fresh) merged.set(message.id, { ...fresh, readAt: fresh.readAt ?? message.readAt, deliveredAt: fresh.deliveredAt ?? message.deliveredAt });
    else if (!gap || message.sendStatus) merged.set(message.id, message);
  }
  return [...merged.values()].sort((left, right) => (Date.parse(left.createdAt) || 0) - (Date.parse(right.createdAt) || 0));
}

export function newMessageId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return [...bytes].map((byte, index) => `${[4, 6, 8, 10].includes(index) ? "-" : ""}${byte.toString(16).padStart(2, "0")}`).join("");
}

export function formatChatTime(value: string | Date | null | undefined): string {
  return value ? new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
}
export function formatChatDate(value: string): string {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const key = (item: Date) => `${item.getFullYear()}-${item.getMonth()}-${item.getDate()}`;
  if (key(date) === key(today)) return "Today";
  if (key(date) === key(yesterday)) return "Yesterday";
  return date.toLocaleDateString([], { day: "numeric", month: "short", year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined });
}

// Browser storage. Keys moved from "skillmate-" to "skillflex-"; the old slot
// is read once and only dropped after the new one is written.
// Values that could not be written to browser storage this visit.
const unsaved = new Map<string, string>();
function writeStored(key: string, value: string) {
  const legacyKey = key.replace(/^skillflex-/, "skillmate-");
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch (error) {
    unsaved.set(key, value);
    try {
      if (localStorage.getItem(key) === null && localStorage.getItem(legacyKey) !== null) { localStorage.setItem(legacyKey, value); return; }
    } catch { /* Keep the in-page value and report the original failure. */ }
    throw error;
  }
  try { localStorage.removeItem(legacyKey); } catch { /* The current key is authoritative. */ }
}
function readStored(key: string): string | null {
  if (unsaved.has(key)) return unsaved.get(key)!;
  let value = localStorage.getItem(key);
  if (value === null) {
    value = localStorage.getItem(key.replace(/^skillflex-/, "skillmate-"));
    if (value !== null) try { writeStored(key, value); } catch { /* The legacy copy still holds it. */ }
  }
  return value;
}

export function chatStore(userId: string) {
  const draftsKey = `skillflex-chat-drafts:${userId}`;
  const outboxKey = `skillflex-pending-messages:${userId}`;
  const hiddenKey = `skillflex-hidden-messages:${userId}`;
  return {
    drafts(): Record<string, string> {
      const saved = JSON.parse(readStored(draftsKey) || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved)
        ? Object.fromEntries(Object.entries(saved).filter(([, text]) => typeof text === "string" && text)) as Record<string, string> : {};
    },
    saveDrafts(drafts: Record<string, string>) { writeStored(draftsKey, JSON.stringify(drafts)); },
    outbox(): PendingMessage[] {
      const saved = JSON.parse(readStored(outboxKey) || "[]");
      if (!Array.isArray(saved)) throw new TypeError("Pending messages must be stored as a list.");
      return saved.filter(item => typeof item?.id === "string" && typeof item.conversationId === "string"
        && typeof item.text === "string" && typeof item.createdAt === "string")
        .map(item => ({ ...item, senderId: userId, sender: "You", sendStatus: "failed" as const }));
    },
    saveOutbox(messages: PendingMessage[]) { writeStored(outboxKey, JSON.stringify(messages)); },
    hidden(): Set<string> {
      try {
        const saved = JSON.parse(localStorage.getItem(hiddenKey) || "[]");
        return new Set(Array.isArray(saved) ? saved.map(String) : []);
      } catch { return new Set(); }
    },
    saveHidden(ids: Set<string>) { localStorage.setItem(hiddenKey, JSON.stringify([...ids])); },
  };
}

// Loads one page (newest MESSAGE_PAGE_SIZE) per conversation. Uses the batch
// RPC when the database has it and falls back to one query per chat; drops
// the delivery/reply columns when an older schema lacks them.
export async function loadMessagePages(client: MessagesClient, conversations: { id: string; name: string }[], ownId: string,
  schema: { batch: boolean; metadata: boolean | null }): Promise<{ pages: Map<string, Message[]>; older: Map<string, boolean> }> {
  const pages = new Map<string, Message[]>(conversations.map(chat => [chat.id, []]));
  const older = new Map<string, boolean>();
  if (!conversations.length) return { pages, older };
  const names = new Map(conversations.map(chat => [chat.id, chat.name]));
  if (schema.batch && conversations.length > 1) {
    const rows: Row[] = [];
    for (let offset = 0; offset < conversations.length; offset += 20) {
      const { data, error } = await client.rpc("recent_conversation_messages", {
        conversation_ids: conversations.slice(offset, offset + 20).map(chat => chat.id), page_size: MESSAGE_PAGE_SIZE,
      }).select(schema.metadata === false ? LEGACY_MESSAGE_COLUMNS : MESSAGE_COLUMNS);
      if (error) {
        if (["PGRST202", "42883"].includes(error.code || "") || isMissingMessageMetadata(error)) { schema.batch = false; break; }
        throw error;
      }
      rows.push(...(data || []));
    }
    if (schema.batch) {
      for (const row of rows) pages.get(row.conversation_id)?.push(toMessage(row, ownId, names.get(row.conversation_id) || "Student"));
      for (const [id, messages] of pages) {
        messages.reverse(); // newest first from the RPC
        older.set(id, messages.length === MESSAGE_PAGE_SIZE);
      }
      return { pages, older };
    }
  }
  await Promise.all(conversations.map(async chat => {
    const page = await loadPage(client, chat.id, ownId, chat.name, schema);
    pages.set(chat.id, page);
    older.set(chat.id, page.length === MESSAGE_PAGE_SIZE);
  }));
  return { pages, older };
}

// One page of a conversation, newest first from the server, returned oldest first.
export async function loadPage(client: MessagesClient, chatId: string, ownId: string, name: string,
  schema: { metadata: boolean | null }, before?: string): Promise<Message[]> {
  const select = (columns: string) => {
    let query = client.from("messages").select(columns).eq("conversation_id", chatId);
    if (before) query = query.lt("created_at", before);
    return query.order("created_at", { ascending: false }).limit(MESSAGE_PAGE_SIZE);
  };
  let { data, error } = await select(schema.metadata === false ? LEGACY_MESSAGE_COLUMNS : MESSAGE_COLUMNS);
  if (error && isMissingMessageMetadata(error)) {
    schema.metadata = false;
    ({ data, error } = await select(LEGACY_MESSAGE_COLUMNS));
  } else if (!error && schema.metadata === null) schema.metadata = true;
  if (error) throw error;
  return ((data || []) as Row[]).reverse().map(row => toMessage(row, ownId, name));
}

export async function loadConversations(client: MessagesClient): Promise<{ id: string; otherId: string; name: string }[]> {
  const { data } = await loadAllRows(() => client.from("conversation_directory")
    .select("conversation_id, other_user_id, other_user_name").order("conversation_id", { ascending: true }));
  return ((data || []) as Row[]).map(row => ({ id: row.conversation_id, otherId: row.other_user_id, name: row.other_user_name || "Student" }));
}
