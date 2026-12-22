import {
  createTelegramAdminToken,
  hashTelegramAdminToken,
  normalizeTelegramUserId,
} from "../_shared/telegram-admin-security.mjs";

const MAX_ATTEMPTS = 5;
const TELEGRAM_TIMEOUT_MS = 10000;
const MAX_WEBHOOK_BYTES = 64 * 1024;
const DEFAULT_ADMIN_URL = "https://skillmate-six.vercel.app/admin.html";
const TELEGRAM_CALLBACK_HEADER = "x-telegram-bot-api-secret-token";

const META = {
  booking_created: { category: "Booking activity", severity: "Info", title: "NEW BOOKING RECEIVED" },
  user_registered: { category: "User activity", severity: "Info", title: "NEW STUDENT REGISTERED" },
  service_published: { category: "User activity", severity: "Info", title: "NEW SERVICE PUBLISHED" },
  verification_submitted: { category: "Student verification", severity: "Info", title: "NEW VERIFICATION REQUEST" },
  payment_issue: { category: "Payment activity", severity: "Warning", title: "PAYMENT ATTENTION NEEDED" },
  withdrawal_failed: { category: "Payment activity", severity: "Warning", title: "PROVIDER WITHDRAWAL FAILED" },
  daily_digest: { category: "Operations", severity: "Info", title: "SKILLFLEX DAILY REPORT" },
  delivery_test: { category: "System check", severity: "Info", title: "TELEGRAM DELIVERY TEST" },
};

const SEVERITY_ICON = { Info: "ℹ️", Warning: "⚠️", Critical: "🚨" };
const escapeHtml = (value) => String(value ?? "")
  .replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);

function details(type, data) {
  switch (type) {
    case "booking_created":
      return ["A student has requested a service.", "",
        `• Booking ID: ${escapeHtml(data.booking_id)}`,
        `• Service: ${escapeHtml(data.service)}`,
        `• Status: ${escapeHtml(data.status)}`];
    case "user_registered":
      return [`• User: ${escapeHtml(data.user_ref)}`,
        `• University: ${escapeHtml(data.university)}`,
        `• Role: ${escapeHtml(data.role)}`];
    case "verification_submitted":
      return ["A student submitted verification for review.", "",
        `• Request: ${escapeHtml(data.request_ref)}`,
        `• Email domain: ${escapeHtml(data.email_domain)}`,
        `• Status: ${escapeHtml(data.status)}`];
    case "service_published":
      return [`• Service: ${escapeHtml(data.service_ref)}`,
        `• Title: ${escapeHtml(data.title)}`,
        `• Category: ${escapeHtml(data.category)}`,
        `• Price: ${escapeHtml(data.price)}`];
    case "payment_issue":
      return [`• Booking: ${escapeHtml(data.booking_id)}`,
        `• Payment status: ${escapeHtml(data.status)}`,
        `• Amount: ${escapeHtml(data.amount)}`];
    case "withdrawal_failed":
      return [`• Withdrawal: ${escapeHtml(data.withdrawal_ref)}`,
        `• Amount: ${escapeHtml(data.amount)}`,
        `• Gateway: ${escapeHtml(data.detail)}`];
    case "delivery_test":
      return ["This is a test message. No booking or payment was changed."];
    default:
      return [];
  }
}

function validCount(value) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Daily digest counts must be non-negative integers.");
  }
  return count.toLocaleString("en-GB");
}

function formatDailyDigest(data, adminUrl) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.day || "")) {
    throw new Error("Daily digest is missing a valid Accra date.");
  }
  const date = new Date(`${data.day}T12:00:00Z`);
  const formattedDate = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Accra",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
  return [
    "<b>🛡 SKILLFLEX ADMIN</b>",
    "",
    "<b>SKILLFLEX DAILY REPORT</b>",
    "ℹ️ Info  ·  Operations",
    "",
    `Daily digest`,
    `${escapeHtml(formattedDate)} · Accra`,
    "",
    "<b>Marketplace activity</b>",
    `• New students: ${validCount(data.new_students)}`,
    `• New providers: ${validCount(data.new_providers)}`,
    `• Services published: ${validCount(data.services_published)}`,
    `• Bookings received: ${validCount(data.bookings_received)}`,
    `• Completed bookings: ${validCount(data.completed_bookings)}`,
    "",
    "<b>Financial activity</b>",
    `• Successful payments: ${validCount(data.successful_payments)}`,
    `• Failed payments: ${validCount(data.failed_payments)}`,
    `• Pending payments: ${validCount(data.pending_payments)}`,
    "",
    "<b>Outstanding tasks</b>",
    `• Verification requests: ${validCount(data.verification_requests)}`,
    `• Pending bookings: ${validCount(data.pending_bookings)}`,
    "",
    `🕒 ${escapeHtml(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Accra",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date()))} (Accra)`,
    `🔗 <a href="${escapeHtml(adminUrl)}">Open admin panel</a>`,
  ].join("\n");
}

function resolveAdminUrl(value) {
  try {
    const url = new URL(value || DEFAULT_ADMIN_URL);
    if (url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      return url.href;
    }
  } catch {
    return DEFAULT_ADMIN_URL;
  }
  return DEFAULT_ADMIN_URL;
}

function bookingInlineKeyboard(notificationId, adminUrl) {
  const callback = (action) => `booking:${action}:${notificationId}`;
  return {
    inline_keyboard: [
      [
        { text: "View booking details", callback_data: callback("view") },
        { text: "Assign to me", callback_data: callback("assign") },
      ],
      [
        { text: "Mark as reviewed", callback_data: callback("review") },
        { text: "Open admin dashboard", url: resolveAdminUrl(adminUrl) },
      ],
    ],
  };
}

function sameSecret(candidate, expected) {
  if (!candidate || !expected || candidate.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < candidate.length; index += 1) {
    difference |= candidate.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

async function telegramApi(token, method, payload, fetcher) {
  const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
  });
  const result = await response.json();
  if (!response.ok || result?.ok !== true) {
    throw Object.assign(new Error(`Telegram ${method} request failed.`), {
      code: `TELEGRAM_${Number(result?.error_code || response.status)}`,
    });
  }
  return result.result;
}

async function answerTelegramCallback(token, callbackId, text, fetcher, logger, showAlert = false) {
  try {
    await telegramApi(token, "answerCallbackQuery", {
      callback_query_id: callbackId,
      text,
      show_alert: showAlert,
    }, fetcher);
  } catch (error) {
    logger.error("Could not acknowledge the Telegram booking action.", errorCode(error));
  }
}

function formatBookingDetails(booking) {
  const id = `BK-${String(booking.id).slice(0, 8).toUpperCase()}`;
  const date = new Date(booking.scheduled_at);
  const scheduled = Number.isNaN(date.getTime())
    ? "Not scheduled"
    : new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Accra",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  const location = booking.location == null || booking.location === ""
    ? "Not provided"
    : String(booking.location);
  const amount = booking.agreed_price == null
    ? "Not set"
    : `${booking.agreed_price} ${booking.currency || ""}`.trim();
  return [
    "<b>Booking details</b>",
    `• Booking ID: ${escapeHtml(id)}`,
    `• Service: ${escapeHtml(booking.service?.title || "Service")}`,
    `• Status: ${escapeHtml(booking.status || "Unknown")}`,
    `• Scheduled: ${escapeHtml(scheduled)} (Accra)`,
    `• Location: ${escapeHtml(location)}`,
    `• Student: ${escapeHtml(booking.customer?.full_name || "Student account")}`,
    `• Provider: ${escapeHtml(booking.provider?.full_name || "Provider")}`,
    `• Agreed price: ${escapeHtml(amount)}`,
  ].join("\n");
}

export function formatMessage(type, data, createdAt, adminUrl = DEFAULT_ADMIN_URL) {
  const resolvedAdminUrl = resolveAdminUrl(adminUrl);
  if (type === "daily_digest") return formatDailyDigest(data, resolvedAdminUrl);
  const meta = META[type];
  if (!meta) return null;
  const when = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Accra",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(createdAt));

  return [
    "<b>🛡 SKILLFLEX ADMIN</b>",
    "",
    `<b>${meta.title}</b>`,
    `${SEVERITY_ICON[meta.severity]} ${meta.severity}  ·  ${escapeHtml(meta.category)}`,
    "",
    ...details(type, data),
    "",
    `🕒 ${escapeHtml(when)} (Accra)`,
    `🔗 <a href="${escapeHtml(resolvedAdminUrl)}">Open admin panel</a>`,
  ].join("\n");
}

function errorCode(error) {
  return typeof error?.code === "string" ? error.code.slice(0, 40) : "UNKNOWN";
}

function getTelegramUpdateId(update) {
  return Number.isSafeInteger(update?.update_id) && update.update_id >= 0
    ? update.update_id
    : null;
}

function commandFromMessage(message) {
  if (typeof message?.text !== "string" || message.text.length > 2000) return null;
  const match = /^\/([a-z0-9_]+)(?:@skillflexadminbot)?(?:\s+([\s\S]*))?$/i.exec(message.text.trim());
  return match ? { name: match[1].toLowerCase(), args: (match[2] || "").trim() } : null;
}

function startLink(token) {
  return `https://t.me/SkillflexAdminBot?start=${token}`;
}

function auditLabel(entry) {
  const date = new Date(entry.created_at);
  const timestamp = Number.isNaN(date.getTime())
    ? "Unknown time"
    : new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Accra",
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  const actor = entry.actor_telegram_user_id || entry.actor_profile_id || "system";
  const target = entry.target_telegram_user_id || entry.target_profile_id || "-";
  return `${escapeHtml(timestamp)} · ${escapeHtml(entry.action)} · ${escapeHtml(actor)} → ${escapeHtml(target)}`;
}

function jsonResponse(body, status = 200) {
  return Response.json(body, { status });
}

export function createAdminNotificationHandler({
  db,
  getEnv,
  fetcher = fetch,
  logger = console,
}) {
  async function sendPrivateMessage(token, chatId, text) {
    await telegramApi(token, "sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }, fetcher);
  }

  async function getAdminContext(telegramUserId, permission = null) {
    const { data, error } = await db.rpc("telegram_admin_context", {
      p_telegram_user_id: telegramUserId,
      p_permission: permission,
    });
    if (error) throw error;
    return Array.isArray(data) ? data[0] || null : null;
  }

  async function handleTelegramMessage(update) {
    const message = update?.message;
    const actorId = normalizeTelegramUserId(message?.from?.id);
    const chatId = normalizeTelegramUserId(message?.chat?.id);
    const token = getEnv("TELEGRAM_BOT_TOKEN")?.trim();
    if (!token) return jsonResponse({ error: "Telegram delivery is not configured." }, 503);
    if (!actorId || actorId !== chatId || message?.chat?.type !== "private") {
      return jsonResponse({ ignored: "non_private_or_invalid_sender" });
    }

    const command = commandFromMessage(message);
    if (!command) return jsonResponse({ ignored: "not_a_command" });

    const updateId = getTelegramUpdateId(update);
    if (updateId === null) return jsonResponse({ error: "Telegram update ID is invalid." }, 400);

    if (command.name === "start") {
      if (!command.args) {
        await sendPrivateMessage(token, actorId,
          "Skillflex Admin is for authorized administrators only. An invitation is required; sending /start does not grant access.");
        return jsonResponse({ handled: true, action: "start" });
      }
      if (!/^[A-Za-z0-9_-]{43}$/.test(command.args)) {
        await sendPrivateMessage(token, actorId, "This administrator invitation is invalid or expired.");
        return jsonResponse({ handled: true, action: "start", outcome: "invalid_invitation" });
      }
      try {
        const { data, error } = await db.rpc("accept_telegram_admin_invitation", {
          p_token_hash: await hashTelegramAdminToken(command.args),
          p_telegram_user_id: actorId,
          p_telegram_update_id: updateId,
        });
        if (error) throw error;
        const result = Array.isArray(data) ? data[0] : null;
        const outcome = result?.outcome || "invalid_invitation";
        const text = ["accepted", "already_accepted"].includes(outcome)
          ? `Administrator access is active. Your role is <b>${escapeHtml(result.role)}</b>.`
          : "This administrator invitation is invalid, expired, revoked, or bound to another Telegram account.";
        await sendPrivateMessage(token, actorId, text);
        return jsonResponse({ handled: true, action: "start", outcome });
      } catch (error) {
        logger.error("Could not accept the Telegram administrator invitation.", errorCode(error));
        await sendPrivateMessage(token, actorId, "The invitation could not be accepted. Please contact the Owner.");
        return jsonResponse({ error: "Invitation acceptance failed." }, 503);
      }
    }

    let admin;
    try {
      admin = await getAdminContext(actorId);
    } catch (error) {
      logger.error("Could not verify the Telegram administrator.", errorCode(error));
      await sendPrivateMessage(token, actorId, "Administrator access could not be verified. Please try again.");
      return jsonResponse({ error: "Administrator access could not be verified." }, 503);
    }
    if (!admin?.is_active_admin) {
      await sendPrivateMessage(token, actorId, "You are not registered as a Skillflex administrator.");
      return jsonResponse({ ignored: "unauthorized" });
    }

    if (command.name === "myrole") {
      await sendPrivateMessage(token, actorId, `Your active administrator role is <b>${escapeHtml(admin.role)}</b>.`);
      return jsonResponse({ handled: true, action: "myrole" });
    }

    if (command.name === "link") {
      const rawToken = createTelegramAdminToken();
      try {
        const { data, error } = await db.rpc("create_telegram_admin_link_challenge", {
          p_telegram_user_id: actorId,
          p_token_hash: await hashTelegramAdminToken(rawToken),
          p_telegram_update_id: updateId,
        });
        if (error) throw error;
        if (data !== "created") {
          await sendPrivateMessage(token, actorId, "This Telegram update was already processed. Request a new link code.");
          return jsonResponse({ handled: true, action: "link", outcome: data });
        }
        await sendPrivateMessage(token, actorId,
          `Skillflex account-link code (expires in 15 minutes):\n<code>${rawToken}</code>\n\nComplete linking from your verified Skillflex admin session.`);
        return jsonResponse({ handled: true, action: "link" });
      } catch (error) {
        logger.error("Could not create the Telegram profile-link challenge.", errorCode(error));
        await sendPrivateMessage(token, actorId, "A profile-link code could not be created. Please try again.");
        return jsonResponse({ error: "Profile-link challenge failed." }, 503);
      }
    }

    const adminCommands = new Set([
      "admins", "adminlogs", "inviteadmin", "revokeadmin", "setadminrole", "transferowner",
    ]);
    if (!adminCommands.has(command.name)) {
      await sendPrivateMessage(token, actorId,
        "Available commands: /admins, /inviteadmin, /myrole, /adminlogs, /revokeadmin, /setadminrole, /transferowner, /link.");
      return jsonResponse({ handled: true, action: "help" });
    }

    try {
      if (command.name === "admins") {
        const { data, error } = await db.rpc("list_telegram_admins", {
          p_actor_telegram_user_id: actorId,
        });
        if (error) throw error;
        const lines = (data || []).map((entry) =>
          `${entry.telegram_user_id} · ${entry.role} · ${entry.status}`);
        await sendPrivateMessage(token, actorId,
          lines.length ? `<b>Skillflex administrators</b>\n${lines.map(escapeHtml).join("\n")}` : "No administrators are registered.");
        return jsonResponse({ handled: true, action: "admins", count: lines.length });
      }

      if (command.name === "adminlogs") {
        const { data, error } = await db.rpc("list_telegram_admin_audit_logs", {
          p_actor_telegram_user_id: actorId,
        });
        if (error) throw error;
        const lines = (data || []).map(auditLabel);
        await sendPrivateMessage(token, actorId,
          lines.length ? `<b>Recent administrator audit log</b>\n${lines.join("\n")}` : "No administrator audit events are recorded yet.");
        return jsonResponse({ handled: true, action: "adminlogs", count: lines.length });
      }

      if (command.name === "inviteadmin") {
        const [targetValue, role] = command.args.split(/\s+/);
        const targetId = normalizeTelegramUserId(targetValue);
        if (!targetId || !role || role.toLowerCase() === "owner") {
          await sendPrivateMessage(token, actorId, "Usage: <code>/inviteadmin TELEGRAM_ID ROLE</code>");
          return jsonResponse({ handled: true, action: "inviteadmin", outcome: "invalid_arguments" });
        }
        const rawToken = createTelegramAdminToken();
        const { data, error } = await db.rpc("create_telegram_admin_invitation", {
          p_actor_telegram_user_id: actorId,
          p_intended_telegram_user_id: targetId,
          p_role: role.toLowerCase(),
          p_token_hash: await hashTelegramAdminToken(rawToken),
          p_telegram_update_id: updateId,
        });
        if (error) throw error;
        const result = Array.isArray(data) ? data[0] : null;
        if (result?.outcome !== "created") {
          await sendPrivateMessage(token, actorId,
            "This command was already processed. If the invitation link was not delivered, send a new /inviteadmin command.");
          return jsonResponse({ handled: true, action: "inviteadmin", outcome: result?.outcome || "failed" });
        }
        await sendPrivateMessage(token, actorId,
          `One-time administrator invitation for <code>${targetId}</code> (<b>${escapeHtml(role.toLowerCase())}</b>), expires in 15 minutes:\n${startLink(rawToken)}`);
        return jsonResponse({ handled: true, action: "inviteadmin", outcome: "created" });
      }

      if (command.name === "revokeadmin") {
        const targetId = normalizeTelegramUserId(command.args);
        if (!targetId) {
          await sendPrivateMessage(token, actorId, "Usage: <code>/revokeadmin TELEGRAM_ID</code>");
          return jsonResponse({ handled: true, action: "revokeadmin", outcome: "invalid_arguments" });
        }
        const { data, error } = await db.rpc("revoke_telegram_admin", {
          p_actor_telegram_user_id: actorId,
          p_target_telegram_user_id: targetId,
          p_telegram_update_id: updateId,
        });
        if (error) throw error;
        await sendPrivateMessage(token, actorId,
          data === "revoked"
            ? "Administrator access has been revoked immediately."
            : data === "invitation_revoked"
              ? "The pending administrator invitation has been revoked."
              : "This command was already processed.");
        return jsonResponse({ handled: true, action: "revokeadmin", outcome: data });
      }

      if (command.name === "setadminrole") {
        const [targetValue, role] = command.args.split(/\s+/);
        const targetId = normalizeTelegramUserId(targetValue);
        if (!targetId || !role || role.toLowerCase() === "owner") {
          await sendPrivateMessage(token, actorId, "Usage: <code>/setadminrole TELEGRAM_ID ROLE</code>");
          return jsonResponse({ handled: true, action: "setadminrole", outcome: "invalid_arguments" });
        }
        const { data, error } = await db.rpc("change_telegram_admin_role", {
          p_actor_telegram_user_id: actorId,
          p_target_telegram_user_id: targetId,
          p_role: role.toLowerCase(),
          p_telegram_update_id: updateId,
        });
        if (error) throw error;
        await sendPrivateMessage(token, actorId,
          data === "updated" ? "Administrator role updated." : "This command was already processed.");
        return jsonResponse({ handled: true, action: "setadminrole", outcome: data });
      }

      if (command.name === "transferowner") {
        const [targetValue, confirmation] = command.args.split(/\s+/);
        const targetId = normalizeTelegramUserId(targetValue);
        if (!targetId || confirmation !== "CONFIRM") {
          await sendPrivateMessage(token, actorId,
            "Ownership transfer requires explicit confirmation: <code>/transferowner TELEGRAM_ID CONFIRM</code>");
          return jsonResponse({ handled: true, action: "transferowner", outcome: "confirmation_required" });
        }
        const { data, error } = await db.rpc("transfer_telegram_ownership", {
          p_actor_telegram_user_id: actorId,
          p_target_telegram_user_id: targetId,
          p_telegram_update_id: updateId,
        });
        if (error) throw error;
        await sendPrivateMessage(token, actorId,
          data === "transferred" ? "Ownership transferred. Your role is now Super Admin." : "This command was already processed.");
        return jsonResponse({ handled: true, action: "transferowner", outcome: data });
      }
    } catch (error) {
      if (error?.code === "42501") {
        await sendPrivateMessage(token, actorId, "Your administrator role does not allow this command.");
        return jsonResponse({ ignored: "unauthorized_command" });
      }
      logger.error("Could not process the Telegram administrator command.", errorCode(error));
      await sendPrivateMessage(token, actorId, "The command could not be completed. Please check the arguments and try again.");
      return jsonResponse({ error: "Administrator command failed." }, 503);
    }

    return jsonResponse({ ignored: "unsupported_command" });
  }

  async function handleTelegramCallback(body) {
    const token = getEnv("TELEGRAM_BOT_TOKEN")?.trim();
    if (!token) return jsonResponse({ error: "Telegram delivery is not configured." }, 503);

    const query = body?.callback_query;
    const callbackId = typeof query?.id === "string" && query.id.length <= 256 ? query.id : "";
    if (!callbackId) return jsonResponse({ error: "Invalid Telegram callback query." }, 400);

    const callback = typeof query.data === "string"
      ? /^booking:(view|assign|review):([1-9]\d{0,18})$/.exec(query.data)
      : null;
    const actorId = normalizeTelegramUserId(query.from?.id);
    const chat = query.message?.chat;
    if (!actorId || chat?.type !== "private" || normalizeTelegramUserId(chat.id) !== actorId) {
      await answerTelegramCallback(token, callbackId, "You are not authorized.", fetcher, logger, true);
      return jsonResponse({ ignored: "unauthorized" });
    }

    let recipient;
    try {
      const context = await getAdminContext(actorId, "manage_bookings");
      if (context?.permitted) recipient = { chat_id: actorId, label: context.label };
    } catch (error) {
      logger.error("Could not verify the Telegram booking-action administrator.", errorCode(error));
      await answerTelegramCallback(token, callbackId, "Admin access could not be verified.", fetcher, logger, true);
      return jsonResponse({ error: "Administrator access could not be verified." }, 503);
    }
    if (!recipient) {
      await answerTelegramCallback(token, callbackId, "You are not authorized.", fetcher, logger, true);
      return jsonResponse({ ignored: "unauthorized" });
    }
    if (!callback) {
      await answerTelegramCallback(token, callbackId, "This booking action is invalid or expired.", fetcher, logger, true);
      return jsonResponse({ ignored: "invalid_callback" });
    }

    const notificationId = callback[2];
    let notification;
    try {
      const { data, error } = await db.from("admin_notifications")
        .select("id,event_type,dedupe_key")
        .eq("id", notificationId)
        .maybeSingle();
      if (error) throw error;
      notification = data;
    } catch (error) {
      logger.error("Could not load the Telegram booking alert.", errorCode(error));
      await answerTelegramCallback(token, callbackId, "Booking alert could not be loaded.", fetcher, logger, true);
      return jsonResponse({ error: "Booking alert could not be loaded." }, 503);
    }
    const bookingId = typeof notification?.dedupe_key === "string"
      ? /^booking_created:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(notification.dedupe_key)?.[1]
      : null;
    if (!notification || notification.event_type !== "booking_created" || !bookingId) {
      await answerTelegramCallback(token, callbackId, "This booking alert is invalid or expired.", fetcher, logger, true);
      return jsonResponse({ ignored: "invalid_booking_alert" });
    }

    try {
      const { data: booking, error: bookingError } = await db.from("bookings")
        .select("id,status,scheduled_at,location,agreed_price,currency,customer:profiles!bookings_customer_id_fkey(full_name),provider:profiles!bookings_provider_id_fkey(full_name),service:services(title)")
        .eq("id", bookingId)
        .maybeSingle();
      if (bookingError) throw bookingError;
      if (!booking) {
        await answerTelegramCallback(token, callbackId, "This booking no longer exists.", fetcher, logger, true);
        return jsonResponse({ ignored: "booking_not_found" });
      }

      const action = callback[1] === "view" ? "viewed" : callback[1] === "assign" ? "assigned" : "reviewed";
      const { data: actionRows, error: actionError } = await db.rpc("record_admin_booking_alert_action", {
        p_notification_id: notification.id,
        p_booking_id: booking.id,
        p_action: action,
        p_actor_chat_id: actorId,
        p_callback_query_id: callbackId,
      });
      if (actionError) throw actionError;
      const result = actionRows?.[0];
      if (!result) throw new Error("Booking action did not return an audit result.");

      if (action === "viewed") {
        await telegramApi(token, "sendMessage", {
          chat_id: actorId,
          text: formatBookingDetails(booking),
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }, fetcher);
        await answerTelegramCallback(token, callbackId, "Booking details sent to this chat.", fetcher, logger);
      } else if (action === "assigned") {
        const text = Number(result.assigned_to_chat_id) === actorId
          ? result.outcome === "already_assigned" ? "This booking is already assigned to you." : "Booking assigned to you."
          : `This booking is assigned to ${result.assigned_to_label || "another administrator"}.`;
        await answerTelegramCallback(token, callbackId, text, fetcher, logger);
      } else {
        const text = result.outcome === "reviewed"
          ? "Alert marked reviewed. Booking status is unchanged."
          : "This alert was already reviewed. Booking status is unchanged.";
        await answerTelegramCallback(token, callbackId, text, fetcher, logger);
      }
      return jsonResponse({ handled: true, action, outcome: result.outcome });
    } catch (error) {
      logger.error("Could not process the Telegram booking action.", errorCode(error));
      await answerTelegramCallback(token, callbackId, "The action could not be completed. Please try again.", fetcher, logger, true);
      return jsonResponse({ error: "Booking action processing failed." }, 503);
    }
  }

  return async (request) => {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_WEBHOOK_BYTES) {
      return jsonResponse({ error: "Webhook payload is too large." }, 413);
    }

    const telegramSecret = request.headers.get(TELEGRAM_CALLBACK_HEADER);
    if (telegramSecret !== null) {
      const expectedSecret = getEnv("TELEGRAM_WEBHOOK_SECRET")?.trim();
      if (!sameSecret(telegramSecret, expectedSecret)) {
        return jsonResponse({ error: "Unauthorized." }, 401);
      }
      let telegramUpdate;
      try {
        telegramUpdate = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON payload." }, 400);
      }
      if (telegramUpdate?.callback_query) return handleTelegramCallback(telegramUpdate);
      if (telegramUpdate?.message) return handleTelegramMessage(telegramUpdate);
      return jsonResponse({ ignored: "unsupported_update" });
    }

    const candidate = request.headers.get("x-webhook-secret") || "";
    if (!candidate) return jsonResponse({ error: "Unauthorized." }, 401);

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON payload." }, 400);
    }
    const notificationId = Number(body?.record?.id);
    if (!Number.isSafeInteger(notificationId) || notificationId < 1) {
      return jsonResponse({ error: "A valid notification id is required." }, 400);
    }

    let secretCheck;
    try {
      secretCheck = await db.rpc("validate_admin_notification_secret", {
        p_candidate: candidate,
      });
    } catch (error) {
      logger.error("Could not validate the admin notification webhook.", errorCode(error));
      return jsonResponse({ error: "Notification authentication is temporarily unavailable." }, 503);
    }
    if (secretCheck.error) {
      logger.error("Could not validate the admin notification webhook.", errorCode(secretCheck.error));
      return jsonResponse({ error: "Notification authentication is temporarily unavailable." }, 503);
    }
    if (secretCheck.data !== true) return jsonResponse({ error: "Unauthorized." }, 401);

    const token = getEnv("TELEGRAM_BOT_TOKEN")?.trim();
    if (!token) return jsonResponse({ error: "Telegram delivery is not configured." }, 503);

    try {
      const { data: row, error: readError } = await db.from("admin_notifications")
        .select("id,event_type,payload,created_at,status")
        .eq("id", notificationId)
        .single();
      if (readError) throw readError;
      if (!row) return jsonResponse({ error: "Notification was not found." }, 404);
      if (row.status !== "pending") return jsonResponse({ skipped: `already ${row.status}` });

      const { data: claims, error: claimError } = await db.rpc(
        "claim_admin_notification_deliveries",
        { p_notification_id: notificationId },
      );
      if (claimError) throw claimError;
      const claimRows = claims || [];
      const state = claimRows[0]?.state;
      const claimed = claimRows.filter((delivery) => delivery.state === "claimed");
      if (!claimed.length) {
        if (state === "no_recipients") {
          return jsonResponse({ error: "No active Telegram administrators are configured." }, 503);
        }
        return jsonResponse({ skipped: state });
      }

      const message = formatMessage(
        row.event_type,
        row.payload || {},
        row.created_at,
        getEnv("ADMIN_URL") || DEFAULT_ADMIN_URL,
      );
      if (!message) {
        throw Object.assign(new Error("Unsupported admin notification event type."), {
          code: "UNSUPPORTED_EVENT",
        });
      }

      let delivered = 0;
      let failures = 0;
      for (const delivery of claimed) {
        const chatId = String(delivery.chat_id);
        let outcome = "retry";
        let errorMessage = "Telegram network error.";
        let retryAfterSeconds = null;
        try {
          const response = await fetcher(
            `https://api.telegram.org/bot${token}/sendMessage`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                chat_id: chatId,
                text: message,
                parse_mode: "HTML",
                disable_web_page_preview: true,
                ...(row.event_type === "booking_created" && getEnv("TELEGRAM_WEBHOOK_SECRET")
                  ? { reply_markup: bookingInlineKeyboard(notificationId, getEnv("ADMIN_URL") || DEFAULT_ADMIN_URL) }
                  : {}),
              }),
              signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
            },
          );
          const result = await response.json();
          if (response.ok && result?.ok === true) {
            outcome = "sent";
            errorMessage = null;
            delivered += 1;
          } else {
            const telegramCode = Number(result?.error_code || response.status);
            outcome = [400, 403].includes(telegramCode) ? "permanent" : "retry";
            errorMessage = String(result?.description || `Telegram returned HTTP ${response.status}.`).slice(0, 500);
            retryAfterSeconds = Number(result?.parameters?.retry_after) || null;
            failures += 1;
          }
        } catch (error) {
          errorMessage = error?.name === "TimeoutError"
            ? "Telegram request timed out."
            : "Telegram network request failed.";
          failures += 1;
        }

        const { data: saved, error: saveError } = await db.rpc(
          "finish_admin_notification_delivery",
          {
            p_notification_id: notificationId,
            p_chat_id: chatId,
            p_claim_token: delivery.claim_token,
            p_outcome: outcome,
            p_error: errorMessage,
            p_retry_after_seconds: retryAfterSeconds,
          },
        );
        if (saveError) throw saveError;
        if (saved !== true) {
          throw Object.assign(new Error("Delivery claim expired before its result was saved."), {
            code: "DELIVERY_CLAIM_EXPIRED",
          });
        }
      }

      if (failures) {
        return jsonResponse({ sent: delivered > 0, delivered, failed: failures }, 502);
      }
      return jsonResponse({ sent: true, delivered, failed: 0 });
    } catch (error) {
      logger.error("Could not process the admin Telegram notification.", errorCode(error));
      return jsonResponse({ error: "Admin notification processing failed." }, 503);
    }
  };
}
