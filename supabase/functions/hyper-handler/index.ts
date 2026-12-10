import { createClient } from "npm:@supabase/supabase-js@2";
import { createAdminChatDiscoveryHandler } from "./handler.mjs";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const db = supabaseUrl && serviceRoleKey
  ? createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  : null;

function decodeSessionId(token: string): string {
  try {
    const payload = token.split(".")[1];
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const claims = JSON.parse(atob(base64));
    return typeof claims.session_id === "string" ? claims.session_id : "";
  } catch {
    return "";
  }
}

async function authorizeAdmin(token: string): Promise<{ userId: string; sessionId: string } | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw Object.assign(new Error("Supabase auth is not configured."), { code: "CONFIG" });

  const headers = { apikey: key, authorization: `Bearer ${token}` };
  const userResponse = await fetch(`${url}/auth/v1/user`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!userResponse.ok) return null;
  const user = await userResponse.json();
  if (!user?.id) return null;

  const sessionId = decodeSessionId(token);
  if (!sessionId) return null;
  const sessionQuery = new URLSearchParams({
    select: "session_id",
    session_id: `eq.${sessionId}`,
    user_id: `eq.${user.id}`,
    expires_at: `gt.${new Date().toISOString()}`,
    limit: "1",
  });
  const sessionResponse = await fetch(`${url}/rest/v1/verified_auth_sessions?${sessionQuery}`, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!sessionResponse.ok) {
    throw Object.assign(new Error("Could not verify the administrator sign-in session."), {
      code: `SESSION_${sessionResponse.status}`,
    });
  }
  const sessions = await sessionResponse.json();
  if (!sessions.length) return null;

  const profileQuery = new URLSearchParams({
    select: "role",
    id: `eq.${user.id}`,
    limit: "1",
  });
  const profileResponse = await fetch(`${url}/rest/v1/profiles?${profileQuery}`, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!profileResponse.ok) {
    throw Object.assign(new Error("Could not verify the administrator role."), {
      code: `PROFILE_${profileResponse.status}`,
    });
  }
  const profiles = await profileResponse.json();
  return profiles[0]?.role === "admin"
    ? { userId: String(user.id), sessionId }
    : null;
}

Deno.serve(createAdminChatDiscoveryHandler({
  authorizeAdmin,
  createOwnerPairing: async ({ telegramUserId, profileId, sessionId, tokenHash }) => {
    if (!db) throw Object.assign(new Error("Admin setup is not configured."), { code: "CONFIG" });
    const { data, error } = await db.rpc("create_telegram_owner_invitation", {
      p_intended_telegram_user_id: telegramUserId,
      p_token_hash: tokenHash,
      p_inviter_profile_id: profileId,
      p_inviter_session_id: sessionId,
    });
    if (error) throw error;
    if (typeof data !== "string" || !data) {
      throw Object.assign(new Error("Owner pairing did not return an invitation."), { code: "EMPTY_RESULT" });
    }
  },
  completeAdminLink: async ({ profileId, sessionId, tokenHash }) => {
    if (!db) throw Object.assign(new Error("Admin setup is not configured."), { code: "CONFIG" });
    const { data, error } = await db.rpc("complete_telegram_admin_profile_link", {
      p_token_hash: tokenHash,
      p_profile_id: profileId,
      p_session_id: sessionId,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : null;
    if (result?.outcome !== "linked" || !result.telegram_user_id) {
      throw Object.assign(new Error("Telegram account link could not be completed."), {
        code: result?.outcome || "LINK_FAILED",
      });
    }
    return Number(result.telegram_user_id);
  },
  getEnv: (name) => Deno.env.get(name) || "",
}));
