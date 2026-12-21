// A small in-memory Supabase HTTP API for browser checks: the real supabase-js
// SDK talks to it, so query building, sessions and uploads are exercised too.
// Unsupported filters and unknown functions fail loudly instead of passing.
const { randomUUID } = require("node:crypto");

const compare = (a, b) => (a === b ? 0 : a > b ? 1 : -1);
const filters = {
  eq: (value, wanted) => String(value) === wanted,
  neq: (value, wanted) => String(value) !== wanted,
  is: (value, wanted) => wanted === "null" ? value === null || value === undefined : String(value) === wanted,
  lt: (value, wanted) => compare(String(value), wanted) < 0,
  gt: (value, wanted) => compare(String(value), wanted) > 0,
  in: (value, wanted) => wanted.slice(1, -1).split(",").map(item => item.replace(/^"|"$/g, "")).includes(String(value)),
};

function createFakeSupabase({ tables, functions, userId }) {
  const uploads = [];
  const problems = [];
  const failing = new Set();
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(body === undefined ? "" : JSON.stringify(body)); };
  const readBody = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return Buffer.concat(chunks); };

  // Resolves true when the request was for Supabase.
  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const [, service, , kind, name] = url.pathname.split("/");
    if (!["rest", "auth", "storage", "realtime"].includes(service)) return false;
    if (!req.headers.authorization && service !== "realtime" && req.method !== "GET") problems.push(`${req.method} ${url.pathname} was sent without a session`);
    const body = await readBody(req);
    if (service === "auth") { send(res, 200, { id: userId, email: "ama@st.ug.edu.gh" }); return true; }
    if (service === "storage") {
      if (req.method === "GET") { res.writeHead(404).end(); return true; }
      uploads.push({ method: req.method, path: decodeURIComponent(url.pathname.replace("/storage/v1/object/", "")), size: body.length, body: req.method === "DELETE" ? body.toString() : "" });
      send(res, 200, req.method === "DELETE" ? [] : { Key: url.pathname, Id: randomUUID() });
      return true;
    }
    if (service !== "rest") { res.writeHead(404).end(); return true; }
    if (failing.has(kind === "rpc" ? name : kind) || failing.has(`${req.method} ${kind}`)) { send(res, 500, { message: "Forced failure", code: "XX000" }); return true; }
    if (kind === "rpc") {
      if (!functions[name]) { problems.push(`Unknown function ${name}`); send(res, 404, { code: "PGRST202", message: `Unknown function ${name}` }); return true; }
      send(res, 200, functions[name](body.length ? JSON.parse(body) : {}) ?? null);
      return true;
    }
    if (!tables[kind]) { problems.push(`Unknown table ${kind}`); send(res, 404, { code: "PGRST205", message: `Unknown table ${kind}` }); return true; }
    let rows = tables[kind];
    for (const [column, expression] of url.searchParams) {
      if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(column)) continue;
      const operator = expression.slice(0, expression.indexOf("."));
      if (!filters[operator]) { problems.push(`Unsupported filter ${kind}.${column}=${expression}`); send(res, 400, { message: "Unsupported filter" }); return true; }
      rows = rows.filter(row => filters[operator](row[column], expression.slice(operator.length + 1)));
    }
    if (req.method === "POST") {
      const added = [].concat(JSON.parse(body)).map(row => ({ id: randomUUID(), created_at: new Date().toISOString(), ...row }));
      tables[kind].push(...added);
      rows = added;
    } else if (req.method === "PATCH") rows.forEach(row => Object.assign(row, JSON.parse(body)));
    else if (req.method === "DELETE") tables[kind] = tables[kind].filter(row => !rows.includes(row));
    const order = (url.searchParams.get("order") || "").split(",").filter(Boolean).map(item => item.split("."));
    rows = [...rows].sort((a, b) => { for (const [column, direction] of order) { const result = compare(a[column], b[column]); if (result) return direction === "desc" ? -result : result; } return 0; });
    const total = rows.length;
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = url.searchParams.get("limit");
    rows = rows.slice(offset, limit === null ? undefined : offset + Number(limit));
    const headers = { "Content-Range": `${rows.length ? `${offset}-${offset + rows.length - 1}` : "*"}/${total}` };
    if (req.method === "HEAD") { res.writeHead(200, headers).end(); return true; }
    if (String(req.headers.accept).includes("pgrst.object")) { send(res, rows.length === 1 ? 200 : 406, rows.length === 1 ? rows[0] : { code: "PGRST116", message: "Expected one row" }); return true; }
    send(res, 200, rows, headers);
    return true;
  }
  return { handle, uploads, problems, failing, tables };
}
module.exports = { createFakeSupabase };
