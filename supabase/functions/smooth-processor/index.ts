import { createClient } from "npm:@supabase/supabase-js@2";
import { createAdminNotificationHandler } from "./handler.mjs";

const url = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const db = url && serviceRoleKey
  ? createClient(url, serviceRoleKey, { auth: { persistSession: false } })
  : null;

Deno.serve((request) => {
  if (!db) {
    return Response.json({ error: "Notification service is not configured." }, { status: 503 });
  }
  return createAdminNotificationHandler({
    db,
    getEnv: (name) => Deno.env.get(name) || "",
  })(request);
});
