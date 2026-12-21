// Campus requests: the board, its replies, and the server functions behind
// posting, replying, closing and reporting. Ported from marketplace-growth.js.
import type { EditorClient } from "../provider/ServiceEditor";

export type CampusRequest = {
  id: string; requester_id: string; requester_name?: string; campus: string; category: string; title: string; description: string;
  budget: number | null; delivery_method: string; expires_at: string; status: string;
};
export type RequestReply = { id: string; request_id: string; responder_id: string; responder_name?: string; message: string; price: number | null };
export type RequestsClient = EditorClient;
export const PAGE_SIZE = 24;
const TIMEOUT_MS = 20000;

function withTimeout<T>(request: PromiseLike<T>): Promise<T> {
  let timer = 0;
  const expired = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error("The request timed out.")), TIMEOUT_MS); });
  return Promise.race([Promise.resolve(request), expired]).finally(() => window.clearTimeout(timer));
}

export async function loadBoard(client: RequestsClient, limit: number): Promise<{ requests: CampusRequest[]; replies: RequestReply[] }> {
  const board = await withTimeout(client.from("campus_request_directory").select("*").order("created_at", { ascending: false }).range(0, limit - 1));
  if (board.error) throw board.error;
  const requests = (board.data || []) as unknown as CampusRequest[];
  if (!requests.length) return { requests, replies: [] };
  const replies = await withTimeout(client.from("campus_request_response_directory").select("*")
    .in("request_id", requests.map(item => item.id)).order("created_at", { ascending: false }).limit(500));
  if (replies.error) throw replies.error;
  return { requests, replies: (replies.data || []) as unknown as RequestReply[] };
}

// Calls a server function; the thrown message is written for the student.
export async function callRequest(client: RequestsClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(name, args);
  if (!error) return data;
  throw new Error(["PGRST202", "42P01", "PGRST205"].includes(error.code || "") ? "This feature is not available yet. Please try again later."
    : error.code === "23505" ? "You have already submitted a response or report for this request."
      : error.message || "Could not save. Please try again.");
}

export const isOpen = (item: CampusRequest) => item.status === "open" && Date.parse(item.expires_at) > Date.now();
// Requests expire at the end of their day in Ghana.
export const untilLabel = (item: CampusRequest) => `Until ${new Date(item.expires_at).toLocaleDateString(undefined, { timeZone: "Africa/Accra" })}`;
