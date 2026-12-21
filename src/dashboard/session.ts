// Starts the dashboard: checks the Supabase session, secures the server
// session, loads the profile and decides whether the student may enter.
// Ported from bootstrapStudentApp and loadAccountProfile in user.js.

export type AuthSession = { access_token?: string; refresh_token?: string; user: { id: string; email?: string; app_metadata?: { provider?: string } } };
type DbError = { code?: string; message?: string };
type QueryResult<T> = PromiseLike<{ data: T; error: DbError | null }>;
type ProfileQuery = {
  select(columns: string): ProfileQuery;
  update(values: Record<string, unknown>): ProfileQuery;
  eq(column: string, value: string): ProfileQuery & QueryResult<unknown>;
  single(): QueryResult<ProfileRow | null>;
};
export type DashboardClient = {
  auth: {
    getSession(): Promise<{ data: { session: AuthSession | null }; error: DbError | null }>;
    onAuthStateChange(callback: (event: string, session: AuthSession | null) => void): unknown;
  };
  from(table: "profiles"): ProfileQuery;
};
export type SessionError = Error & { code?: string };
export type DashboardEnvironment = {
  skillflexSupabase?: DashboardClient | null;
  skillflexSupabaseError?: string;
  syncSkillflexServerSession?: (session: AuthSession) => Promise<void>;
  clearSkillflexServerSession?: () => Promise<void>;
  skillflexSignOut?: () => Promise<void>;
  location: Pick<Location, "replace">;
  setTimeout: typeof window.setTimeout;
  clearTimeout: typeof window.clearTimeout;
};

export type ProfileRow = {
  id?: string; full_name?: string | null; university?: string | null; course?: string | null; bio?: string | null;
  campus_verified?: boolean | null; university_email?: string | null; role?: string | null; skills?: string[] | null;
  avatar_url?: string | null; onboarding_completed?: boolean | null;
  phone_number?: string | null; notify_booking_updates?: boolean | null; notify_messages?: boolean | null;
  cv_path?: string | null; cv_name?: string | null;
};

export type StudentProfile = {
  id: string; name: string; university: string; course: string; bio: string; email: string; verified: boolean;
  skills: string[]; avatarUrl: string; phoneNumber: string; cvPath: string; cvName: string;
  notifyBookingUpdates: boolean; notifyMessages: boolean; isAdmin: boolean;
  // False when the database lacks the phone and notification columns.
  settingsAvailable: boolean;
};

export type Phase = { progress: number; label: string };
export type BootResult = { kind: "ready"; user: AuthSession["user"]; profile: StudentProfile } | { kind: "redirect"; to: string };

const accountProfileColumns = "id, full_name, university, course, bio, campus_verified, university_email, role, skills, avatar_url, onboarding_completed";
const accountSettingsColumns = ["phone_number", "notify_booking_updates", "notify_messages"];
const accountShowcaseColumns = ["cv_path", "cv_name"];

// Reads the profile, dropping optional columns an older database lacks.
export async function loadAccountProfile(client: DashboardClient, userId: string, available = { settings: true, showcase: true }) {
  let result: { data: ProfileRow | null; error: DbError | null } = { data: null, error: null };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const optionalColumns = [
      ...(available.settings ? accountSettingsColumns : []),
      ...(available.showcase ? accountShowcaseColumns : []),
    ];
    const columns = optionalColumns.length ? `${accountProfileColumns}, ${optionalColumns.join(", ")}` : accountProfileColumns;
    result = await client.from("profiles").select(columns).eq("id", userId).single();
    if (!["42703", "PGRST204"].includes(result.error?.code || "")) break;
    const missing = [...accountSettingsColumns, ...accountShowcaseColumns]
      .find(column => optionalColumns.includes(column) && result.error?.message?.includes(column));
    if (!missing) break;
    if (accountSettingsColumns.includes(missing)) available.settings = false;
    else available.showcase = false;
  }
  if (result.error || !result.data) return result;
  return {
    ...result,
    data: { phone_number: "", notify_booking_updates: true, notify_messages: true, cv_path: null, cv_name: null, ...result.data },
  };
}

export function toStudentProfile(row: ProfileRow, email = "", settingsAvailable = true): StudentProfile {
  return {
    id: row.id || "", name: row.full_name || "", university: row.university || "", course: row.course || "", bio: row.bio || "", email,
    verified: Boolean(row.campus_verified), skills: row.skills || [], avatarUrl: row.avatar_url || "",
    phoneNumber: row.phone_number || "", cvPath: row.cv_path || "", cvName: row.cv_name || "",
    notifyBookingUpdates: row.notify_booking_updates !== false, notifyMessages: row.notify_messages !== false,
    isAdmin: row.role === "admin", settingsAvailable,
  };
}

// Keeps the secure server session in step with Supabase for the page's lifetime.
export function watchAuthState(env: DashboardEnvironment, client: DashboardClient) {
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      (env.clearSkillflexServerSession?.() ?? Promise.resolve())
        .catch(error => console.error("Could not clear the secure Skill Flex session.", error))
        .finally(() => env.location.replace("/"));
    }
    if (event === "TOKEN_REFRESHED" && session) {
      env.syncSkillflexServerSession?.(session).catch((error: SessionError) => {
        console.error("Could not refresh the secure Skill Flex session.", error);
        if (error.code === "OTP_VERIFICATION_REQUIRED") env.location.replace("login.html?verify=required");
      });
    }
  });
}

export async function bootDashboard(env: DashboardEnvironment, onPhase: (phase: Phase) => void): Promise<BootResult> {
  const client = env.skillflexSupabase;
  if (!client) {
    throw new Error(env.skillflexSupabaseError
      || "Skill Flex could not connect to Supabase. Start the Express server and check its .env configuration.");
  }
  watchAuthState(env, client);
  onPhase({ progress: 12, label: "Checking your session…" });
  let timeoutId: number | undefined;
  const { data, error } = await Promise.race([
    client.auth.getSession(),
    new Promise<never>((_, reject) => { timeoutId = env.setTimeout(() => reject(new Error("SESSION_CHECK_TIMEOUT")), 3000); }),
  ]).finally(() => env.clearTimeout(timeoutId));
  if (error) throw error;
  if (!data.session) return { kind: "redirect", to: "login.html" };

  onPhase({ progress: 28, label: "Securing your session…" });
  try {
    await env.syncSkillflexServerSession?.(data.session);
  } catch (sessionError) {
    if ((sessionError as SessionError).code === "OTP_VERIFICATION_REQUIRED") return { kind: "redirect", to: "login.html?verify=required" };
    throw sessionError;
  }

  onPhase({ progress: 42, label: "Loading your profile…" });
  const user = data.session.user;
  const available = { settings: true, showcase: true };
  const { data: profile, error: profileError } = await loadAccountProfile(client, user.id, available);
  if (profileError) throw profileError;
  if (!profile) throw new Error("Profile not found.");
  // Email sign-up already collected these details; do not ask for them again.
  if (!profile.onboarding_completed && user.app_metadata?.provider === "email"
    && (profile.full_name?.trim().length || 0) >= 2 && (profile.university?.trim().length || 0) >= 2) {
    const { error: completionError } = await client.from("profiles").update({ onboarding_completed: true }).eq("id", user.id);
    if (completionError) throw completionError;
    profile.onboarding_completed = true;
  }
  if (!profile.onboarding_completed) return { kind: "redirect", to: "onboarding.html" };
  onPhase({ progress: 58, label: "Preparing your workspace…" });
  return { kind: "ready", user, profile: toStudentProfile(profile, user.email, available.settings) };
}
