// The Messages page: conversation list with search, and the open chat with
// date rows, grouped bubbles, replies, receipts, Retry, emoji, a context menu
// (Reply, Copy, Delete for me), older pages on scroll and a new-messages jump.
// Ported from renderConversations, renderChat, createChatMessageRow and the
// #chat-panel handlers in user.js. The price panel arrives with negotiation.
import { useChatPriceExtras } from "../negotiation/ChatPrice";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Modal } from "../account/Modal";
import { useAccount } from "../account/state";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { initialsFor } from "../initials";
import { GridState } from "../marketplace/parts";
import { formatChatDate, formatChatTime, type Chat, type Message } from "./data";
import { useMessages } from "./state";

const EMOJI = ["🙂", "😂", "🥰", "👍", "🙏", "👏", "🎉", "❤️", "✨", "😅", "💯", "👋"];

function conversationTime(message: Message | undefined): string {
  if (!message?.createdAt) return "";
  const label = formatChatDate(message.createdAt);
  return label === "Today" ? formatChatTime(message.createdAt) : label;
}

// Optional extra content above the thread (the price line), inside the timeline
// (price offer cards) and behind the + button, supplied by the negotiation feature.
export type ChatAction = { key: string; label: string; hint: string; disabled?: boolean; onSelect(): void };
export type ChatExtras = {
  panel?(chat: Chat): ReactNode;
  timeline?(chat: Chat): { createdAt: string; key: string; node: ReactNode }[];
  actions?(chat: Chat): ChatAction[];
};

export function Messages({ extras: given }: { extras?: ChatExtras }) {
  const priceExtras = useChatPriceExtras();
  const extras = given ?? priceExtras;
  const messages = useMessages();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const timer = window.setTimeout(() => setQuery(search.trim().toLocaleLowerCase()), 300); return () => window.clearTimeout(timer); }, [search]);
  const visible = (chat: Chat) => chat.messages.filter(message => !messages.hidden.has(message.id));
  const sorted = useMemo(() => [...messages.chats].sort((left, right) =>
    (Date.parse(right.messages.at(-1)?.createdAt || "") || 0) - (Date.parse(left.messages.at(-1)?.createdAt || "") || 0)), [messages.chats]);
  const matching = sorted.filter(chat => !query || `${chat.name} ${visible(chat).at(-1)?.text || ""}`.toLocaleLowerCase().includes(query));
  const active = messages.chats.find(chat => chat.id === messages.activeId) || null;

  return (
    <>
      <div className="view-heading messages-page-heading"><div><h1>Messages</h1><p>Coordinate with students and service providers.</p></div></div>
      <div className="messages-layout" id="messages-layout" data-chat-open={active ? "true" : undefined}>
        <aside className="conversation-sidebar" aria-label="Conversations">
          <div className="conversation-sidebar-heading"><div><h2>Conversations</h2></div></div>
          <label className="conversation-search"><span aria-hidden="true">⌕</span><input id="conversation-search" type="search" placeholder="Search chats" aria-label="Search conversations" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <div className="conversation-list" id="conversation-list">
            {messages.load.state !== "ready" ? <GridState variant="conversations" load={messages.load} retry={() => void messages.refresh()} />
              : !matching.length ? <div className="conversation-list-empty">{sorted.length ? "No chats match your search." : "No conversations yet. Message a student to start chatting."}</div>
                : matching.map(chat => {
                  const latest = visible(chat).at(-1);
                  const unread = messages.unread(chat);
                  return (
                    <button key={chat.id} type="button" data-chat={chat.id}
                      className={`conversation-item${chat.id === messages.activeId ? " conversation-active" : ""}${unread ? " conversation-item-unread" : ""}`}
                      onClick={() => { messages.setActive(chat.id); }}>
                      <span className="person-avatar avatar-blue">{initialsFor(chat.name)}</span>
                      <span className="conversation-copy">
                        <span className="conversation-row-top"><strong>{chat.name}</strong><time className="conversation-time">{conversationTime(latest)}</time></span>
                        <span className="conversation-row-bottom"><small>{latest?.text || "Start a conversation"}</small>
                          {unread > 0 && <span className="unread-badge" aria-label={`${unread} unread ${unread === 1 ? "message" : "messages"}`}>{unread}</span>}</span>
                      </span>
                    </button>
                  );
                })}
          </div>
        </aside>
        <div className="chat-panel" id="chat-panel">
          {active ? <ChatThread key={active.id} chat={active} extras={extras} />
            : <div className="chat-panel-empty"><span className="chat-panel-empty-icon" aria-hidden="true">✉</span><strong>Your campus conversations</strong><p>Choose a chat to pick up where you left off, or message a student to start a new conversation.</p></div>}
        </div>
      </div>
    </>
  );
}

function presenceLabel(chat: Chat, presence: ReturnType<typeof useMessages>["presence"], ownId: string): string {
  if (presence.connection === "connecting") return "Connecting…";
  if (presence.connection === "restored") return "Connection restored";
  if (presence.typing) return "typing…";
  if (presence.online) return "online";
  const lastSeen = [...chat.messages].reverse().find(message => message.senderId && message.senderId !== ownId)?.createdAt;
  return `last seen at ${formatChatTime(lastSeen || new Date())}`;
}

function ChatThread({ chat, extras }: { chat: Chat; extras: ChatExtras }) {
  const { profile } = useDashboard();
  const { showToast } = useActions();
  const { openReport } = useAccount();
  const messages = useMessages();
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => messages.draft(chat.id));
  const [replyId, setReplyId] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actions = extras.actions?.(chat) || [];
  const [menu, setMenu] = useState<{ message: Message; x: number; y: number } | null>(null);
  const [showJump, setShowJump] = useState(false);
  const nearBottom = useRef(true);
  const anchor = useRef<{ top: number; height: number } | null>(null);
  const longPress = useRef(0);

  const shown = chat.messages.filter(message => !messages.hidden.has(message.id));
  const timeline = useMemo(() => [
    ...shown.map((message, index) => ({ createdAt: message.createdAt, key: `m:${message.id}`, message, index, node: null as ReactNode })),
    ...(extras.timeline?.(chat) || []).map((item, index) => ({ ...item, message: null as Message | null, index })),
  ].sort((left, right) => (Date.parse(left.createdAt) || 0) - (Date.parse(right.createdAt) || 0)
    || (left.message && !right.message ? -1 : !left.message && right.message ? 1 : left.index - right.index)), [chat, extras, shown]);

  // Scroll: stay at the bottom unless the reader scrolled up; keep the
  // position when older messages are added above. A newer price offer replaces
  // its card, so the last entry counts as well as the number of entries.
  const newest = timeline.at(-1);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (anchor.current) { element.scrollTop = anchor.current.top + element.scrollHeight - anchor.current.height; anchor.current = null; }
    else if (nearBottom.current) element.scrollTop = element.scrollHeight;
    else setShowJump(true);
  }, [timeline.length, newest?.key, newest?.createdAt]);
  // The list gets shorter when a phone's keyboard opens: keep the newest entry in view.
  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (nearBottom.current) element.scrollTop = element.scrollHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 104)}px`;
  }, [text]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => { if (!(event.target as Element).closest?.(".chat-context-menu")) setMenu(null); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    document.addEventListener("click", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", escape); };
  }, [menu]);

  const onScroll = () => {
    const element = scroller.current!;
    nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
    if (nearBottom.current) setShowJump(false);
    if (element.scrollTop <= 32 && messages.hasOlder(chat.id)) {
      anchor.current = { top: element.scrollTop, height: element.scrollHeight };
      messages.loadOlder(chat.id).catch(error => {
        anchor.current = null;
        console.error("Could not load older Skill Flex messages.", error);
        showToast("Could not load older messages. Check your connection and try again.", "error");
      });
    }
  };
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText("");
    messages.setDraft(chat.id, "");
    messages.send(chat.id, body, replyId);
    setReplyId(null);
    nearBottom.current = true;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  const menuAction = (action: "reply" | "copy" | "delete") => {
    const message = menu!.message;
    setMenu(null);
    if (action === "reply") { setReplyId(message.id); input.current?.focus({ preventScroll: true }); }
    else if (action === "copy") {
      if (!navigator.clipboard?.writeText) { showToast("Copy is unavailable in this browser."); return; }
      navigator.clipboard.writeText(message.text).then(() => showToast("Message copied."), error => {
        console.error("Could not copy the Skill Flex message.", error);
        showToast("Could not copy this message.");
      });
    } else messages.hide(message.id);
  };
  const replying = replyId ? chat.messages.find(message => message.id === replyId) : undefined;
  const status = presenceLabel(chat, messages.presence, profile.id);

  let previousDate = "";
  let previous: Message | null = null;
  return (
    <>
      <header className="chat-header" data-connection={messages.presence.connection || "connected"}>
        <button type="button" className="chat-back" aria-label="Back to conversations" onClick={() => messages.setActive(null)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6M9 12h11" /></svg></button>
        <span className="person-avatar avatar-blue">{initialsFor(chat.name)}</span>
        <span className="chat-contact"><strong>{chat.name}</strong>
          <small id="chat-status" data-status={messages.presence.connection || (messages.presence.online ? "online" : messages.presence.typing ? "typing" : "offline")}>{status}</small></span>
        <details className="chat-header-menu"><summary className="chat-menu-trigger" aria-label="Chat options">⋯</summary>
          <span className="chat-menu-popover"><button type="button" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); openReport({ id: chat.otherId, name: chat.name }); }}>Report student</button></span></details>
      </header>
      {extras.panel?.(chat)}
      <div className="chat-messages" id="chat-messages" ref={scroller} aria-live="polite" aria-relevant="additions text" onScroll={onScroll}>
        {timeline.map(entry => {
          const date = entry.createdAt ? new Date(entry.createdAt).toDateString() : "Today";
          const dateRow = date !== previousDate
            ? <div className="chat-date-row" data-message-date={date}><span className="chat-date-pill">{entry.createdAt ? formatChatDate(entry.createdAt) : "Today"}</span></div> : null;
          if (dateRow) { previousDate = date; previous = null; }
          if (!entry.message) { previous = null; return <Fragment key={entry.key}>{dateRow}{entry.node}</Fragment>; }
          const message = entry.message;
          const grouped = Boolean(previous && previous.senderId === message.senderId
            && (Date.parse(message.createdAt) || 0) - (Date.parse(previous.createdAt) || 0) < 5 * 60 * 1000);
          previous = message;
          return (
            <Fragment key={entry.key}>
              {dateRow}
              <MessageRow message={message} grouped={grouped} onRetry={() => messages.retry(message.id)}
                onMenu={(x, y) => setMenu({ message, x, y })}
                onPointerDown={event => { if (event.pointerType === "mouse") return; const { clientX, clientY } = event; longPress.current = window.setTimeout(() => setMenu({ message, x: clientX, y: clientY }), 550); }}
                onPointerEnd={() => window.clearTimeout(longPress.current)} />
            </Fragment>
          );
        })}
        {!timeline.length && <div className="chat-empty-state">No messages yet. Send a message below to introduce yourself.</div>}
        <button type="button" className="chat-new-messages" hidden={!showJump} onClick={() => {
          scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); setShowJump(false);
        }}>↓ New messages</button>
      </div>
      <form className="chat-compose" id="chat-compose" onSubmit={submit}>
        {replying && <div className="chat-reply-preview"><span className="chat-reply-copy"><strong>{replying.sender}</strong><span>{replying.text}</span></span>
          <button type="button" className="chat-reply-cancel" aria-label="Cancel reply" onClick={() => setReplyId(null)}>×</button></div>}
        <div className="emoji-picker" hidden={!emojiOpen} aria-label="Choose an emoji">
          {EMOJI.map(emoji => <button key={emoji} type="button" aria-label={emoji} onClick={() => {
            const element = input.current!;
            const start = element.selectionStart ?? text.length;
            const end = element.selectionEnd ?? text.length;
            const next = text.slice(0, start) + emoji + text.slice(end);
            setText(next);
            messages.setDraft(chat.id, next);
            setEmojiOpen(false);
            requestAnimationFrame(() => { element.focus(); element.setSelectionRange(start + emoji.length, start + emoji.length); });
          }}>{emoji}</button>)}
        </div>
        <span className="chat-compose-controls">
          {actions.length > 0 && <button type="button" className="chat-icon-button chat-plus" aria-label="More actions" aria-haspopup="dialog" onClick={() => { setEmojiOpen(false); setActionsOpen(true); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>}
          <button type="button" className="chat-icon-button" aria-label="Choose emoji" onClick={() => setEmojiOpen(open => !open)}>☺</button>
          <textarea ref={input} name="message" maxLength={500} rows={1} required placeholder="Write a message..." aria-label="Message" value={text}
            onChange={event => { setText(event.target.value); messages.setDraft(chat.id, event.target.value); messages.typing(chat.id); }} onKeyDown={onKeyDown} />
          <button type="submit" className="chat-send" aria-label="Send message"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3 10.8 13.2M21 3l-6.5 18-3.7-7.8L3 9.5 21 3Z" /></svg></button>
        </span>
      </form>
      <Modal id="chat-actions" className="chat-price-sheet" open={actionsOpen} onClose={() => setActionsOpen(false)} labelledBy="chat-actions-title">
        <h2 id="chat-actions-title">With {chat.name}</h2>
        <div className="chat-action-list">{actions.map(action => (
          <button key={action.key} type="button" data-chat-action={action.key} disabled={action.disabled} onClick={() => { setActionsOpen(false); action.onSelect(); }}><strong>{action.label}</strong><small>{action.hint}</small></button>))}</div>
      </Modal>
      {menu && <ContextMenu x={menu.x} y={menu.y} onAction={menuAction} />}
    </>
  );
}

function MessageRow({ message, grouped, onRetry, onMenu, onPointerDown, onPointerEnd }: {
  message: Message; grouped: boolean; onRetry(): void; onMenu(x: number, y: number): void;
  onPointerDown(event: React.PointerEvent): void; onPointerEnd(): void;
}) {
  const own = message.sender === "You";
  return (
    <article className={`chat-message${own ? " chat-outgoing" : ""}${grouped ? " chat-message-grouped" : ""}`} data-message-id={message.id}
      onContextMenu={event => { event.preventDefault(); onMenu(event.clientX, event.clientY); }}
      onPointerDown={onPointerDown} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
      <div className="chat-bubble">
        {message.replyText && <div className="chat-message-quote"><strong>{message.replySender || "Message"}</strong><span>{message.replyText}</span></div>}
        <span className="chat-message-text">{message.text}</span>
        <span className="chat-message-meta">
          <time className="chat-time" dateTime={message.createdAt}>{formatChatTime(message.createdAt)}</time>
          {message.sendStatus
            ? <span className={`chat-send-status chat-send-status-${message.sendStatus}`}>{message.sendStatus === "failed" ? "Not sent" : "Sending…"}</span>
            : own && <span className={`chat-ticks${message.readAt ? " chat-ticks-read" : ""}`} aria-label={message.readAt ? "Read" : message.deliveredAt ? "Delivered" : "Sent"}>{message.readAt || message.deliveredAt ? "✓✓" : "✓"}</span>}
        </span>
        {message.sendStatus === "failed" && <button type="button" className="chat-message-retry" aria-label={`Retry sending message: ${message.text.slice(0, 60)}`} onClick={onRetry}>Retry</button>}
      </div>
    </article>
  );
}

function ContextMenu({ x, y, onAction }: { x: number; y: number; onAction(action: "reply" | "copy" | "delete"): void }) {
  const element = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const menu = element.current!;
    setPosition({ left: Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)), top: Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) });
    menu.querySelector("button")?.focus();
  }, [x, y]);
  return (
    <div ref={element} className="chat-context-menu" role="menu" style={position}>
      {([["reply", "Reply"], ["copy", "Copy"], ["delete", "Delete for me"]] as const).map(([action, label]) =>
        <button key={action} type="button" role="menuitem" onClick={() => onAction(action)}>{label}</button>)}
    </div>
  );
}
