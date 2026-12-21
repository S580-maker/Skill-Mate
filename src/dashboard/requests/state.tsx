// The campus request board shared by Campus requests and Discover, and the
// Post, Offer to help and Report dialogs.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useActions } from "../actions";
import { useDashboard } from "../Dashboard";
import { useMessages } from "../messages/state";
import { callRequest, loadBoard, PAGE_SIZE, type CampusRequest, type RequestReply, type RequestsClient } from "./data";
import { PostDialog, ReplyDialog, ReportRequestDialog } from "./dialogs";

export type BoardView = "campus" | "mine" | "responses";
type Board = { requests: CampusRequest[]; replies: RequestReply[] };
type RequestsValue = {
  client: RequestsClient | null;
  load: { state: "loading" } | { state: "failed" } | { state: "ready" };
  refreshing: boolean;
  refreshFailed: boolean;
  requests: CampusRequest[];
  replies: RequestReply[];
  view: BoardView;
  setView(view: BoardView): void;
  hasMore: boolean;
  loadMore(): void;
  refresh(): Promise<void>;
  post(): void;
  reply(requestId: string): void;
  report(requestId: string): void;
  close(requestId: string): Promise<void>;
  message(reply: RequestReply): Promise<void>;
};
const RequestsContext = createContext<RequestsValue | null>(null);
export function useRequests(): RequestsValue {
  const value = useContext(RequestsContext);
  if (!value) throw new Error("useRequests must be used inside <RequestsProvider>.");
  return value;
}

export function RequestsProvider({ children }: { children: ReactNode }) {
  const { env, page, navigate } = useDashboard();
  const { showToast } = useActions();
  const { ensureChat, setActive } = useMessages();
  const client = (env.skillflexSupabase ?? null) as unknown as RequestsClient | null;
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [view, setView] = useState<BoardView>("campus");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const limitRef = useRef(limit);
  const loading = useRef<Promise<void> | null>(null);
  const [posting, setPosting] = useState(false);
  const [replyTo, setReplyTo] = useState("");
  const [reporting, setReporting] = useState("");

  const refresh = useCallback(() => {
    if (!client) { setFailed(true); return Promise.resolve(); }
    loading.current ??= (async () => {
      setRefreshing(true);
      setFailed(false);
      try { setBoard(await loadBoard(client, limitRef.current)); }
      catch (error) { console.error("Campus requests failed to load.", error); setFailed(true); }
      finally { loading.current = null; setRefreshing(false); }
    })();
    return loading.current;
  }, [client]);
  // A load that began before a save would miss it, so wait and load again.
  const refreshAfterSave = useCallback(async () => { await loading.current; await refresh(); }, [refresh]);
  useEffect(() => { if (page === "home" || page === "requests") void refresh(); }, [page, refresh]);

  const setStatus = (id: string, status: string) => setBoard(current => current && { ...current, requests: current.requests.map(item => item.id === id ? { ...item, status } : item) });
  const close = useCallback(async (id: string) => {
    if (!client) return;
    const previous = board?.requests.find(item => item.id === id)?.status ?? "open";
    setStatus(id, "closed");
    try { await callRequest(client, "close_campus_request", { p_request_id: id, p_remove: false }); }
    catch (error) { setStatus(id, previous); showToast((error as Error).message, "error"); return; }
    await refreshAfterSave();
  }, [board, client, refreshAfterSave, showToast]);
  const message = useCallback(async (reply: RequestReply) => {
    if (!client) return;
    try {
      const id = String(await callRequest(client, "start_request_conversation", { p_request_id: reply.request_id, p_responder_id: reply.responder_id }));
      await ensureChat(id, reply.responder_id, reply.responder_name || "Student");
      setActive(id);
      navigate("messages");
    } catch (error) { showToast((error as Error).message || "Could not open this conversation.", "error"); }
  }, [client, ensureChat, navigate, setActive, showToast]);

  const value = useMemo<RequestsValue>(() => ({
    client, load: board ? { state: "ready" } : { state: failed ? "failed" : "loading" }, refreshing, refreshFailed: failed,
    requests: board?.requests ?? [], replies: board?.replies ?? [],
    view, setView, hasMore: board?.requests.length === limit,
    loadMore: () => { limitRef.current = limit + PAGE_SIZE; setLimit(limitRef.current); void refreshAfterSave(); },
    refresh, post: () => setPosting(true), reply: setReplyTo, report: setReporting, close, message,
  }), [board, client, close, failed, limit, message, refresh, refreshAfterSave, refreshing, view]);
  return (
    <RequestsContext.Provider value={value}>
      {children}
      <PostDialog open={posting} onClose={() => setPosting(false)} onSaved={async () => {
        setPosting(false);
        setView("mine");
        navigate("requests");
        await refreshAfterSave();
        showToast("Your request is posted.");
      }} />
      <ReplyDialog requestId={replyTo} onClose={() => setReplyTo("")} onSaved={async () => { setReplyTo(""); await refreshAfterSave(); showToast("Your response has been sent."); }} />
      <ReportRequestDialog requestId={reporting} onClose={() => setReporting("")} onSaved={async () => { setReporting(""); showToast("Your report was sent for review."); }} />
    </RequestsContext.Provider>
  );
}
