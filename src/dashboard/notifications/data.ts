// Notification rows, unread counts and their writes. Ported from
// notifications.js.
type DbError = { code?: string; message?: string };
type Result = { data: Record<string, unknown>[] | null; error: DbError | null; count?: number | null };
type Query = PromiseLike<Result> & {
  select(columns: string, options?: { count: "exact"; head: boolean }): Query;
  update(values: Record<string, unknown>): Query;
  delete(): Query;
  eq(column: string, value: unknown): Query;
  neq(column: string, value: unknown): Query;
  is(column: string, value: null): Query;
  in(column: string, values: string[]): Query;
  order(column: string, options: { ascending: boolean }): Query;
  range(from: number, to: number): Query;
};
export type NotificationsClient = { from(table: string): Query; rpc(name: string): PromiseLike<{ data: unknown; error: DbError | null }> };
export type Notice = {
  id: string; kind?: string; title: string; body: string | null; read_at: string | null; created_at: string;
  conversation_id?: string | null; booking_id?: string | null; target_path?: string | null;
  // Unread messages in the conversation of a message notification.
  unreadMessages: number;
};
export const NOTICE_PAGE = 10;
const COLUMNS = "id, kind, title, body, read_at, created_at";

export async function loadNotices(client: NotificationsClient, userId: string, offset: number): Promise<Notice[]> {
  const read = (columns: string) => client.from("notifications").select(columns).eq("user_id", userId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + NOTICE_PAGE - 1);
  let result = await read(`${COLUMNS}, conversation_id, booking_id, target_path`);
  // Older databases lack the link columns.
  if (result.error && ["42703", "PGRST204"].includes(result.error.code || "")) result = await read(COLUMNS);
  if (result.error) throw result.error;
  const items = (result.data || []) as unknown as Notice[];
  const chats = [...new Set(items.flatMap(item => item.kind === "message" && item.conversation_id ? [item.conversation_id] : []))];
  const unread = new Map<unknown, number>();
  if (chats.length) {
    const messages = await client.from("messages").select("conversation_id").in("conversation_id", chats).neq("sender_id", userId).is("read_at", null);
    if (messages.error) throw messages.error;
    for (const row of messages.data || []) unread.set(row.conversation_id, (unread.get(row.conversation_id) || 0) + 1);
  }
  return items.map(item => ({ ...item, unreadMessages: unread.get(item.conversation_id) || 0 }));
}

export async function countUnread(client: NotificationsClient, userId: string): Promise<number> {
  const combined = await client.rpc("skillmate_unread_counts");
  if (!combined.error) {
    const row = (Array.isArray(combined.data) ? combined.data[0] : combined.data) as { notification_count?: number; message_count?: number } | null;
    return Math.max(0, Number(row?.notification_count || 0)) + Math.max(0, Number(row?.message_count || 0));
  }
  const head = { count: "exact" as const, head: true };
  const [notices, messages] = await Promise.all([
    client.from("notifications").select("id", head).eq("user_id", userId).neq("kind", "message").is("read_at", null),
    client.from("messages").select("id", head).neq("sender_id", userId).is("read_at", null),
  ]);
  if (notices.error) throw notices.error;
  if (messages.error) throw messages.error;
  return (notices.count || 0) + (messages.count || 0);
}

// Reading a message notification also reads its conversation.
export async function markRead(client: NotificationsClient, userId: string, item: Notice, at: string) {
  if (item.kind === "message" && item.conversation_id) {
    const { error } = await client.from("messages").update({ read_at: at }).eq("conversation_id", item.conversation_id).neq("sender_id", userId).is("read_at", null);
    if (error) throw error;
  }
  const { data, error } = await client.from("notifications").update({ read_at: at }).eq("user_id", userId).eq("id", item.id).is("read_at", null).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("The notification was not updated.");
}

export async function removeNotice(client: NotificationsClient, userId: string, id: string) {
  const { data, error } = await client.from("notifications").delete().eq("user_id", userId).eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("The notification was not deleted.");
}
