// Drives the React dashboard, signed in, in headless Chrome. It serves the built
// index.html (run npm run build first) with the site's real Content Security Policy
// and answers the real Supabase SDK from memory. It never contacts Supabase,
// Paystack or a push service. CHROME_PATH can override the browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { start } = require("./support/loading-harness.cjs");
const { readable } = require("./support/readable.cjs");
const { createFakeSupabase } = require("./support/fake-supabase.cjs");
const { contentSecurityPolicy, serializePolicy } = require("../api/_lib/content-security-policy");

const root = path.resolve(__dirname, "..");
const built = path.join(root, "dist", "public");
const shots = path.join(os.tmpdir(), "skillflex-dashboard-screenshots");
const mime = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const day = days => new Date(Date.now() + days * 864e5).toISOString();
const uuid = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const [me, kwame, efua, kofi] = [1, 2, 3, 4].map(uuid);
const campus = "University of Ghana";

const directory = (number, provider, name, category, title, price, extra = {}) => ({ service_id: uuid(number), provider_id: provider, full_name: name, avatar_url: "", university: campus, course: "Student", category, service_title: title, service_description: "Friendly, reliable help from a fellow student.", price, currency: "GHS", accepts_groups: false, campus_verified: true, completed_bookings: 3, negotiation_mode: "fixed", price_type: "fixed", service_created_at: day(-1), skills: [], bio: "", ...extra });
const booking = (number, extra) => ({ id: uuid(number), service_id: uuid(11), provider_id: kwame, customer_id: me, customer_name: "Ama Mensah", service_title: "Calculus tutoring", category: "Tutoring", agreed_price: 60, listed_price: 60, currency: "GHS", scheduled_at: day(3), status: "pending", duration_minutes: 60, payment_status: "not_due", created_at: day(-1), ...extra });
const notice = (number, extra) => ({ id: uuid(number), user_id: me, kind: "booking", title: `Notice ${number}`, body: "Something happened.", read_at: null, created_at: day(-number / 100), conversation_id: null, booking_id: null, target_path: null, ...extra });

const tables = {
  profiles: [{ id: me, full_name: "Ama Mensah", university: campus, course: "Computer Science", bio: "Third-year student.", campus_verified: false, university_email: "", role: "student", skills: ["Design"], avatar_url: "", onboarding_completed: true, phone_number: "", notify_booking_updates: true, notify_messages: true, cv_path: null, cv_name: null }],
  provider_directory: [directory(11, kwame, "Kwame Asante", "Tutoring", "Calculus tutoring", 60, { accepts_groups: true, negotiation_mode: "negotiation" }), directory(12, efua, "Efua Boateng", "Design", "Logo design", 120), directory(13, kofi, "Kofi Annan", "Tech help", "Laptop repair", 80)],
  services: [{ id: uuid(14), provider_id: me, title: "Resume review", category: "Writing", price: 70, description: "One-hour session.", accepts_groups: false, is_active: true, currency: "GHS", negotiation_mode: "negotiation", price_type: "fixed", created_at: day(-2) }],
  booking_directory: [booking(21), booking(22, { service_id: uuid(14), provider_id: me, customer_id: kofi, customer_name: "Kofi Annan", service_title: "Resume review", category: "Writing" }), booking(23, { service_id: uuid(14), provider_id: me, customer_id: efua, customer_name: "Efua Boateng", service_title: "Resume review", status: "completed", scheduled_at: day(-4), customer_completed_at: day(-3), payment_status: "paid" })],
  conversation_directory: [{ conversation_id: uuid(31), other_user_id: kwame, other_user_name: "Kwame Asante" }],
  messages: [{ id: uuid(41), conversation_id: uuid(31), sender_id: kwame, body: "Hello Ama, are you free?", created_at: day(-1), read_at: null, delivered_at: null, reply_to: null }],
  notifications: [notice(51, { title: "Booking update", booking_id: uuid(22) }), notice(52, { title: "Please read me" }), notice(53, { title: "Please delete me" }), notice(54, { kind: "message", title: "New message", conversation_id: uuid(31) }), ...Array.from({ length: 9 }, (_, index) => notice(60 + index, { read_at: day(0) }))],
  campus_request_directory: [{ id: uuid(71), requester_id: kofi, requester_name: "Kofi Annan", campus, category: "Design", title: "Poster for our club", description: "An A3 poster for the welcome event.", budget: 40, delivery_method: "online", expires_at: day(5), status: "open", created_at: day(-1) }],
  campus_request_response_directory: [],
  group_directory: [{ id: uuid(81), host_id: efua, provider_id: kwame, service_id: uuid(11), service_title: "Calculus tutoring", title: "Midterm study session", host_name: "Efua Boateng", scheduled_at: day(6), capacity: 4, member_count: 2, proposed_price_per_person: 45, status: "open", invite_message: "" }],
  group_booking_members: [], saved_services: [], user_blocks: [], reviews: [], portfolio_items: [], service_negotiation_settings: [], provider_availability: [], user_locations: [],
  provider_portfolio_directory: [], price_negotiations: [], price_offers: [], support_tickets: [], reports: [], verification_requests: [], bookings: [],
  student_identifiers: [{ student_id: me, student_id_number: "10987654" }],
};
const find = (table, id) => db.tables[table].find(row => row.id === id);
const calls = [];
const record = (name, work) => args => { calls.push({ name, args }); return work?.(args); };
const functions = {
  skillmate_unread_counts: () => [{ notification_count: db.tables.notifications.filter(row => !row.read_at && row.kind !== "message").length, message_count: db.tables.messages.filter(row => !row.read_at && row.sender_id !== me).length }],
  record_marketplace_journey: () => null,
  recent_conversation_messages: ({ conversation_ids }) => db.tables.messages.filter(row => conversation_ids.includes(row.conversation_id)),
  save_account_profile: record("save_account_profile", args => { Object.assign(db.tables.profiles[0], { full_name: args.p_full_name, university: args.p_university, bio: args.p_bio, phone_number: args.p_phone_number, avatar_url: args.p_avatar_url }); }),
  save_provider_availability: record("save_provider_availability", args => { db.tables.provider_availability = [{ provider_id: me, timezone: args.p_timezone, slot_minutes: args.p_slot_minutes, weekly_hours: args.p_weekly_hours, blocked_dates: args.p_blocked_dates, is_published: args.p_is_published }]; }),
  join_group_booking: record("join_group_booking", ({ p_group_id }) => { find("group_directory", p_group_id).member_count++; db.tables.group_booking_members.push({ group_booking_id: p_group_id, student_id: me }); }),
  leave_group_booking: record("leave_group_booking", ({ p_group_id }) => { find("group_directory", p_group_id).member_count--; db.tables.group_booking_members = db.tables.group_booking_members.filter(row => row.group_booking_id !== p_group_id); }),
  create_group_booking: record("create_group_booking", args => { const id = randomUUID(); db.tables.group_directory.push({ id, host_id: me, provider_id: kwame, service_id: args.p_service_id, service_title: "Calculus tutoring", title: args.p_title, host_name: "Ama Mensah", scheduled_at: args.p_scheduled_at, capacity: args.p_capacity, member_count: 1, proposed_price_per_person: args.p_price, status: "open" }); db.tables.group_booking_members.push({ group_booking_id: id, student_id: me }); return id; }),
  post_campus_request: record("post_campus_request", args => { db.tables.campus_request_directory.push({ id: randomUUID(), requester_id: me, requester_name: "Ama Mensah", campus, category: args.p_category, title: args.p_title, description: args.p_description, budget: args.p_budget, delivery_method: args.p_delivery, expires_at: day(7), status: "open", created_at: day(0) }); }),
  respond_campus_request: record("respond_campus_request", args => { db.tables.campus_request_response_directory.push({ id: randomUUID(), request_id: args.p_request_id, responder_id: me, responder_name: "Ama Mensah", message: args.p_message, price: args.p_price, created_at: day(0) }); }),
  accept_booking_request: record("accept_booking_request", ({ p_booking_id }) => { Object.assign(find("booking_directory", p_booking_id), { provider_accepted_at: day(0), payment_status: "awaiting_payment" }); }),
};
// The same rules as supabase/migrations: one waiting offer, answered only by the other student.
const addOffer = (negotiation_id, proposer_id, amount, message = "") => db.tables.price_offers.push({ id: randomUUID(), negotiation_id, proposer_id, amount, message, status: "pending", created_at: new Date().toISOString() });
functions.create_price_negotiation = record("create_price_negotiation", args => {
  const service = db.tables.services.find(row => row.id === args.p_service_id) || db.tables.provider_directory.find(row => row.service_id === args.p_service_id);
  let negotiation = db.tables.price_negotiations.find(row => row.service_id === args.p_service_id && row.state === "open");
  if (!negotiation) db.tables.price_negotiations.push(negotiation = { id: randomUUID(), service_id: args.p_service_id, provider_id: service.provider_id, customer_id: service.provider_id === me ? kwame : me, conversation_id: args.p_conversation_id, listed_price: service.price, state: "open", agreed_price: null, accepted_offer_id: null, agreed_scope_snapshot: "", created_at: new Date().toISOString() });
  assert.ok(!db.tables.price_offers.some(row => row.negotiation_id === negotiation.id && row.status === "pending"), "one offer waits at a time");
  addOffer(negotiation.id, me, args.p_initial_amount, args.p_message);
  return negotiation.id;
});
functions.decide_price_offer = record("decide_price_offer", args => {
  const offer = find("price_offers", args.p_offer_id);
  assert.ok(offer.status === "pending" && offer.proposer_id !== me);
  offer.status = { accept: "accepted", reject: "rejected", counter: "countered" }[args.p_action];
  if (args.p_action === "counter") addOffer(offer.negotiation_id, me, args.p_counter_amount, args.p_message);
  if (args.p_action === "accept") Object.assign(find("price_negotiations", offer.negotiation_id), { state: "agreed", agreed_price: offer.amount, accepted_offer_id: offer.id });
  return offer.id;
});
const db = createFakeSupabase({ tables, functions, userId: me });
const api = {
  "/api/session": () => ({}),
  "/api/payouts": () => ({ availableMinor: 5000, earnedMinor: 7000, reservedMinor: 0, pendingMinor: 2000, withdrawnMinor: 0, recipients: [], withdrawals: [], ledger: [], transfersEnabled: false, testMode: true, banks: [] }),
};

const server = http.createServer(async (req, res) => {
  const origin = `http://${req.headers.host}`;
  const { pathname } = new URL(req.url, origin);
  try {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", serializePolicy(contentSecurityPolicy({ production: true, supabaseUrl: origin })));
    if (await db.handle(req, res)) return;
    if (api[pathname]) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(api[pathname]())); return; }
    if (pathname === "/supabase-config.js") { res.setHeader("Content-Type", mime[".js"]); res.end(`window.SKILLFLEX_SUPABASE_CONFIG=${JSON.stringify({ url: origin, anonKey: "anon", accountDeletionAvailable: true, supportEmail: "help@skillflex.test" })};`); return; }
    const name = pathname.slice(1) || "index.html";
    const file = [built, root].map(base => path.join(base, name)).find(candidate => fs.existsSync(candidate) && mime[path.extname(candidate)]);
    if (!file || name.includes("..")) { res.writeHead(404).end(); return; }
    res.setHeader("Content-Type", mime[path.extname(file)]);
    res.end(fs.readFileSync(file));
  } catch (error) { db.problems.push(`${req.method} ${req.url}: ${error.stack}`); res.writeHead(500).end(); }
});

async function main() {
  const page = await start({ server });
  const { evaluate, waitFor, call } = page;
  const text = value => JSON.stringify(value);
  const visible = selector => `(()=>{const e=document.querySelector(${text(selector)});return !!e&&e.getClientRects().length>0})()`;
  const shows = (selector, content) => waitFor(`document.querySelector(${text(selector)})?.textContent.includes(${text(content)})`);
  // Real mouse input, so covered or off-screen controls fail.
  const point = async selector => {
    await waitFor(visible(selector));
    await evaluate(`document.querySelector(${text(selector)}).scrollIntoView({block:"center",behavior:"instant"})`);
    await page.wait(60);
    // Search scrolls smoothly to its results: click only once the target stands still.
    let last = null;
    for (let still = 0, tries = 0; still < 3 && tries < 60; tries++) {
      const now = await evaluate(`(()=>{const r=document.querySelector(${text(selector)}).getBoundingClientRect();return Math.round(r.x)+","+Math.round(r.y)})()`);
      still = now === last ? still + 1 : 0;
      last = now;
      await page.wait(30);
    }
    const at = await evaluate(`(()=>{const e=document.querySelector(${text(selector)}),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return {x,y,hit:!!h&&(e===h||e.contains(h)||h.contains(e)),by:h?.outerHTML.slice(0,120)}})()`);
    assert.ok(at.hit, `${selector} is covered by ${at.by}`);
    return at;
  };
  const mouse = (type, x, y) => call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  const click = async selector => { const { x, y } = await point(selector); await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y); };
  const type = async (selector, value) => { await click(selector); await evaluate(`document.querySelector(${text(selector)}).select?.()`); await call("Input.insertText", { text: value }); };
  const choose = (selector, value) => evaluate(`(()=>{const e=document.querySelector(${text(selector)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(e,${text(value)});e.dispatchEvent(new Event("change",{bubbles:true}))})()`);
  const attachImage = selector => evaluate(`(async()=>{const c=document.createElement("canvas");c.width=900;c.height=700;const x=c.getContext("2d");x.fillStyle="#c33";x.fillRect(0,0,900,700);const b=await new Promise(r=>c.toBlob(r,"image/png"));const d=new DataTransfer();d.items.add(new File([b],"photo.png",{type:"image/png"}));const e=document.querySelector(${text(selector)});e.files=d.files;e.dispatchEvent(new Event("change",{bubbles:true}))})()`);
  const go = async name => { await evaluate(`location.hash=${text(name)}`); await waitFor(visible(`#view-${name}`)); };
  const closed = selector => waitFor(`!document.querySelector(${text(selector)}).open`);
  const step = async (label, work) => {
    try { await work(); console.log(`PASS ${label}`); }
    catch (error) { await page.screenshot(path.join(shots, "failure.png")); throw new Error(`${label}: ${error.message}\nPage errors: ${page.pageErrors.join("\n")}\nServer: ${db.problems.join("\n")}`); }
  };

  try {
    const session = { access_token: "header.payload.signature", refresh_token: "refresh", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: me, email: "ama@st.ug.edu.gh", aud: "authenticated", app_metadata: { provider: "email" }, user_metadata: {} } };
    await call("Page.addScriptToEvaluateOnNewDocument", { source: `window.__csp=[];document.addEventListener("securitypolicyviolation",e=>window.__csp.push(e.violatedDirective+" "+e.blockedURI));try{localStorage.getItem("sb-127-auth-token")||localStorage.setItem("sb-127-auth-token",${text(JSON.stringify(session))})}catch{}` });
    await page.viewport(1280);
    const sections = ["home", "activity", "requests", "bookings", "messages", "saved", "provider", "earnings", "profile-settings", "help-support"];

    await step("signs in from the stored session and lists services and an online request", async () => {
      await page.open("index.html");
      await waitFor(`document.querySelectorAll("#marketplace-grid .provider-card").length===4`, 15000);
      await shows("#marketplace-grid", "Poster for our club");
      await shows(".notification-count", "4");
      await evaluate(`document.querySelector(".discover-invites").scrollIntoView({block:"end",behavior:"instant"})`);
      await page.wait(300);
      await page.screenshot(path.join(shots, "home-invites.png"));
      await evaluate("scrollTo({top:0,behavior:'instant'})");
    });
    await step("every section fits at 1280, 768, 390 and 320 px, in both themes, without duplicate ids", async () => {
      for (const theme of ["light", "dark"]) {
        await evaluate(`document.documentElement.dataset.theme=${text(theme)}`);
        for (const width of [1280, 768, 390, 320]) {
          await page.viewport(width);
          for (const name of sections) {
            await go(name);
            await page.wait(40);
            const state = await evaluate(`({overflow:document.documentElement.scrollWidth-innerWidth,ids:[...document.querySelectorAll("[id]")].map(e=>e.id).filter((id,i,all)=>all.indexOf(id)!==i),pending:document.querySelector(${text(`#view-${name}`)}).textContent.includes("later step"),heading:!!document.querySelector(${text(`#view-${name} h1`)})})`);
            assert.ok(state.overflow <= 1, `${name} at ${width}px overflows by ${state.overflow}px`);
            assert.deepEqual(state.ids, [], `${name} has duplicate ids`);
            assert.ok(state.heading && !state.pending, `${name} is still a placeholder`);
            if ((width === 1280 && theme === "light") || (width === 390 && theme === "dark")) {
              await page.wait(380); // The section fade and the menu marker have finished.
              await page.screenshot(path.join(shots, `${name}-${width}-${theme}.png`));
            }
          }
        }
      }
      await evaluate(`document.documentElement.dataset.theme="light"`);
      await page.viewport(1280);
    });
    await step("Notifications: load more, read, swipe to delete, failed delete restores the row", async () => {
      await click("#notifications-button");
      await waitFor(`document.querySelectorAll(".notification-item").length===10`);
      await page.screenshot(path.join(shots, "notifications.png"));
      await click("#notifications-more");
      await waitFor(`document.querySelectorAll(".notification-item").length===13`);
      const row = id => `[data-notification-id="${uuid(id)}"]`;
      await click(`${row(52)} [aria-label^="Mark as read"]`);
      await waitFor(`document.querySelector('${row(52)}').classList.contains("is-read")`);
      await shows(".notification-count", "3");
      const swipeLeft = async selector => { const { x, y } = await point(selector); await mouse("mousePressed", x, y); for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x - i * 20, y); await mouse("mouseReleased", x - 120, y); };
      db.failing.add("notifications");
      await swipeLeft(`${row(53)} h3`);
      await shows("#notifications-status", "Could not delete");
      assert.ok(await evaluate(`!!document.querySelector('${row(53)}')`), "A failed delete restores the row");
      db.failing.clear();
      await swipeLeft(`${row(53)} h3`);
      await waitFor(`!document.querySelector('${row(53)}')`);
      await shows("#notifications-status", "Notification deleted");
      assert.ok(!db.tables.notifications.some(item => item.id === uuid(53)));
    });
    await step("Notifications open their booking and chat; Escape closes the dialog", async () => {
      await click(`[data-notification-id="${uuid(51)}"] .notification-content > button`);
      await waitFor(visible(`#user-booking-list [data-booking-card-id="${uuid(22)}"]`));
      await click("#notifications-button");
      await click(`[data-notification-id="${uuid(54)}"] .notification-content > button`);
      await waitFor(visible("#view-messages"));
      await shows("#view-messages", "Hello Ama, are you free?");
      await click("#notifications-button");
      await waitFor(`document.querySelector("#notifications-modal").open`);
      await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await closed("#notifications-modal");
    });
    await step("Discover restores the search and filters after a reload", async () => {
      await go("home");
      await type("#global-search", "logo");
      await click("#marketplace-search-submit");
      await click("#marketplace-filter-trigger");
      await type('#marketplace-filters [name="max"]', "200");
      await choose('#marketplace-filters [name="sort"]', "price-low");
      await evaluate("window.__beforeReload=true");
      await call("Page.reload");
      await waitFor(`!window.__beforeReload&&document.querySelectorAll("#marketplace-grid .provider-card").length===1`, 15000);
      assert.deepEqual(await evaluate(`[document.querySelector("#global-search").value,...["max","sort"].map(name=>document.querySelector('#marketplace-filters [name="'+name+'"]').value)]`), ["logo", "200", "price-low"]);
      await shows("#discovery-resume", "restored for this tab");
      await click("[data-clear-filters]");
      await click("#search-clear");
      await waitFor(`document.querySelectorAll("#marketplace-grid .provider-card").length===4`);
      await click("#marketplace-filter-trigger");
    });
    await step("Group bookings: failed join rolls back; join, leave and start one", async () => {
      await go("home");
      await click("#marketplace-grid [aria-label='View Calculus tutoring details']");
      await click(".group-detail-callout button");
      await shows("#group-grid", "2 of 4 students joined");
      await page.screenshot(path.join(shots, "groups.png"));
      db.failing.add("join_group_booking");
      await click("[data-join-group]");
      await shows("#toast", "Could not update your group booking");
      await shows("#group-grid", "2 of 4 students joined");
      await waitFor(`!document.querySelector("[data-join-group]").disabled`);
      db.failing.clear();
      await click("[data-join-group]");
      await shows("#group-grid", "3 of 4 students joined");
      await waitFor(`!document.querySelector("[data-join-group]").disabled`);
      await click("[data-join-group]");
      await shows("#group-grid", "2 of 4 students joined");
      await click("#groups-modal [data-open='group-modal']");
      await waitFor(visible("#group-message"));
      assert.equal(await evaluate(`document.querySelector("#group-price").value`), "51");
      await type("#group-message", "Finals revision");
      await click("#group-modal [type=submit]");
      await closed("#group-modal");
      await shows("#group-grid", "Finals revision");
      assert.equal(calls.find(item => item.name === "create_group_booking").args.p_capacity, 4);
      await click("#groups-modal .modal-close");
    });
    await step("Help & support sends a ticket with a compressed screenshot; a failure removes the file and keeps the text", async () => {
      await go("help-support");
      await shows("#support-contact", "Email help@skillflex.test");
      await choose("#support-category", "Bug");
      await type("#support-message", "The page does not scroll on my phone.");
      await attachImage("#support-screenshot");
      await click("#support-ticket-submit");
      await shows("#support-ticket-feedback", "Your report was sent");
      const [ticket] = db.tables.support_tickets;
      assert.match(ticket.screenshot_url, new RegExp(`^${me}/[0-9a-f-]+\\.webp$`));
      assert.ok(db.uploads.some(item => item.path === `support-screenshots/${ticket.screenshot_url}` && item.size > 0));
      assert.equal(await evaluate(`document.querySelector("#support-message").value`), "");
      db.failing.add("POST support_tickets");
      await choose("#support-category", "Bug");
      await type("#support-message", "This one fails to send.");
      await attachImage("#support-screenshot");
      await click("#support-ticket-submit");
      await shows("#support-ticket-feedback", "We could not send your report");
      db.failing.clear();
      assert.equal(db.tables.support_tickets.length, 1);
      assert.equal(await evaluate(`document.querySelector("#support-message").value`), "This one fails to send.");
      const uploaded = db.uploads.filter(item => item.method === "POST" && item.path.startsWith("support-screenshots/")).at(-1).path.replace("support-screenshots/", "");
      assert.ok(db.uploads.some(item => item.method === "DELETE" && item.body.includes(uploaded)), "The unused screenshot is deleted");
    });
    await step("Settings: photo upload, saved name, theme toggle and reload", async () => {
      await go("profile-settings");
      await attachImage("#settings-avatar-file");
      await type("#settings-full-name", "Ama B. Mensah");
      await click("#account-profile-form [type=submit]");
      await shows("#account-profile-feedback", "Your profile has been saved.");
      assert.ok(db.uploads.some(item => item.path.startsWith(`profile-avatars/${me}/`) && item.size > 0));
      const before = await evaluate(`document.documentElement.dataset.theme`);
      const after = before === "dark" ? "light" : "dark";
      await click(".appearance-settings [data-theme-toggle]");
      assert.equal(await evaluate(`document.documentElement.dataset.theme`), after);
      await page.open("index.html#profile-settings");
      await waitFor(`document.querySelector("#settings-full-name")?.value==="Ama B. Mensah"`, 15000);
      assert.equal(await evaluate(`document.documentElement.dataset.theme`), after);
      await click(".appearance-settings [data-theme-toggle]");
    });
    await step("My listings publishes hours", async () => {
      await go("provider");
      await click("#availability-settings > summary");
      await click("#availability-enabled");
      await click("[data-hours-day='1'] .availability-day-toggle");
      await click("#availability-form [type=submit]");
      await shows("#availability-summary-status", "Published");
      assert.deepEqual(db.tables.provider_availability[0].weekly_hours, [{ day: 1, start: "09:00", end: "17:00" }]);
    });
    await step("Service editor: every label and description points at a real field", async () => {
      await go("provider");
      await click("#view-provider .view-heading .button-primary");
      await waitFor(visible("#service-modal"));
      assert.deepEqual(await evaluate(`[...document.querySelectorAll("#service-modal [aria-describedby],#service-modal [aria-labelledby],#service-modal label[for]")].flatMap(e=>["aria-describedby","aria-labelledby","for"].flatMap(k=>(e.getAttribute(k)||"").split(" "))).filter(id=>id&&!document.getElementById(id))`), []);
      assert.deepEqual(await evaluate(`[...document.querySelectorAll("#service-modal [name=service-negotiation-mode]")].map(e=>e.value)`), ["fixed", "negotiation", "range"]);
      await click("#service-modal .modal-close");
      await closed("#service-modal");
    });
    await step("Campus requests: offer to help and post", async () => {
      await go("requests");
      await click("#request-board-grid [data-reply-request]");
      await type("#request-reply-message", "I can design this today.");
      await click("#request-reply-modal [type=submit]");
      await shows("#request-board-grid", "Response sent");
      await click("#request-post-open");
      await type("#request-title", "Help moving my desk");
      await type("#request-description", "One desk from Sarbah Hall to Legon Hall.");
      await click("#request-post-modal [type=submit]");
      await shows("#request-board-grid", "Help moving my desk");
    });
    await step("Bookings: accept a received request; Messages: send", async () => {
      await go("bookings");
      await evaluate(`[...document.querySelectorAll("#view-bookings button")].find(b=>b.textContent.startsWith("Received")).id="test-received"`);
      await click("#test-received");
      await waitFor(`[...document.querySelectorAll("#user-booking-list button")].some(b=>b.textContent==="Accept"&&(b.id="test-accept"))`);
      await click("#test-accept");
      await waitFor(`!document.querySelector("#user-booking-list")?.textContent.includes("AcceptDecline")`);
      assert.ok(calls.some(item => item.name === "accept_booking_request" && item.args.p_booking_id === uuid(22)));
      await go("messages");
      await click(`[data-chat="${uuid(31)}"]`);
      await type("#chat-compose textarea", "Yes, after 3 pm.");
      await click("#chat-compose [type=submit]");
      for (let i = 0; i < 100 && !db.tables.messages.some(item => item.body === "Yes, after 3 pm."); i++) await page.wait(50);
      assert.ok(db.tables.messages.some(item => item.body === "Yes, after 3 pm." && item.sender_id === me));
    });
    await step("Booking request: draft survives a reload, a failed send keeps it, the retry is saved once", async () => {
      await go("home");
      await click("#marketplace-grid .provider-card:has([aria-label='View Logo design details']) .card-actions .button-primary");
      await waitFor(visible("#booking-form"));
      const fill = (selector, value) => evaluate(`(()=>{const e=document.querySelector(${text(selector)}),p=e.tagName==="TEXTAREA"?HTMLTextAreaElement:e.tagName==="SELECT"?HTMLSelectElement:HTMLInputElement;Object.getOwnPropertyDescriptor(p.prototype,"value").set.call(e,${text(value)});e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input",{bubbles:true}))})()`);
      await fill("#booking-date", day(10).slice(0, 10));
      await fill("#booking-time", "11:00");
      await fill("#booking-location-type", "online");
      await evaluate('document.querySelector("#booking-instructions").open=true');
      await type("#booking-note", "Two logo ideas, please.");
      await evaluate("window.__beforeReload=true");
      await call("Page.reload");
      await waitFor('!window.__beforeReload&&document.querySelectorAll("#marketplace-grid .provider-card").length>=3', 15000);
      await click("#marketplace-grid .provider-card:has([aria-label='View Logo design details']) .card-actions .button-primary");
      await waitFor('document.querySelector("#booking-note")?.value==="Two logo ideas, please."');
      await shows("#booking-save-status", "Restored your draft");
      db.failing.add("POST bookings");
      await click("#booking-submit");
      await shows("#booking-save-status", "Your draft is still here");
      assert.equal(db.tables.bookings.length, 0);
      db.failing.clear();
      await click("#booking-submit");
      await shows("#toast", "Booking request sent");
      assert.equal(db.tables.bookings.length, 1);
      assert.equal(db.tables.bookings[0].note, "Two logo ideas, please.");
      await closed("#booking-modal");
    });
    await step("Keyboard: links move focus to the new page; Back returns; Upcoming bookings opens its filter", async () => {
      const enter = async () => { for (const kind of ["keyDown", "keyUp"]) await call("Input.dispatchKeyEvent", { type: kind, key: "Enter", code: "Enter", text: kind === "keyDown" ? "\r" : undefined, windowsVirtualKeyCode: 13 }); };
      await go("activity");
      await evaluate('document.querySelector("#view-activity [data-page-link=saved]").focus()');
      await enter();
      await page.wait(600);
      assert.equal(await evaluate('location.hash+" "+document.activeElement.tagName+" "+(document.activeElement.closest("[data-view]")?.dataset.view)'), "#saved H1 saved");
      await evaluate("history.back()");
      await waitFor(visible("#view-activity"));
      await evaluate('document.querySelector("#view-activity [data-page-link=bookings]").focus()');
      await enter();
      await waitFor(visible("#view-bookings"));
      await waitFor('[...document.querySelectorAll("#booking-tabs .active")].some(tab=>tab.textContent.startsWith("Upcoming"))');
    });
    await step("Touch: the phone menu opens, moves between pages and closes", async () => {
      await page.viewport(390);
      await call("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      const tap = async selector => { const { x, y } = await point(selector); await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.wait(350); };
      await go("home");
      await tap("#menu-toggle");
      assert.equal(await evaluate('document.querySelector("#menu-toggle").getAttribute("aria-expanded")'), "true");
      await tap('.side-nav [data-page="messages"]');
      await waitFor(visible("#view-messages"));
      assert.equal(await evaluate('document.querySelector("#sidebar").classList.contains("open")'), false);
      await call("Emulation.setTouchEmulationEnabled", { enabled: false });
      await page.viewport(1280);
    });
    await step("Text is readable and controls are named on every section, in both themes", async () => {
      const problems = [];
      for (const theme of ["light", "dark"]) {
        await evaluate(`document.documentElement.dataset.theme=${text(theme)}`);
        for (const width of [1280, 390]) {
          await page.viewport(width);
          for (const name of sections) { await go(name); await page.wait(320); problems.push(...(await evaluate(readable)).map(item => `${theme} ${width} ${name}: ${item}`)); }
        }
      }
      await evaluate('document.documentElement.dataset.theme="light"');
      await page.viewport(1280);
      assert.deepEqual([...new Set(problems)], []);
    });
    await step("Chat offers on a phone: customer offers, provider counters live, customer accepts", async () => {
      await page.viewport(390);
      await go("messages");
      if (!await evaluate(visible("#chat-compose"))) await click(`[data-chat="${uuid(31)}"]`);
      await shows(".price-line", "GH₵ 60 · Negotiate");
      const began = Date.now();
      await click(".chat-plus");
      await page.wait(350);
      await page.screenshot(path.join(shots, "offer-actions.png"));
      await click("[data-chat-action=offer]");
      // Only the other student's negotiable service is offered on, so there
      // is no service picker and never one of my own services.
      await shows(".offer-form-service", "Calculus tutoring");
      assert.equal(await evaluate('document.querySelector("#price-offer-service")'), null);
      await type("#price-offer-amount", "45");
      await page.wait(300);
      await page.screenshot(path.join(shots, "offer-sheet.png"));
      await click("#price-offer-submit");
      await shows(".offer-card", "Your offer");
      console.log(`  An offer takes ${((Date.now() - began) / 1000).toFixed(1)} s of taps`);
      await shows(".price-line", "Waiting for Kwame Asante");
      const [round] = db.tables.price_negotiations;
      const reply = async (amount, status) => {
        db.tables.price_offers.find(row => row.status === "pending").status = status;
        addOffer(round.id, kwame, amount);
        await evaluate('document.dispatchEvent(new Event("visibilitychange"))');
      };
      await reply(55, "countered");
      await shows(".offer-card", "Kwame Asante’s offer");
      await page.wait(300);
      await page.screenshot(path.join(shots, "offer-card.png"));
      await click(".offer-actions .button:nth-child(2)");
      await type("#price-offer-amount", "50");
      await click("#price-offer-submit");
      await shows(".offer-history", "Earlier offers (2)");
      // A counteroffer replaces the last card: the chat still follows it down, or
      // points to it when the reader has scrolled up.
      await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 520, deviceScaleFactor: 1, mobile: true });
      const list = 'document.querySelector("#chat-messages")';
      const atBottom = `${list}.scrollHeight-${list}.scrollTop-${list}.clientHeight<4`;
      await page.wait(200);
      assert.ok(await evaluate(atBottom), "a shorter screen, such as an open keyboard, keeps the newest entry in view");
      await evaluate(`${list}.scrollTop=0`);
      await page.wait(200);
      await reply(53, "countered");
      await shows(".offer-amount", "53");
      await waitFor(visible(".chat-new-messages"));
      await evaluate(`${list}.scrollTop=${list}.scrollHeight`);
      await page.wait(200);
      await reply(52, "countered");
      await shows(".offer-amount", "52");
      await page.wait(200);
      assert.ok(await evaluate(atBottom), "the chat follows a replaced offer");
      await page.viewport(390);
      await click(".offer-actions .button-primary");
      await shows(".offer-card[data-status=agreed]", "Price agreed");
      await shows(".price-line", "GH₵ 52 agreed");
      assert.equal(await evaluate("document.documentElement.scrollWidth - innerWidth <= 1"), true);
      await page.wait(300);
      await page.screenshot(path.join(shots, "offer-agreed.png"));
    });
    await step("Chat offers as the provider: decline, then an itemised quote", async () => {
      const id = randomUUID();
      db.tables.price_negotiations.push({ id, service_id: uuid(14), provider_id: me, customer_id: kwame, conversation_id: uuid(31), listed_price: 70, state: "open", agreed_price: null, accepted_offer_id: null, agreed_scope_snapshot: "", created_at: day(1) });
      addOffer(id, kwame, 20);
      await evaluate('document.dispatchEvent(new Event("visibilitychange"))');
      await click(".offer-card[data-status=pending] .offer-decline");
      await shows(".offer-card[data-status=rejected]", "Declined");
      await click(".chat-plus");
      await click("[data-chat-action=quote]");
      await type('[aria-label="Amount for item 1"]', "40");
      await type('[aria-label="Item 2"]', "Printing");
      await type('[aria-label="Amount for item 2"]', "12.50");
      await shows("#quote-total", "52.5");
      await page.wait(300);
      await page.screenshot(path.join(shots, "quote-sheet.png"));
      await click("#price-offer-submit");
      await shows(".offer-card.offer-mine .offer-quote", "Printing");
      assert.equal(calls.filter(item => item.name === "create_price_negotiation").at(-1).args.p_initial_amount, 52.5);
      await page.wait(300);
      await page.screenshot(path.join(shots, "quote-card.png"));
      assert.deepEqual(await evaluate(readable), [], "every price control is named and readable");
      await evaluate('document.documentElement.dataset.theme="dark"');
      await page.wait(350);
      assert.deepEqual(await evaluate(readable), [], "in the dark theme too");
      await page.screenshot(path.join(shots, "offers-dark.png"));
      await evaluate('document.documentElement.dataset.theme="light"');
      await page.viewport(1280);
      await page.screenshot(path.join(shots, "offers-desktop.png"));
    });
    await step("Report and block hides the student's services", async () => {
      await go("home");
      await click("[data-open='safety-modal']");
      await click("#safety-modal .safety-action");
      await choose("#report-target", kofi);
      await type("#report-details", "Asked for payment elsewhere.");
      await click("#report-block");
      await click("#report-modal [type=submit]");
      await closed("#report-modal");
      await waitFor(`!document.querySelector("#marketplace-grid").textContent.includes("Laptop repair")`);
      assert.equal(db.tables.reports[0].reported_user_id, kofi);
      assert.equal(db.tables.user_blocks[0].blocked_id, kofi);
    });
    await step("no page errors, CSP violations or unexpected Supabase requests", async () => {
      assert.deepEqual(page.pageErrors, []);
      assert.deepEqual(await evaluate("window.__csp"), []);
      assert.deepEqual(db.problems, []);
    });
    console.log(`Screenshots: ${shots}`);
  } finally {
    await page.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; server.close(); });
