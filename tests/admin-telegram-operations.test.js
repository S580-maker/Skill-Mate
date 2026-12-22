const { test } = require("node:test");
const assert = require("node:assert/strict");

async function loadHandlers() {
  const [sender, setup] = await Promise.all([
    import("../supabase/functions/smooth-processor/handler.mjs"),
    import("../supabase/functions/hyper-handler/handler.mjs"),
  ]);
  return { sender, setup };
}

function request(body, headers = {}, method = "POST") {
  return new Request("https://example.test/functions/v1/test", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: ["GET", "HEAD", "OPTIONS"].includes(method) ? undefined : JSON.stringify(body),
  });
}

function notificationDatabase(claims, telegramResponses = [], eventType = "booking_created") {
  const calls = [];
  const row = {
    id: 21,
    event_type: eventType,
    payload: { booking_id: "BK-00000001", service: "Tutoring", status: "pending" },
    created_at: "2026-12-10T12:00:00.000Z",
    status: "pending",
  };
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "validate_admin_notification_secret") return { data: args.p_candidate === "secret", error: null };
      if (name === "claim_admin_notification_deliveries") return { data: claims, error: null };
      if (name === "finish_admin_notification_delivery") return { data: true, error: null };
      assert.fail(`Unexpected RPC ${name}`);
    },
    from: (table) => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            assert.equal(table, "admin_notifications");
            return { data: row, error: null };
          },
        }),
      }),
    }),
    telegramResponses,
  };
}

function callbackDatabase({ recipient = { chat_id: 123, label: "Admin A" }, outcome = "reviewed" } = {}) {
  const calls = [];
  const bookingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const tables = {
    admin_recipients: recipient,
    admin_users: {
      telegram_user_id: 123,
      role: "super_admin",
      status: "active",
      profile_id: "admin-profile",
    },
    admin_notifications: {
      id: 21,
      event_type: "booking_created",
      dedupe_key: `booking_created:${bookingId}`,
    },
    bookings: {
      id: bookingId,
      status: "confirmed",
      scheduled_at: "2026-12-11T10:00:00.000Z",
      location: "Online",
      agreed_price: 50,
      currency: "GHS",
      customer: { full_name: "Student A" },
      provider: { full_name: "Provider A" },
      service: { title: "Laptop care" },
    },
  };
  return {
    calls,
    from(table) {
      return {
        select() {
          const filters = {};
          const query = {
            eq(column, value) {
              filters[column] = value;
              return query;
            },
            async maybeSingle() {
              calls.push({ type: "read", table, filters: { ...filters } });
              if (table === "admin_recipients" && filters.is_active !== true) {
                return { data: null, error: null };
              }
              if (table === "admin_recipients" && filters.chat_id !== recipient?.chat_id) {
                return { data: null, error: null };
              }
              if (table === "admin_notifications" && filters.id !== "21") {
                return { data: null, error: null };
              }
              if (table === "bookings" && filters.id !== bookingId) {
                return { data: null, error: null };
              }
              return { data: tables[table] || null, error: null };
            },
          };
          return query;
        },
      };
    },
    async rpc(name, args) {
      calls.push({ type: "rpc", name, args });
      if (name === "telegram_admin_context") {
        return {
          data: [{
            registry_bootstrapped: true,
            is_active_admin: true,
            role: "super_admin",
            label: recipient?.label || null,
            permitted: Boolean(recipient),
          }],
          error: null,
        };
      }
      assert.equal(name, "record_admin_booking_alert_action");
      return {
        data: [{
          outcome,
          assigned_to_chat_id: outcome === "assigned" ? 123 : null,
          assigned_to_label: outcome === "assigned" ? "Admin A" : null,
        }],
        error: null,
      };
    },
  };
}

function telegramCallbackRequest(action, { actorId = 123, chatId = actorId, chatType = "private" } = {}) {
  return request({
    callback_query: {
      id: `callback-${action}`,
      data: `booking:${action}:21`,
      from: { id: actorId },
      message: { chat: { id: chatId, type: chatType } },
    },
  }, { "x-telegram-bot-api-secret-token": "callback-secret" });
}

function telegramMessageRequest(text, {
  actorId = 123,
  chatId = actorId,
  chatType = "private",
  updateId = 9001,
  username = "not-used-for-auth",
} = {}) {
  return request({
    update_id: updateId,
    message: {
      text,
      from: { id: actorId, username },
      chat: { id: chatId, type: chatType },
    },
  }, { "x-telegram-bot-api-secret-token": "callback-secret" });
}

function commandDatabase({
  admin = { telegram_user_id: 123, role: "owner", status: "active", profile_id: "admin-profile" },
  permissions = {},
  results = {},
} = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const filters = {};
      const query = {
        select(columns) {
          calls.push({ type: "select", table, columns });
          return query;
        },
        eq(column, value) {
          filters[column] = value;
          return query;
        },
        order(column, options) {
          calls.push({ type: "order", table, column, options });
          return query;
        },
        limit(count) {
          calls.push({ type: "limit", table, count });
          return query;
        },
        async maybeSingle() {
          calls.push({ type: "read", table, filters: { ...filters } });
          return { data: admin?.telegram_user_id === filters.telegram_user_id ? admin : null, error: null };
        },
        then(resolve, reject) {
          const data = table === "admin_users"
            ? [admin].filter(Boolean)
            : [{ action: "owner_registered", actor_telegram_user_id: 123, target_telegram_user_id: 123, created_at: "2026-12-10T12:00:00Z" }];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.push({ type: "rpc", name, args });
      if (name === "telegram_admin_context") {
        return {
          data: [{
            registry_bootstrapped: true,
            is_active_admin: admin?.status === "active",
            role: admin?.role || null,
            label: admin ? "Telegram admin 123" : null,
            permitted: admin?.status === "active",
          }],
          error: null,
        };
      }
      if (Object.hasOwn(results, name)) {
        const result = results[name];
        if (result?.__error) return { data: null, error: result.__error };
        return { data: result, error: null };
      }
      assert.fail(`Unexpected command RPC ${name}`);
    },
  };
}

test("existing Telegram notification formatting keeps its branding, labels, Accra time and admin link", async () => {
  const { sender } = await loadHandlers();
  const message = sender.formatMessage(
    "booking_created",
    { booking_id: "BK-1", service: "<Tutoring>", status: "pending" },
    "2026-12-10T12:00:00.000Z",
    "https://admin.example.test/admin.html",
  );
  assert.match(message, /SKILLFLEX ADMIN/);
  assert.match(message, /NEW BOOKING RECEIVED/);
  assert.match(message, /Info\s+·\s+Booking activity/);
  assert.match(message, /&lt;Tutoring&gt;/);
  assert.match(message, /\(Accra\)/);
  assert.match(message, /https:\/\/admin\.example\.test\/admin\.html/);
});

test("new booking alerts add the four inline buttons without changing the existing message", async () => {
  const { sender } = await loadHandlers();
  const db = notificationDatabase([
    { state: "claimed", chat_id: 101, claim_token: "claim-a", attempts: 1 },
  ]);
  let telegramBody;
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "https://admin.example.test/admin.html",
    fetcher: async (_url, options) => {
      telegramBody = JSON.parse(options.body);
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const response = await handler(request(
    { record: { id: 21 } },
    { "x-webhook-secret": "secret" },
  ));
  assert.equal(response.status, 200);
  assert.match(telegramBody.text, /NEW BOOKING RECEIVED/);
  assert.deepEqual(telegramBody.reply_markup.inline_keyboard.map((row) => row.map((button) => button.text)), [
    ["View booking details", "Assign to me"],
    ["Mark as reviewed", "Open admin dashboard"],
  ]);
  assert.equal(telegramBody.reply_markup.inline_keyboard[1][1].url, "https://admin.example.test/admin.html");
  assert.equal(telegramBody.reply_markup.inline_keyboard[0][0].callback_data, "booking:view:21");

  const disabledDb = notificationDatabase([
    { state: "claimed", chat_id: 101, claim_token: "claim-disabled", attempts: 1 },
  ]);
  const disabledHandler = sender.createAdminNotificationHandler({
    db: disabledDb,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "",
    fetcher: async (_url, options) => {
      telegramBody = JSON.parse(options.body);
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const disabledResponse = await disabledHandler(request(
    { record: { id: 21 } },
    { "x-webhook-secret": "secret" },
  ));
  assert.equal(disabledResponse.status, 200);
  assert.equal(Object.hasOwn(telegramBody, "reply_markup"), false);

  const paymentDb = notificationDatabase([
    { state: "claimed", chat_id: 101, claim_token: "claim-payment", attempts: 1 },
  ], [], "payment_issue");
  const paymentHandler = sender.createAdminNotificationHandler({
    db: paymentDb,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "",
    fetcher: async (_url, options) => {
      telegramBody = JSON.parse(options.body);
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const paymentResponse = await paymentHandler(request(
    { record: { id: 21 } },
    { "x-webhook-secret": "secret" },
  ));
  assert.equal(paymentResponse.status, 200);
  assert.equal(Object.hasOwn(telegramBody, "reply_markup"), false);
});

test("daily digest renders actual metrics in the established Telegram format", async () => {
  const { sender } = await loadHandlers();
  const message = sender.formatMessage("daily_digest", {
    day: "2026-12-10",
    new_students: 24,
    new_providers: 8,
    services_published: 12,
    bookings_received: 18,
    completed_bookings: 11,
    successful_payments: 9,
    failed_payments: 2,
    pending_payments: 3,
    verification_requests: 5,
    pending_bookings: 4,
  }, "2026-12-11T00:05:00.000Z");
  assert.match(message, /SKILLFLEX DAILY REPORT/);
  assert.match(message, /10 December 2026 · Accra/);
  assert.match(message, /New students: 24/);
  assert.match(message, /Successful payments: 9/);
  assert.match(message, /Verification requests: 5/);
  assert.match(message, /Open admin panel/);
  assert.throws(() => sender.formatMessage("daily_digest", { day: "2026-12-10" }, "2026-12-11"), /non-negative integers/);
});

test("Telegram webhook rejects missing and invalid credentials before reading notification data", async () => {
  const { sender } = await loadHandlers();
  const db = notificationDatabase([]);
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: () => "bot-token",
    fetcher: async () => assert.fail("Telegram must not be called."),
    logger: { error() {} },
  });
  const missing = await handler(request({ record: { id: 21 } }));
  assert.equal(missing.status, 401);
  const invalid = await handler(request(
    { record: { id: 21 } },
    { "x-webhook-secret": "wrong" },
  ));
  assert.equal(invalid.status, 401);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].args.p_candidate, "wrong");
  assert.equal(db.calls.every((call) => call.name === "validate_admin_notification_secret"), true);
});

test("Telegram deliveries are tracked per recipient so retries skip already-delivered chats", async () => {
  const { sender } = await loadHandlers();
  const firstDb = notificationDatabase([
    { state: "claimed", chat_id: 101, claim_token: "claim-a", attempts: 1 },
    { state: "claimed", chat_id: 202, claim_token: "claim-b", attempts: 1 },
  ]);
  const firstCalls = [];
  const firstHandler = sender.createAdminNotificationHandler({
    db: firstDb,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "",
    fetcher: async (url, options) => {
      firstCalls.push({ url, options });
      if (firstCalls.length === 1) return Response.json({ ok: true });
      return Response.json({ ok: false, error_code: 500, description: "Temporary Telegram error" }, { status: 500 });
    },
    logger: { error() {} },
  });
  const failed = await firstHandler(request(
    { record: { id: 21 } },
    { "x-webhook-secret": "secret" },
  ));
  assert.equal(failed.status, 502);
  assert.equal(firstCalls.length, 2);
  assert.deepEqual(firstDb.calls.filter((call) => call.name === "finish_admin_notification_delivery")
    .map((call) => call.args.p_outcome), ["sent", "retry"]);

  const retryDb = notificationDatabase([
    { state: "claimed", chat_id: 202, claim_token: "claim-b2", attempts: 2 },
  ]);
  const retriedChats = [];
  const retryHandler = sender.createAdminNotificationHandler({
    db: retryDb,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "",
    fetcher: async (_url, options) => {
      retriedChats.push(JSON.parse(options.body).chat_id);
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const retried = await retryHandler(request(
    { record: { id: 21 } },
    { "x-webhook-secret": "secret" },
  ));
  assert.equal(retried.status, 200);
  assert.deepEqual(retriedChats, ["202"]);
});

test("Telegram chat discovery rejects ordinary users before contacting Telegram", async () => {
  const { setup } = await loadHandlers();
  let telegramCalls = 0;
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async () => false,
    getEnv: () => "bot-token",
    fetcher: async () => { telegramCalls++; return Response.json({ ok: true }); },
    logger: { error() {} },
  });
  const response = await handler(request(
    {},
    { authorization: "Bearer user-token" },
  ));
  assert.equal(response.status, 403);
  assert.equal(telegramCalls, 0);
});

test("Telegram setup handles browser preflight and restricts CORS to known app origins", async () => {
  const { setup } = await loadHandlers();
  let authorizationCalls = 0;
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async () => { authorizationCalls += 1; return false; },
    getEnv: () => "",
    fetcher: async () => assert.fail("Telegram must not be called."),
    logger: { error() {} },
  });
  const preflight = await handler(request({}, {
    origin: "http://localhost:3000",
    "access-control-request-method": "POST",
    "access-control-request-headers": "authorization, apikey, content-type, x-client-info",
  }, "OPTIONS"));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:3000");
  assert.equal(preflight.headers.get("access-control-allow-methods"), "POST, OPTIONS");
  assert.equal(authorizationCalls, 0);

  const disallowed = await handler(request({}, { origin: "https://untrusted.example" }));
  assert.equal(disallowed.status, 403);
  assert.equal(disallowed.headers.get("access-control-allow-origin"), null);
});

test("Telegram chat discovery requires a POST and an authenticated admin", async () => {
  const { setup } = await loadHandlers();
  let authorized = false;
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async (token) => {
      assert.equal(token, "admin-token");
      return authorized;
    },
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "",
    fetcher: async (url) => {
      if (url.endsWith("/getMe")) return Response.json({ ok: true, result: { username: "skillflex_bot" } });
      if (url.endsWith("/getWebhookInfo")) return Response.json({ ok: true, result: { url: "" } });
      return Response.json({ ok: true, result: [{ message: { chat: { id: 123, type: "private", first_name: "Admin" } } }] });
    },
    logger: { error() {} },
  });
  assert.equal((await handler(request({}, {}, "GET"))).status, 405);
  assert.equal((await handler(request({}, {}))).status, 401);
  authorized = true;
  const response = await handler(request({}, { authorization: "Bearer admin-token" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    bot_username: "skillflex_bot",
    chats: [{ chat_id: "123", type: "private", name: "Admin" }],
  });
});

test("Telegram webhook configuration is restricted to verified admins and registers messages and callbacks", async () => {
  const { setup } = await loadHandlers();
  const requests = [];
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async (token) => token === "admin-token",
    getEnv: (name) => ({
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_WEBHOOK_SECRET: "callback-secret",
      SUPABASE_URL: "https://project.supabase.co",
    })[name] || "",
    fetcher: async (url, options) => {
      requests.push({ url, options });
      return Response.json({ ok: true, result: true });
    },
    logger: { error() {} },
  });
  const unauthorized = await handler(request(
    { action: "configure_webhook" },
    { authorization: "Bearer user-token" },
  ));
  assert.equal(unauthorized.status, 403);
  assert.equal(requests.length, 0);

  const configured = await handler(request(
    { action: "configure_webhook" },
    { authorization: "Bearer admin-token" },
  ));
  assert.equal(configured.status, 200);
  assert.ok(requests[0].url.endsWith("/setWebhook"));
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    url: "https://project.supabase.co/functions/v1/smooth-processor",
    secret_token: "callback-secret",
    allowed_updates: ["callback_query", "message"],
    drop_pending_updates: false,
  });
});

test("Owner pairing is available only to a verified Skillflex admin and returns a short-lived Telegram start link", async () => {
  const { setup } = await loadHandlers();
  const pairings = [];
  const identity = { userId: "admin-profile", sessionId: "admin-session" };
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async (token) => token === "admin-token" ? identity : null,
    createOwnerPairing: async (pairing) => pairings.push(pairing),
    getEnv: () => "",
    logger: { error() {} },
  });
  const unauthorized = await handler(request(
    { action: "create_owner_pairing", telegram_user_id: "12345" },
    { authorization: "Bearer user-token" },
  ));
  assert.equal(unauthorized.status, 403);
  assert.equal(pairings.length, 0);

  const response = await handler(request(
    { action: "create_owner_pairing", telegram_user_id: "12345" },
    { authorization: "Bearer admin-token" },
  ));
  assert.equal(response.status, 200);
  const body = await response.json();
  const rawToken = new URL(body.start_link).searchParams.get("start");
  assert.equal(body.owner_pairing_created, true);
  assert.equal(body.expires_in_seconds, 900);
  assert.match(body.start_link, /^https:\/\/t\.me\/SkillflexAdminBot\?start=/);
  assert.match(rawToken, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(pairings[0], {
    telegramUserId: 12345,
    profileId: "admin-profile",
    sessionId: "admin-session",
    tokenHash: pairings[0].tokenHash,
  });
  assert.match(pairings[0].tokenHash, /^[0-9a-f]{64}$/);
  assert.notEqual(pairings[0].tokenHash, rawToken);
});

test("Authenticated admin linking accepts only well-formed tokens and reports the bound Telegram ID", async () => {
  const { setup } = await loadHandlers();
  const links = [];
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async () => ({ userId: "admin-profile", sessionId: "admin-session" }),
    completeAdminLink: async (link) => {
      links.push(link);
      return 12345;
    },
    getEnv: () => "",
    logger: { error() {} },
  });
  const invalid = await handler(request(
    { action: "complete_admin_link", token: "bad" },
    { authorization: "Bearer admin-token" },
  ));
  assert.equal(invalid.status, 400);
  const response = await handler(request(
    { action: "complete_admin_link", token: "A".repeat(43) },
    { authorization: "Bearer admin-token" },
  ));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { profile_linked: true, telegram_user_id: "12345" });
  assert.equal(links[0].profileId, "admin-profile");
  assert.equal(links[0].sessionId, "admin-session");
  assert.match(links[0].tokenHash, /^[0-9a-f]{64}$/);
});

test("Telegram chat discovery stops polling when webhook delivery is active", async () => {
  const { setup } = await loadHandlers();
  const urls = [];
  const handler = setup.createAdminChatDiscoveryHandler({
    authorizeAdmin: async () => true,
    getEnv: () => "bot-token",
    fetcher: async (url) => {
      urls.push(url);
      if (url.endsWith("/getMe")) return Response.json({ ok: true, result: { username: "skillflex_bot" } });
      return Response.json({ ok: true, result: { url: "https://project.supabase.co/functions/v1/smooth-processor" } });
    },
    logger: { error() {} },
  });
  const response = await handler(request({}, { authorization: "Bearer admin-token" }));
  assert.equal(response.status, 409);
  assert.equal(urls.some((url) => url.endsWith("/getUpdates")), false);
});

test("Telegram callback rejects non-private or unregistered actors and acknowledges the query", async () => {
  const { sender } = await loadHandlers();
  const db = callbackDatabase({ recipient: null });
  const calls = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => ({
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_WEBHOOK_SECRET: "callback-secret",
    })[name] || "",
    fetcher: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const response = await handler(telegramCallbackRequest("review"));
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map((call) => call.url.split("/").pop()), ["answerCallbackQuery"]);
  assert.equal(calls[0].body.text, "You are not authorized.");
  assert.equal(db.calls.some((call) => call.name === "record_admin_booking_alert_action"), false);

  const groupDb = callbackDatabase();
  const groupHandler = sender.createAdminNotificationHandler({
    db: groupDb,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "callback-secret",
    fetcher: async (_url, options) => {
      calls.push({ url: "group", body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const groupResponse = await groupHandler(telegramCallbackRequest("review", { chatId: -123, chatType: "group" }));
  assert.equal(groupResponse.status, 200);
  assert.equal(groupDb.calls.length, 0);
});

test("Telegram callback rejects an invalid webhook secret before reading callback data", async () => {
  const { sender } = await loadHandlers();
  const db = callbackDatabase();
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => name === "TELEGRAM_WEBHOOK_SECRET" ? "callback-secret" : "bot-token",
    fetcher: async () => assert.fail("Telegram must not be called for an invalid webhook secret."),
    logger: { error() {} },
  });
  const response = await handler(request(
    { callback_query: { id: "forged", data: "booking:review:21" } },
    { "x-telegram-bot-api-secret-token": "wrong-secret" },
  ));
  assert.equal(response.status, 401);
  assert.equal(db.calls.length, 0);
});

test("Telegram commands require the webhook secret and private numeric sender identity", async () => {
  const { sender } = await loadHandlers();
  const db = commandDatabase({
    results: {
      accept_telegram_admin_invitation: [{ outcome: "accepted", role: "super_admin" }],
    },
  });
  const messages = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => ({
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_WEBHOOK_SECRET: "callback-secret",
    })[name] || "",
    fetcher: async (url, options) => {
      messages.push({ method: url.split("/").pop(), body: JSON.parse(options.body) });
      return Response.json({ ok: true, result: true });
    },
    logger: { error() {} },
  });
  const invalidSecret = await handler(request(
    { update_id: 1, message: { text: "/start", from: { id: 123 }, chat: { id: 123, type: "private" } } },
    { "x-telegram-bot-api-secret-token": "wrong-secret" },
  ));
  assert.equal(invalidSecret.status, 401);
  assert.equal(db.calls.length, 0);

  const group = await handler(telegramMessageRequest("/start", { chatId: -100123, chatType: "group" }));
  assert.equal(group.status, 200);
  assert.equal(db.calls.length, 0);

  const response = await handler(telegramMessageRequest(`/start ${"A".repeat(43)}`, { username: "not-an-auth-factor" }));
  assert.equal(response.status, 200);
  const acceptance = db.calls.find((call) => call.name === "accept_telegram_admin_invitation");
  assert.equal(acceptance.args.p_telegram_user_id, 123);
  assert.equal(acceptance.args.p_telegram_update_id, 9001);
  assert.match(acceptance.args.p_token_hash, /^[0-9a-f]{64}$/);
  assert.notEqual(acceptance.args.p_token_hash, "A".repeat(43));
  assert.match(messages.at(-1).body.text, /role is <b>super_admin<\/b>/);
});

test("Only an Owner can issue invitations, and the invite stores only a token hash", async () => {
  const { sender } = await loadHandlers();
  const db = commandDatabase({
    permissions: { manage_admins: true },
    results: {
      create_telegram_admin_invitation: [{ outcome: "created", invitation_id: "invite-id" }],
    },
  });
  let message;
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "callback-secret",
    fetcher: async (url, options) => {
      message = { method: url.split("/").pop(), body: JSON.parse(options.body) };
      return Response.json({ ok: true, result: true });
    },
    logger: { error() {} },
  });
  const response = await handler(telegramMessageRequest("/inviteadmin 456 super_admin"));
  assert.equal(response.status, 200);
  const create = db.calls.find((call) => call.name === "create_telegram_admin_invitation");
  assert.equal(create.args.p_actor_telegram_user_id, 123);
  assert.equal(create.args.p_intended_telegram_user_id, 456);
  assert.equal(create.args.p_role, "super_admin");
  assert.equal(create.args.p_telegram_update_id, 9001);
  assert.match(create.args.p_token_hash, /^[0-9a-f]{64}$/);
  const inviteLink = message.body.text.match(/https:\/\/t\.me\/SkillflexAdminBot\?start=([A-Za-z0-9_-]{43})/);
  assert.ok(inviteLink);
  assert.notEqual(create.args.p_token_hash, inviteLink[1]);
});

test("Super Admin cannot run Owner-only invite commands and can request a profile-link challenge", async () => {
  const { sender } = await loadHandlers();
  const db = commandDatabase({
    admin: { telegram_user_id: 123, role: "super_admin", status: "active", profile_id: null },
    permissions: { manage_admins: false },
    results: {
      create_telegram_admin_invitation: { __error: { code: "42501" } },
      create_telegram_admin_link_challenge: "created",
    },
  });
  const messages = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "callback-secret",
    fetcher: async (url, options) => {
      messages.push({ method: url.split("/").pop(), body: JSON.parse(options.body) });
      return Response.json({ ok: true, result: true });
    },
    logger: { error() {} },
  });
  const denied = await handler(telegramMessageRequest("/inviteadmin 456 super_admin"));
  assert.equal(denied.status, 200);
  assert.equal(db.calls.some((call) => call.name === "create_telegram_admin_invitation"), true);
  assert.match(messages.at(-1).body.text, /does not allow this command/);

  const linked = await handler(telegramMessageRequest("/link", { updateId: 9002 }));
  assert.equal(linked.status, 200);
  const challenge = db.calls.find((call) => call.name === "create_telegram_admin_link_challenge");
  assert.equal(challenge.args.p_telegram_user_id, 123);
  assert.equal(challenge.args.p_telegram_update_id, 9002);
  assert.match(challenge.args.p_token_hash, /^[0-9a-f]{64}$/);
  assert.match(messages.at(-1).body.text, /expires in 15 minutes/);
});

test("Only a linked Owner can transfer ownership with an explicit confirmation", async () => {
  const { sender } = await loadHandlers();
  const db = commandDatabase({
    permissions: { transfer_ownership: true },
    results: { transfer_telegram_ownership: "transferred" },
  });
  const messages = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => name === "TELEGRAM_BOT_TOKEN" ? "bot-token" : "callback-secret",
    fetcher: async (url, options) => {
      messages.push({ method: url.split("/").pop(), body: JSON.parse(options.body) });
      return Response.json({ ok: true, result: true });
    },
    logger: { error() {} },
  });
  const confirmationRequired = await handler(telegramMessageRequest("/transferowner 456", { updateId: 9003 }));
  assert.equal(confirmationRequired.status, 200);
  assert.equal(db.calls.some((call) => call.name === "transfer_telegram_ownership"), false);
  assert.match(messages.at(-1).body.text, /explicit confirmation/);

  const transferred = await handler(telegramMessageRequest("/transferowner 456 CONFIRM", { updateId: 9004 }));
  assert.equal(transferred.status, 200);
  const transfer = db.calls.find((call) => call.name === "transfer_telegram_ownership");
  assert.equal(transfer.args.p_actor_telegram_user_id, 123);
  assert.equal(transfer.args.p_target_telegram_user_id, 456);
  assert.equal(transfer.args.p_telegram_update_id, 9004);
  assert.match(messages.at(-1).body.text, /Your role is now Super Admin/);
});

test("View booking details fetches the latest record and sends its details to the authorized private chat", async () => {
  const { sender } = await loadHandlers();
  const db = callbackDatabase({ outcome: "viewed" });
  const telegramCalls = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => ({
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_WEBHOOK_SECRET: "callback-secret",
    })[name] || "",
    fetcher: async (url, options) => {
      telegramCalls.push({ method: url.split("/").pop(), body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const response = await handler(telegramCallbackRequest("view"));
  assert.equal(response.status, 200);
  const details = telegramCalls.find((call) => call.method === "sendMessage");
  assert.match(details.body.text, /Status: confirmed/);
  assert.match(details.body.text, /Service: Laptop care/);
  assert.match(details.body.text, /Student: Student A/);
  assert.equal(db.calls.find((call) => call.table === "bookings").filters.id, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(db.calls.find((call) => call.name === "record_admin_booking_alert_action").args.p_action, "viewed");
  assert.equal(telegramCalls.find((call) => call.method === "answerCallbackQuery").body.text, "Booking details sent to this chat.");
});

test("Assign to me records the authorized actor and provides assignment feedback", async () => {
  const { sender } = await loadHandlers();
  const db = callbackDatabase({ outcome: "assigned" });
  const telegramCalls = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => ({
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_WEBHOOK_SECRET: "callback-secret",
    })[name] || "",
    fetcher: async (url, options) => {
      telegramCalls.push({ method: url.split("/").pop(), body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const response = await handler(telegramCallbackRequest("assign"));
  assert.equal(response.status, 200);
  const action = db.calls.find((call) => call.name === "record_admin_booking_alert_action");
  assert.equal(action.args.p_action, "assigned");
  assert.equal(action.args.p_actor_chat_id, 123);
  assert.equal(action.args.p_callback_query_id, "callback-assign");
  assert.equal(telegramCalls.find((call) => call.method === "answerCallbackQuery").body.text, "Booking assigned to you.");
});

test("Mark reviewed records the action without changing booking status", async () => {
  const { sender } = await loadHandlers();
  const db = callbackDatabase({ outcome: "reviewed" });
  const telegramCalls = [];
  const handler = sender.createAdminNotificationHandler({
    db,
    getEnv: (name) => ({
      TELEGRAM_BOT_TOKEN: "bot-token",
      TELEGRAM_WEBHOOK_SECRET: "callback-secret",
    })[name] || "",
    fetcher: async (url, options) => {
      telegramCalls.push({ method: url.split("/").pop(), body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    },
    logger: { error() {} },
  });
  const response = await handler(telegramCallbackRequest("review"));
  assert.equal(response.status, 200);
  assert.equal(db.calls.find((call) => call.name === "record_admin_booking_alert_action").args.p_action, "reviewed");
  assert.equal(db.calls.some((call) => call.type === "update"), false);
  assert.equal(telegramCalls.find((call) => call.method === "answerCallbackQuery").body.text,
    "Alert marked reviewed. Booking status is unchanged.");
});
