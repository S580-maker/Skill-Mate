import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Activity } from "../activity/Activity";
import { Dashboard, type ShellWindow } from "../Dashboard";
import { Discover } from "../marketplace/Discover";
import { Messages } from "../messages/Messages";
import { Providers } from "../providers";
import type { DashboardClient } from "../session";
import { Requests } from "./Requests";

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  Element.prototype.scrollIntoView ??= () => {};
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => window.history.replaceState(null, "", "/#requests"));
afterEach(() => { sessionStorage.clear(); cleanup(); document.body.className = ""; });

type Row = Record<string, unknown>;
const future = new Date(Date.now() + 5 * 86400000).toISOString();
const request = (id: string, extra: Row = {}): Row => ({
  id, requester_id: "u1", requester_name: "Kofi", campus: "University of Ghana", category: "Design", title: `Request ${id}`,
  description: "Something useful to do", budget: 40, delivery_method: "online", expires_at: future, status: "open", ...extra,
});

function fakeClient(tables: Record<string, Row[]>, fail: Record<string, { code?: string; message: string }>) {
  const calls: string[] = [];
  const from = (table: string) => {
    let range: [number, number] = [0, 999];
    const filters: [string, unknown][] = [];
    const rows = () => (tables[table] ?? []).filter(row => filters.every(([column, value]) => row[column] === undefined || row[column] === value)).slice(range[0], range[1] + 1);
    const chain: Record<string, unknown> = {
      eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
      range: (start: number, end: number) => { range = [start, end]; if (table === "campus_request_directory") calls.push(`board:${end + 1}`); return chain; },
      single: async () => ({ data: { id: "me", full_name: "Ama Mensah", university: "University of Ghana", onboarding_completed: true }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (value: unknown) => void) => Promise.resolve(fail[table] ? { data: null, error: fail[table] } : { data: rows(), error: null }).then(resolve),
    };
    for (const name of ["select", "order", "limit", "in", "or", "is", "neq", "lt", "gt", "update"]) chain[name] = () => chain;
    return chain;
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me", email: "ama@example.test" } } }, error: null }), onAuthStateChange: () => {} },
    from,
    rpc: async (name: string, args: Row) => {
      if (fail[name]) return { data: null, error: fail[name] };
      if (name.includes("request")) calls.push(`${name}:${JSON.stringify(args)}`);
      if (name === "post_campus_request") tables.campus_request_directory.unshift(request("new", { requester_id: "me", title: args.p_title }));
      if (name === "close_campus_request") tables.campus_request_directory.find(row => row.id === args.p_request_id)!.status = "closed";
      if (name === "start_request_conversation") tables.conversation_directory = [{ conversation_id: "chat-1", other_user_id: args.p_responder_id, other_user_name: "Esi" }];
      if (name === "respond_campus_request") tables.campus_request_response_directory.push({ id: "r9", request_id: args.p_request_id, responder_id: "me", message: args.p_message, price: args.p_price });
      return { data: name === "start_request_conversation" ? "chat-1" : [], error: null };
    },
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
    channel: () => { const channel = { on: () => channel, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) }; return channel; },
    removeChannel: async () => {},
  };
  return { client: client as unknown as DashboardClient, calls };
}

const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
async function setup(requests: Row[], { replies = [] as Row[], tables = {} as Record<string, Row[]>, fail = {} as Parameters<typeof fakeClient>[1] } = {}) {
  const { client, calls } = fakeClient({ ...tables, campus_request_directory: requests, campus_request_response_directory: replies }, fail);
  const env = {
    skillflexSupabase: client, syncSkillflexServerSession: async () => {}, location: { replace: () => {} },
    setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    skillflexLoading: { pageMarkup: () => "", markup: () => "", showError: (target: Element) => { target.textContent = "Load failed"; } },
  } as unknown as ShellWindow;
  render(<Dashboard window={env} sections={{ home: <Discover />, requests: <Requests />, activity: <Activity />, messages: <Messages /> }} wrapper={Providers} />);
  await settle();
  const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const type = (selector: string, value: string) => fireEvent.change($(selector), { target: { value } });
  const submit = async (selector: string) => { fireEvent.submit($(selector)); await settle(); };
  const click = async (selector: string) => { fireEvent.click($(selector)); await settle(); };
  const titles = (grid = "#request-board-grid") => [...document.querySelectorAll(`${grid} .request-card h2`)].map(node => node.textContent);
  return { $, type, submit, click, titles, calls };
}

test("filters the board by campus, own posts and replies", async () => {
  const page = await setup([request("a"), request("b", { campus: "KNUST" }), request("c", { requester_id: "me" }), request("d", { expires_at: "2020-01-01T00:00:00Z" }), request("e", { requester_id: "bad" })],
    { replies: [{ id: "r1", request_id: "d", responder_id: "me", message: "I can help you", price: null }], tables: { user_blocks: [{ blocked_id: "bad" }] } });
  expect(page.titles()).toEqual(["Request a", "Request c"]);
  page.type("#request-board-filter", "mine");
  expect(page.titles()).toEqual(["Request c"]);
  page.type("#request-board-filter", "responses");
  expect(page.titles()).toEqual(["Request d"]);
  expect(page.$("#request-board-grid .request-response").textContent).toContain("Your response");
  expect(page.$("#request-board-grid .request-meta").textContent).toContain("Expired");
});

test("posts a request and shows it under My requests; a failed post keeps the text", async () => {
  const fail: Parameters<typeof fakeClient>[1] = { post_campus_request: { message: "offline" } };
  const page = await setup([], { fail });
  await page.click("#request-post-open");
  page.type("#request-title", "Poster for our club");
  page.type("#request-description", "An A3 poster for the welcome event");
  await page.submit("#request-post-modal form");
  expect(page.$("#request-post-feedback").textContent).toBe("offline");
  expect(page.$<HTMLInputElement>("#request-title").value).toBe("Poster for our club");
  delete fail.post_campus_request;
  await page.submit("#request-post-modal form");
  expect(page.calls.find(call => call.startsWith("post_campus_request"))).toContain('"p_budget":null');
  expect(page.$<HTMLSelectElement>("#request-board-filter").value).toBe("mine");
  expect(page.titles()).toEqual(["Poster for our club"]);
  expect(page.$<HTMLDialogElement>("#request-post-modal").open).toBe(false);
});

test("offers to help once", async () => {
  const page = await setup([request("a")]);
  await page.click("[data-reply-request='a']");
  page.type("#request-reply-message", "I can design this today");
  page.type("#request-reply-price", "35");
  await page.submit("#request-reply-modal form");
  expect(page.calls).toContain('respond_campus_request:{"p_request_id":"a","p_message":"I can design this today","p_price":35}');
  const button = page.$<HTMLButtonElement>("#request-board-grid [data-reply-request='a']");
  expect([button.disabled, button.textContent]).toEqual([true, "Response sent"]);
});

test("a duplicate report is explained in the dialog", async () => {
  const page = await setup([request("a")], { fail: { report_campus_request: { code: "23505", message: "duplicate key" } } });
  await page.click("[data-report-request='a']");
  page.type("#request-report-message", "This looks like spam");
  await page.submit("#request-report-modal form");
  expect(page.$("#request-report-feedback").textContent).toBe("You have already submitted a response or report for this request.");
});

test("closes an own request, and restores it when closing fails", async () => {
  const fail: Parameters<typeof fakeClient>[1] = { close_campus_request: { message: "offline" } };
  const page = await setup([request("c", { requester_id: "me" })], { fail });
  page.type("#request-board-filter", "mine");
  await page.click("[data-close-request='c']");
  expect(page.$("[data-close-request='c']")).not.toBeNull();
  delete fail.close_campus_request;
  await page.click("[data-close-request='c']");
  expect(page.$("[data-close-request='c']")).toBeNull();
  expect(page.$("#request-board-grid .request-meta").textContent).toContain("Closed");
});

test("messages a responder in the new conversation", async () => {
  const page = await setup([request("c", { requester_id: "me" })], { replies: [{ id: "r1", request_id: "c", responder_id: "u2", responder_name: "Esi", message: "I can help you", price: 20 }] });
  await page.click("[data-request-chat='c']");
  expect(page.calls).toContain('start_request_conversation:{"p_request_id":"c","p_responder_id":"u2"}');
  expect(window.location.hash).toBe("#messages");
  expect(page.$("#view-messages").textContent).toContain("Esi");
});

test("a failed first load offers Retry, a failed refresh keeps the board, and more pages load", async () => {
  const fail: Parameters<typeof fakeClient>[1] = { campus_request_directory: { message: "offline" } };
  const page = await setup(Array.from({ length: 30 }, (_, index) => request(String(index))), { fail });
  expect(page.$("#request-board-grid").textContent).toBe("Load failed");
  delete fail.campus_request_directory;
  await page.click("#request-board-refresh");
  expect(page.titles()).toHaveLength(24);
  fail.campus_request_directory = { message: "offline" };
  await page.click("#request-board-refresh");
  expect(page.titles()).toHaveLength(24);
  expect(page.$("#request-board-feedback").dataset.state).toBe("error");
  delete fail.campus_request_directory;
  await page.click("[data-more-requests]");
  expect(page.calls.at(-1)).toBe("board:48");
  expect(page.titles()).toHaveLength(30);
  expect(page.$("[data-more-requests]")).toBeNull();
});

test("Discover features online requests until the student searches", async () => {
  window.history.replaceState(null, "", "/#home");
  const page = await setup([request("a"), request("b", { delivery_method: "in_person" }), request("c", { requester_id: "me" })]);
  expect(page.titles("#marketplace-grid")).toEqual(["Request a"]);
  expect(page.$("#marketplace-result-count").textContent).toBe("0 services · 1 online request");
  page.type("#global-search", "logo");
  await settle();
  expect(page.titles("#marketplace-grid")).toEqual([]);
});

test("My activity counts upcoming bookings", async () => {
  window.history.replaceState(null, "", "/#activity");
  const booking = { id: "b1", service_id: "s1", provider_id: "p1", customer_id: "me", customer_name: "Ama Mensah", service_title: "Logo", status: "pending", scheduled_at: future, amount: 50, currency: "GHS", created_at: future };
  const page = await setup([], { tables: { booking_directory: [booking] } });
  expect(page.$("#view-activity [data-activity-count='bookings']").textContent).toBe("1");
  expect(page.$("#view-activity .activity-account-name").textContent).toBe("Ama Mensah");
  await page.click("#view-activity [data-page-link='requests']");
  expect(window.location.hash).toBe("#requests");
});
