import {
  createTelegramAdminToken,
  hashTelegramAdminToken,
  normalizeTelegramUserId,
} from "../_shared/telegram-admin-security.mjs";

const MAX_WEBHOOK_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 10000;
const TELEGRAM_BOT_LINK = "https://t.me/SkillflexAdminBot?start=";
const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://skillmate-six.vercel.app",
]);

function corsHeaders(request) {
  const origin = request.headers.get("origin");
  const headers = { vary: "Origin" };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-methods"] = "POST, OPTIONS";
    headers["access-control-allow-headers"] = "authorization, apikey, content-type, x-client-info";
    headers["access-control-max-age"] = "86400";
  }
  return headers;
}

function jsonResponse(body, status = 200, request) {
  return Response.json(body, { status, headers: corsHeaders(request) });
}

export function createAdminChatDiscoveryHandler({
  authorizeAdmin,
  createOwnerPairing,
  completeAdminLink,
  getEnv,
  fetcher = fetch,
  logger = console,
}) {
  return async (request) => {
    const origin = request.headers.get("origin");
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: "Origin is not allowed." }, 403, request);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405, request);
    }

    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_WEBHOOK_BYTES) {
      return jsonResponse({ error: "Request payload is too large." }, 413, request);
    }

    const authorization = request.headers.get("authorization") || "";
    const token = authorization.match(/^Bearer\s+([A-Za-z0-9._~-]+)$/i)?.[1];
    if (!token) return jsonResponse({ error: "Sign in as an administrator." }, 401, request);

    let adminIdentity;
    try {
      adminIdentity = await authorizeAdmin(token);
      if (!adminIdentity) {
        return jsonResponse({ error: "Administrator access is required." }, 403, request);
      }
    } catch (error) {
      logger.error("Could not verify Telegram setup access.", error?.code || "UNKNOWN");
      return jsonResponse({ error: "Administrator access could not be verified." }, 503, request);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON payload." }, 400, request);
    }
    const action = body?.action || "discover_chats";
    if (!["discover_chats", "configure_webhook", "create_owner_pairing", "complete_admin_link"].includes(action)) {
      return jsonResponse({ error: "Unsupported Telegram setup action." }, 400, request);
    }

    if (action === "create_owner_pairing") {
      const telegramUserId = normalizeTelegramUserId(body?.telegram_user_id);
      if (!telegramUserId) {
        return jsonResponse({ error: "Enter a valid Telegram numeric user ID." }, 400, request);
      }
      if (!adminIdentity || typeof adminIdentity !== "object"
        || typeof adminIdentity.userId !== "string"
        || typeof adminIdentity.sessionId !== "string"
        || typeof createOwnerPairing !== "function") {
        return jsonResponse({ error: "Owner pairing is not configured for this admin session." }, 503, request);
      }
      const rawToken = createTelegramAdminToken();
      try {
        await createOwnerPairing({
          telegramUserId,
          profileId: adminIdentity.userId,
          sessionId: adminIdentity.sessionId,
          tokenHash: await hashTelegramAdminToken(rawToken),
        });
      } catch (error) {
        logger.error("Could not create the one-time Owner pairing.", error?.code || "UNKNOWN");
        return jsonResponse({ error: "Owner pairing could not be created." }, 409, request);
      }
      return jsonResponse({
        owner_pairing_created: true,
        start_link: `${TELEGRAM_BOT_LINK}${rawToken}`,
        expires_in_seconds: 900,
      }, 200, request);
    }

    if (action === "complete_admin_link") {
      const rawToken = typeof body?.token === "string" ? body.token : "";
      if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
        return jsonResponse({ error: "Enter a valid Telegram account-link token." }, 400, request);
      }
      if (!adminIdentity || typeof adminIdentity !== "object"
        || typeof adminIdentity.userId !== "string"
        || typeof adminIdentity.sessionId !== "string"
        || typeof completeAdminLink !== "function") {
        return jsonResponse({ error: "Account linking is not configured for this admin session." }, 503, request);
      }
      try {
        const linkedTelegramUserId = await completeAdminLink({
          profileId: adminIdentity.userId,
          sessionId: adminIdentity.sessionId,
          tokenHash: await hashTelegramAdminToken(rawToken),
        });
        return jsonResponse({
          profile_linked: true,
          telegram_user_id: String(linkedTelegramUserId),
        }, 200, request);
      } catch (error) {
        logger.error("Could not link the Telegram administrator profile.", error?.code || "UNKNOWN");
        return jsonResponse({ error: "Telegram account linking failed or the token expired." }, 409, request);
      }
    }

    const botToken = getEnv("TELEGRAM_BOT_TOKEN")?.trim();
    if (!botToken) return jsonResponse({ error: "Telegram bot is not configured." }, 503, request);

    try {
      const base = `https://api.telegram.org/bot${botToken}`;
      if (action === "configure_webhook") {
        const webhookSecret = getEnv("TELEGRAM_WEBHOOK_SECRET")?.trim();
        const supabaseUrl = getEnv("SUPABASE_URL")?.trim();
        if (!/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret || "") || !supabaseUrl) {
          return jsonResponse({ error: "Telegram callback webhook is not configured." }, 503, request);
        }
        const projectUrl = new URL(supabaseUrl);
        if (projectUrl.protocol !== "https:") {
          return jsonResponse({ error: "Telegram callback webhook requires an HTTPS project URL." }, 503, request);
        }
        const webhookResponse = await fetcher(`${base}/setWebhook`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url: `${projectUrl.origin}/functions/v1/smooth-processor`,
            secret_token: webhookSecret,
            allowed_updates: ["callback_query", "message"],
            drop_pending_updates: false,
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const webhook = await webhookResponse.json();
        if (!webhookResponse.ok || webhook?.ok !== true) {
          return jsonResponse({ error: "Telegram callback webhook could not be configured." }, 502, request);
        }
        return jsonResponse({ webhook_configured: true }, 200, request);
      }

      const meResponse = await fetcher(`${base}/getMe`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const me = await meResponse.json();
      if (!meResponse.ok || me?.ok !== true) {
        return jsonResponse({ error: "Telegram bot identity could not be verified." }, 502, request);
      }

      const webhookInfoResponse = await fetcher(`${base}/getWebhookInfo`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const webhookInfo = await webhookInfoResponse.json();
      if (!webhookInfoResponse.ok || webhookInfo?.ok !== true) {
        return jsonResponse({ error: "Telegram webhook status could not be retrieved." }, 502, request);
      }
      if (webhookInfo.result?.url) {
        return jsonResponse({
          error: "Telegram webhook is active; Telegram getUpdates cannot be used while webhook delivery is enabled.",
        }, 409, request);
      }

      const updatesResponse = await fetcher(`${base}/getUpdates`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const updates = await updatesResponse.json();
      if (!updatesResponse.ok || updates?.ok !== true) {
        return jsonResponse({ error: "Telegram updates could not be retrieved." }, 502, request);
      }

      const chats = new Map();
      for (const update of updates.result || []) {
        const chat = update.message?.chat || update.my_chat_member?.chat;
        if (chat?.type === "private" && Number.isSafeInteger(Number(chat.id)) && Number(chat.id) > 0) {
          chats.set(String(chat.id), {
            chat_id: String(chat.id),
            type: "private",
            name: String(chat.first_name || chat.title || "Telegram administrator"),
          });
        }
      }

      return jsonResponse({
        bot_username: String(me.result?.username || ""),
        chats: [...chats.values()],
      }, 200, request);
    } catch (error) {
      logger.error("Could not retrieve Telegram setup updates.", error?.name || "UNKNOWN");
      return jsonResponse({ error: "Telegram setup is temporarily unavailable." }, 502, request);
    }
  };
}
