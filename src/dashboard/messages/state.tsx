// Messages state: conversations, the open chat, sending through a saved
// outbox, delivery and read receipts, live updates for the open chat, typing
// and presence, older pages, drafts and messages hidden on this device.
// Ported from the messaging part of user.js.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { useMarketplace } from "../marketplace/state";
import {
  chatStore, linkReplies, loadConversations, loadMessagePages, loadPage, isMissingMessageMetadata, LEGACY_MESSAGE_COLUMNS,
  MESSAGE_COLUMNS, hasGap, mergeMessages, newMessageId, toMessage, type Channel, type Chat, type Message, type MessagesClient,
} from "./data";

type Load = { state: "loading" } | { state: "failed" } | { state: "ready" };
type Presence = { online?: boolean; typing?: boolean; connection?: "connecting" | "restored" | null };

type MessagesValue = {
  load: Load;
  chats: Chat[];
  activeId: string | null;
  setActive(id: string | null): void;
  presence: Presence;
  hidden: Set<string>;
  hide(messageId: string): void;
  unread(chat: Chat): number;
  hasOlder(chatId: string): boolean;
  loadOlder(chatId: string): Promise<void>;
  send(chatId: string, text: string, replyTo?: string | null): void;
  retry(messageId: string): void;
  draft(chatId: string): string;
  setDraft(chatId: string, text: string): void;
  typing(chatId: string): void;
  // Opens (creating if needed) the chat with another student, optionally for a booking.
  openWith(otherId: string, name: string, bookingId?: string | null): Promise<boolean>;
  // Starts a chat with a first message, as the Message dialog does.
  startWith(otherId: string, name: string, text: string, bookingId?: string | null): Promise<boolean>;
  refresh(): Promise<void>;
  // Opens an existing chat by id, loading it first if it is new.
  openChat(chatId: string): Promise<boolean>;
  // Adds a chat already created by start_conversation (with its first page).
  ensureChat(chatId: string, otherId: string, name: string): Promise<void>;
  // Sends through the outbox and resolves whether the server confirmed it.
  sendAndWait(chatId: string, text: string): Promise<boolean>;
  // Tells the other student that a price offer in this chat changed, and
  // reports the same from them. It carries no data: the listener re-reads.
  announcePrice(chatId: string): void;
  onPriceChange(listener: () => void): () => void;
};

const MessagesContext = createContext<MessagesValue | null>(null);
export function useMessages(): MessagesValue {
  const value = useContext(MessagesContext);
  if (!value) throw new Error("useMessages must be used inside <MessagesProvider>.");
  return value;
}

const NO_PRESENCE: Presence = {};

export function MessagesProvider({ children }: { children: ReactNode }) {
  const { profile, env, page, navigate, setCount } = useDashboard();
  const { showToast, run } = useActions();
  const { blocked } = useMarketplace();
  const client = (env.skillflexSupabase ?? null) as unknown as MessagesClient | null;
  const store = useMemo(() => chatStore(profile.id), [profile.id]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [presence, setPresence] = useState<Record<string, Presence>>({});
  const [hidden, setHidden] = useState<Set<string>>(() => store.hidden());
  const [drafts, setDrafts] = useState<Record<string, string>>(() => { try { return store.drafts(); } catch { return {}; } });
  const [older, setOlder] = useState<Map<string, boolean>>(new Map());
  const schema = useRef<{ batch: boolean; metadata: boolean | null }>({ batch: true, metadata: null });
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const hiddenRef = useRef(hidden);
  const draftsRef = useRef(drafts);
  const sending = useRef(new Set<string>());
  const busyChats = useRef(new Set<string>());
  const channel = useRef<{ id: string; channel: Channel } | null>(null);
  const fallback = useRef(new Set<string>());
  const metadataWarned = useRef(false);

  const outbox = useCallback(() => { try { return store.outbox(); } catch (error) { console.error("Could not load pending chat messages.", error); return []; } }, [store]);
  const saveOutbox = useCallback((change: (items: ReturnType<typeof outbox>) => ReturnType<typeof outbox>) => {
    try { store.saveOutbox(change(outbox())); } catch (error) {
      console.error("Could not save pending chat messages.", error);
      showToast("A failed message could not be saved for retry on this device.");
    }
  }, [outbox, showToast, store]);
  const warnMetadata = useCallback(() => {
    if (schema.current.metadata !== false || metadataWarned.current) return;
    metadataWarned.current = true;
    console.warn("Chat metadata columns are missing. Apply the messaging migration to enable delivery receipts and replies.");
    showToast("Messages are available; apply the messaging migration to enable replies and delivery receipts.");
  }, [showToast]);

  // Drops saved messages that the server has. Pass only messages it returned:
  // an unsent message on screen must stay in the outbox.
  const dropDelivered = useCallback((received: Message[]) => {
    const ids = new Set(received.map(message => message.id));
    if (outbox().some(item => ids.has(item.id))) saveOutbox(items => items.filter(item => !ids.has(item.id)));
  }, [outbox, saveOutbox]);
  // Puts saved, unsent messages back into their chats.
  const withOutbox = useCallback((chatId: string, messages: Message[]) => {
    const shown = new Set(messages.map(message => message.id));
    return linkReplies([...messages, ...outbox().filter(item => item.conversationId === chatId && !shown.has(item.id))]);
  }, [outbox]);

  const fetchAll = useCallback(async () => {
    if (!client) throw new Error("Messages are unavailable.");
    const before = new Set(chatsRef.current.map(chat => chat.id));
    const conversations = await loadConversations(client);
    const { pages, older: more } = await loadMessagePages(client, conversations, profile.id, schema.current);
    warnMetadata();
    setOlder(more);
    dropDelivered([...pages.values()].flat());
    const listed = new Set(conversations.map(conversation => conversation.id));
    setChats(current => [
      // A chat opened while this list was loading is not in it yet.
      ...current.filter(chat => !listed.has(chat.id) && !before.has(chat.id)),
      ...conversations.map(conversation => ({
        id: conversation.id, otherId: conversation.otherId, name: conversation.name,
        messages: withOutbox(conversation.id, mergeMessages(current.find(chat => chat.id === conversation.id)?.messages || [], pages.get(conversation.id) || [])),
      })),
    ]);
    setLoad(current => current.state === "ready" ? current : { state: "ready" });
    return conversations;
  }, [client, dropDelivered, profile.id, warnMetadata, withOutbox]);

  useEffect(() => {
    let current = true;
    fetchAll().catch(error => {
      console.error("Skill Flex conversations failed to load.", error);
      if (current) setLoad({ state: "failed" });
    });
    return () => { current = false; };
  }, [fetchAll]);

  // Also the Retry after a failed first load, which shows loading again. Chats
  // already on screen stay when a refresh fails.
  const refresh = useCallback(async () => {
    setLoad(current => current.state === "failed" ? { state: "loading" } : current);
    try { await fetchAll(); } catch (error) {
      console.error("Skill Flex conversations could not be refreshed.", error);
      setLoad(current => current.state === "ready" ? current : { state: "failed" });
    }
  }, [fetchAll]);

  const patchChat = useCallback((chatId: string, change: (messages: Message[]) => Message[]) => {
    setChats(list => list.map(chat => chat.id === chatId ? { ...chat, messages: linkReplies(change(chat.messages)) } : chat));
  }, []);

  const refreshChat = useCallback(async (chatId: string) => {
    if (!client || busyChats.current.has(chatId)) return;
    const chat = chatsRef.current.find(item => item.id === chatId);
    if (!chat) { await fetchAll(); return; }
    busyChats.current.add(chatId);
    try {
      const page = await loadPage(client, chatId, profile.id, chat.name, schema.current);
      warnMetadata();
      dropDelivered(page);
      if (hasGap(chatsRef.current.find(item => item.id === chatId)?.messages || [], page)) setOlder(map => new Map(map).set(chatId, true));
      patchChat(chatId, messages => withOutbox(chatId, mergeMessages(messages, page)));
    } finally { busyChats.current.delete(chatId); }
  }, [client, dropDelivered, fetchAll, patchChat, profile.id, warnMetadata, withOutbox]);

  const markDelivered = useCallback(async (chatId: string) => {
    if (!client || schema.current.metadata === false) return;
    const at = new Date().toISOString();
    const { error } = await client.from("messages").update({ delivered_at: at })
      .eq("conversation_id", chatId).neq("sender_id", profile.id).is("delivered_at", null);
    if (error) throw error;
    patchChat(chatId, messages => messages.map(message => message.senderId !== profile.id && !message.deliveredAt ? { ...message, deliveredAt: at } : message));
  }, [client, patchChat, profile.id]);

  const markRead = useCallback(async (chatId: string) => {
    if (!client || document.hidden || busyChats.current.has(`read:${chatId}`)) return;
    const chat = chatsRef.current.find(item => item.id === chatId);
    if (!chat?.messages.some(message => message.senderId && message.senderId !== profile.id && !message.readAt)) return;
    busyChats.current.add(`read:${chatId}`);
    try {
      const at = new Date().toISOString();
      const { data, error } = await client.from("messages")
        .update(schema.current.metadata === false ? { read_at: at } : { delivered_at: at, read_at: at })
        .eq("conversation_id", chatId).neq("sender_id", profile.id).is("read_at", null).select("id");
      if (error) throw error;
      if (data?.length) patchChat(chatId, messages => messages.map(message => message.senderId !== profile.id && !message.readAt ? { ...message, deliveredAt: at, readAt: at } : message));
    } finally { busyChats.current.delete(`read:${chatId}`); }
  }, [client, patchChat, profile.id]);

  // Reading: an open chat on the Messages page marks incoming messages read.
  const activeChat = chats.find(chat => chat.id === activeId);
  const activeUnread = activeChat?.messages.some(message => message.senderId !== profile.id && !message.readAt) ?? false;
  useEffect(() => {
    if (page !== "messages" || !activeId || !activeUnread) return;
    markRead(activeId).catch(error => console.error("Could not mark Skill Flex messages as read.", error));
  }, [activeId, activeUnread, markRead, page]);

  // Live updates for the open chat only: message changes, presence, typing.
  const otherId = activeChat?.otherId;
  const otherBlocked = otherId ? blocked.includes(otherId) : false;
  useEffect(() => {
    if (!client?.channel || page !== "messages" || !activeId || !otherId || otherBlocked) return;
    const chatId = activeId;
    let attempt = 0;
    let retryTimer = 0;
    let restoredTimer = 0;
    let typingTimer = 0;
    let disposed = false;
    const setChatPresence = (change: Presence) => setPresence(current => ({ ...current, [chatId]: { ...current[chatId], ...change } }));
    const connect = () => {
      setChatPresence({ connection: "connecting" });
      const live = client.channel!(`skillflex-chat:${chatId}`, { config: { private: true, presence: { key: profile.id } } })
        .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `conversation_id=eq.${chatId}` }, payload => {
          const delivery = payload.eventType === "INSERT" && payload.new?.sender_id !== profile.id ? markDelivered(chatId) : Promise.resolve();
          delivery.then(() => refreshChat(chatId)).catch(error => console.error("Could not refresh a realtime Skill Flex conversation.", error));
        })
        .on("presence", { event: "sync" }, () => {
          setChatPresence({ online: Object.values(live.presenceState()).flat().some(member => member.user_id === otherId) });
        })
        .on("broadcast", { event: "typing" }, ({ payload }) => {
          if (payload?.sender_id !== otherId) return;
          window.clearTimeout(typingTimer);
          setChatPresence({ typing: Boolean(payload.typing) });
          if (payload.typing) typingTimer = window.setTimeout(() => setChatPresence({ typing: false }), 2500);
        })
        .on("broadcast", { event: "price" }, ({ payload }) => {
          if (payload?.sender_id === otherId) priceListeners.current.forEach(listener => listener());
        });
      channel.current = { id: chatId, channel: live };
      live.subscribe(async (status, error) => {
        if (disposed || channel.current?.channel !== live) return;
        if (status === "SUBSCRIBED") {
          attempt = 0;
          fallback.current.delete(chatId);
          setChatPresence({ connection: "restored" });
          restoredTimer = window.setTimeout(() => setChatPresence({ connection: null }), 3000);
          const tracked = await live.track({ user_id: profile.id, typing: false, online_at: new Date().toISOString() });
          if (typeof tracked === "object" && tracked?.error) console.error("Could not publish Skill Flex chat presence.", tracked.error);
          markDelivered(chatId).catch(deliveryError => console.error("Could not mark existing Skill Flex messages delivered.", deliveryError));
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
          console.warn("Skill Flex chat realtime channel status changed; fallback polling is enabled while it reconnects.", { status: status.toLowerCase(), chatId, error: error || "" });
          channel.current = null;
          fallback.current.add(chatId);
          setChatPresence({ online: false, typing: false, connection: "connecting" });
          void client.removeChannel?.(live).catch(cleanup => console.error("Could not clean up a failed Skill Flex chat channel.", cleanup));
          const delay = Math.min(30000, 1000 * (2 ** attempt++));
          retryTimer = window.setTimeout(() => { if (!disposed) connect(); }, delay);
        }
      });
    };
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retryTimer); window.clearTimeout(restoredTimer); window.clearTimeout(typingTimer);
      fallback.current.delete(chatId);
      const current = channel.current;
      channel.current = null;
      if (current) void client.removeChannel?.(current.channel).catch(error => console.error("Could not clean up an inactive Skill Flex chat channel.", error));
      setPresence(state => { const next = { ...state }; delete next[chatId]; return next; });
    };
  }, [activeId, client, markDelivered, otherBlocked, otherId, page, profile.id, refreshChat]);

  // The live channel covers only the open chat. While Messages is showing, the
  // other chats (and the open one, if its channel is down) are re-read on
  // arriving, on returning to the tab or the network, and every half minute.
  const ready = useRef(false);
  ready.current = load.state === "ready";
  useEffect(() => {
    if (!client || page !== "messages") return;
    let reading = false;
    const tick = () => {
      if (document.hidden || reading || !ready.current) return;
      reading = true;
      fetchAll().catch(error => console.error("Could not refresh Skill Flex messages.", error)).finally(() => { reading = false; });
    };
    tick();
    const interval = window.setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", tick); window.removeEventListener("online", tick); };
  }, [client, fetchAll, page]);

  const priceListeners = useRef(new Set<() => void>());
  const onPriceChange = useCallback((listener: () => void) => {
    priceListeners.current.add(listener);
    return () => { priceListeners.current.delete(listener); };
  }, []);
  const announcePrice = useCallback((chatId: string) => {
    const current = channel.current;
    if (!current || current.id !== chatId) return;
    void Promise.resolve(current.channel.send({ type: "broadcast", event: "price", payload: { sender_id: profile.id } }))
      .catch(error => console.error("Could not announce a price change.", error));
  }, [profile.id]);

  const broadcastTyping = useCallback(async (chatId: string, typing: boolean) => {
    const current = channel.current;
    if (!current || current.id !== chatId) return;
    const status = await current.channel.send({ type: "broadcast", event: "typing", payload: { sender_id: profile.id, typing } });
    if (status !== "ok") console.error("Could not update Skill Flex typing status.", status);
  }, [profile.id]);

  const sendNow = useCallback(async (chatId: string, message: Message): Promise<boolean> => {
    if (!client || sending.current.has(message.id)) return false;
    sending.current.add(message.id);
    patchChat(chatId, messages => messages.map(item => item.id === message.id ? { ...item, sendStatus: "sending" } : item));
    try {
      const insert = async (withMetadata: boolean) => {
        const payload: Record<string, unknown> = { id: message.id, conversation_id: chatId, sender_id: profile.id, body: message.text };
        if (withMetadata && message.replyTo) payload.reply_to = message.replyTo;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 15000);
        try {
          return await client.from("messages").insert(payload).select(withMetadata ? MESSAGE_COLUMNS : LEGACY_MESSAGE_COLUMNS).single().abortSignal(controller.signal);
        } finally { window.clearTimeout(timer); }
      };
      let withMetadata = schema.current.metadata !== false;
      let result = await insert(withMetadata);
      if (result.error && isMissingMessageMetadata(result.error)) {
        schema.current.metadata = false;
        withMetadata = false;
        result = await insert(false);
      }
      if (result.error?.code === "23505") {
        // Already saved by an earlier attempt: accept it only if it is ours and unchanged.
        const existing = await client.from("messages").select(LEGACY_MESSAGE_COLUMNS).eq("id", message.id).eq("conversation_id", chatId).maybeSingle();
        if (existing.error) throw existing.error;
        if (existing.data?.sender_id === profile.id && existing.data.conversation_id === chatId && existing.data.body === message.text) result = { data: existing.data, error: null };
      }
      if (result.error) throw result.error;
      if (withMetadata && schema.current.metadata === null) schema.current.metadata = true;
      const chat = chatsRef.current.find(item => item.id === chatId);
      const sent = toMessage(result.data, profile.id, chat?.name || "Student");
      patchChat(chatId, messages => messages.some(item => item.id === message.id) ? messages.map(item => item.id === message.id ? sent : item) : [...messages, sent]);
      saveOutbox(items => items.filter(item => item.id !== message.id));
      broadcastTyping(chatId, false).catch(error => console.error("Could not clear the typing event.", error));
      return true;
    } catch (error) {
      patchChat(chatId, messages => messages.map(item => item.id === message.id ? { ...item, sendStatus: "failed" } : item));
      saveOutbox(items => [...items.filter(item => item.id !== message.id), { ...message, conversationId: chatId, sendStatus: "failed" }]);
      console.error("Message wasn't sent. It is saved on this device; tap Retry to try again.", error);
      showToast((error as Error)?.name === "AbortError" ? "Message send timed out. It is saved on this device; tap Retry to try again."
        : (error as Error)?.message || "Message wasn't sent. It is saved on this device; tap Retry to try again.", "error");
      return false;
    } finally { sending.current.delete(message.id); }
  }, [broadcastTyping, client, patchChat, profile.id, saveOutbox, showToast]);

  // Every outgoing message is saved to the outbox first, so a closed tab or a
  // failed send keeps it for Retry.
  const queue = useCallback((chatId: string, text: string, replyTo: string | null = null) => {
    const message: Message = { id: newMessageId(), sender: "You", senderId: profile.id, text, createdAt: new Date().toISOString(),
      readAt: null, deliveredAt: null, replyTo, sendStatus: navigator.onLine ? "sending" : "failed" };
    patchChat(chatId, messages => [...messages, message]);
    saveOutbox(items => [...items, { ...message, conversationId: chatId, sendStatus: "failed" }]);
    return message;
  }, [patchChat, profile.id, saveOutbox]);

  const send = useCallback((chatId: string, text: string, replyTo: string | null = null) => {
    const message = queue(chatId, text, replyTo);
    if (!navigator.onLine) { showToast("You’re offline. This message is saved on this device; tap Retry when you reconnect."); return; }
    void sendNow(chatId, message);
  }, [queue, sendNow, showToast]);

  const retry = useCallback((messageId: string) => {
    const chat = chatsRef.current.find(item => item.messages.some(message => message.id === messageId));
    const message = chat?.messages.find(item => item.id === messageId);
    if (chat && message) void sendNow(chat.id, message);
  }, [sendNow]);

  // Saved messages are retried when the page loads online and when it reconnects.
  const retryAll = useCallback(() => {
    for (const pending of outbox()) {
      const chat = chatsRef.current.find(item => item.id === pending.conversationId);
      const message = chat?.messages.find(item => item.id === pending.id);
      if (chat && message && !sending.current.has(message.id)) void sendNow(chat.id, message);
    }
  }, [outbox, sendNow]);
  const loaded = load.state === "ready";
  useEffect(() => {
    if (!loaded) return;
    if (navigator.onLine) retryAll();
    window.addEventListener("online", retryAll);
    return () => window.removeEventListener("online", retryAll);
  }, [loaded, retryAll]);

  const typingTimer = useRef(0);
  const typing = useCallback((chatId: string) => {
    broadcastTyping(chatId, true).catch(error => console.error("Could not send a typing event.", error));
    window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => broadcastTyping(chatId, false).catch(error => console.error("Could not clear the typing event.", error)), 2000);
  }, [broadcastTyping]);

  const setDraft = useCallback((chatId: string, text: string) => {
    const next = { ...draftsRef.current };
    if (text) next[chatId] = text; else delete next[chatId];
    draftsRef.current = next;
    setDrafts(next);
    try { store.saveDrafts(next); } catch (error) {
      console.error("Could not save the chat draft.", error);
      showToast("This draft could not be saved on this device.");
    }
  }, [showToast, store]);

  const hide = useCallback((messageId: string) => {
    const next = new Set(hiddenRef.current).add(messageId);
    hiddenRef.current = next;
    setHidden(next);
    try { store.saveHidden(next); showToast("Message hidden on this device."); } catch (error) {
      console.error("Could not save locally hidden Skill Flex messages.", error);
      showToast("This message could not be hidden on this device.");
    }
  }, [showToast, store]);

  const loadOlder = useCallback(async (chatId: string) => {
    if (!client || busyChats.current.has(chatId) || !older.get(chatId)) return;
    const chat = chatsRef.current.find(item => item.id === chatId);
    const oldest = chat?.messages.find(message => message.createdAt);
    if (!chat || !oldest) { setOlder(map => new Map(map).set(chatId, false)); return; }
    busyChats.current.add(chatId);
    try {
      const page = await loadPage(client, chatId, profile.id, chat.name, schema.current, oldest.createdAt);
      warnMetadata();
      setOlder(map => new Map(map).set(chatId, page.length === 30));
      if (page.length) patchChat(chatId, messages => [...page.filter(item => !messages.some(message => message.id === item.id)), ...messages]);
    } finally { busyChats.current.delete(chatId); }
  }, [client, older, patchChat, profile.id, warnMetadata]);

  const addChat = useCallback(async (conversationId: string, otherId: string, name: string) => {
    if (!client || chatsRef.current.some(chat => chat.id === conversationId)) return;
    const page = await loadPage(client, conversationId, profile.id, name, schema.current);
    const chat: Chat = { id: conversationId, otherId, name, messages: withOutbox(conversationId, page) };
    chatsRef.current = [chat, ...chatsRef.current];
    setChats(list => list.some(item => item.id === conversationId) ? list : [chat, ...list]);
  }, [client, profile.id, withOutbox]);

  const startConversation = useCallback(async (otherId: string, name: string, bookingId: string | null) => {
    if (!client) throw new Error("Messages are unavailable.");
    if (blocked.includes(otherId)) throw Object.assign(new Error("You can’t message this student."), { userMessage: "You can’t message this student." });
    const { data: conversationId, error } = await client.rpc("start_conversation", { p_other_user_id: otherId, p_booking_id: bookingId });
    if (error) throw error;
    await addChat(conversationId as string, otherId, name);
    return conversationId as string;
  }, [addChat, blocked, client]);
  const sendAndWait = useCallback((chatId: string, text: string) => sendNow(chatId, queue(chatId, text)), [queue, sendNow]);

  const openWith = useCallback((otherId: string, name: string, bookingId: string | null = null) => run(async () => {
    const existing = !bookingId && chatsRef.current.find(chat => chat.otherId === otherId);
    const id = existing ? existing.id : await startConversation(otherId, name, bookingId);
    setActiveId(id);
    navigate("messages");
  }, bookingId ? "Could not open this booking conversation." : "Could not open this conversation.", { loadingMessage: "Opening conversation…" }), [navigate, run, startConversation]);

  const openChat = useCallback((chatId: string) => run(async () => {
    if (!chatsRef.current.some(chat => chat.id === chatId) && !(await fetchAll()).some(chat => chat.id === chatId)) {
      throw Object.assign(new Error("Conversation not found."), { userMessage: "This conversation is no longer available." });
    }
    setActiveId(chatId);
    navigate("messages");
  }, "Could not open this conversation.", { loadingMessage: "Opening conversation…" }), [fetchAll, navigate, run]);

  const startWith = useCallback((otherId: string, name: string, text: string, bookingId: string | null = null) => run(async () => {
    const trimmed = text.trim();
    if (!trimmed) throw Object.assign(new Error("Write a message before sending."), { userMessage: "Write a message before sending." });
    const id = await startConversation(otherId, name, bookingId);
    const message = queue(id, trimmed);
    setActiveId(id);
    navigate("messages");
    void sendNow(id, message);
  }, "Could not send your message.", { loadingMessage: "Sending your message…" }), [navigate, queue, run, sendNow, startConversation]);

  const unread = useCallback((chat: Chat) => chat.messages.filter(message => message.senderId && message.senderId !== profile.id
    && !message.readAt && !hidden.has(message.id)).length, [hidden, profile.id]);
  const visibleChats = useMemo(() => chats.filter(chat => !blocked.includes(chat.otherId)), [blocked, chats]);
  const totalUnread = visibleChats.reduce((total, chat) => total + unread(chat), 0);
  useEffect(() => { setCount("messages", totalUnread); }, [setCount, totalUnread]);
  useEffect(() => { if (activeId && !visibleChats.some(chat => chat.id === activeId)) setActiveId(null); }, [activeId, visibleChats]);

  const activePresence = (activeId && presence[activeId]) || NO_PRESENCE;
  const value = useMemo<MessagesValue>(() => ({
    load, chats: visibleChats, activeId, setActive: setActiveId, presence: activePresence, hidden, hide, unread,
    hasOlder: chatId => Boolean(older.get(chatId)), loadOlder, send, retry, draft: chatId => drafts[chatId] || "", setDraft, typing,
    openWith, openChat, startWith, refresh, ensureChat: addChat, sendAndWait, announcePrice, onPriceChange,
  }), [load, visibleChats, activeId, activePresence, hidden, hide, unread, older, loadOlder, send, retry, drafts, setDraft, typing,
    openWith, openChat, startWith, refresh, addChat, sendAndWait, announcePrice, onPriceChange]);
  return <MessagesContext.Provider value={value}>{children}</MessagesContext.Provider>;
}
