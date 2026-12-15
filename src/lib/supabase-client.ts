// Creates the page's Supabase client from the runtime config served at
// /supabase-config.js and installs the session helpers legacy pages call.
// Every helper reads other globals (skillflexApi, clearSkillflexServerSession)
// at call time, so pages and tests can replace them.
import type { RequestConfig } from "./api-client";

type AuthError = { message?: string; code?: string };
type Session = { access_token?: string; refresh_token?: string } | null;
type AuthResult<T> = Promise<{ data: T; error: AuthError | null }>;

export interface SupabaseLike {
  auth: {
    onAuthStateChange(callback: (event: string, session: Session) => void): { data?: { subscription?: { unsubscribe(): void } } } | void;
    getSession(): AuthResult<{ session: Session }>;
    signOut(options?: { scope: "local" | "global" | "others" }): Promise<{ error: AuthError | null }>;
    refreshSession(current: { refresh_token: string }): AuthResult<{ session: Session }>;
    updateUser?(attributes: { password: string }): Promise<{ error: AuthError | null }>;
  };
  rpc?: unknown;
}

type SupabaseOptions = {
  global: { fetch(input: string | URL | Request, options?: RequestInit): Promise<Response> };
  auth: { autoRefreshToken: boolean; persistSession: boolean; detectSessionInUrl: boolean };
};

export interface SkillflexWindow {
  SKILLFLEX_SUPABASE_CONFIG?: { url?: string; anonKey?: string };
  supabase?: { createClient(url: string, key: string, options: SupabaseOptions): SupabaseLike };
  skillflexApi?: { request(url: string | URL | Request, options?: RequestInit, config?: RequestConfig): Promise<Response> };
  skillflexSupabase?: SupabaseLike | null;
  skillflexSupabaseError?: string;
  skillflexSession?: Session;
  skillflexRestoreSession?: () => Promise<Session>;
  skillflexSignOut?: () => Promise<void>;
  syncSkillflexServerSession?: (session: Session) => Promise<void>;
  syncSkillmateServerSession?: (session: Session) => Promise<void>;
  clearExpiredSkillflexSession?: () => Promise<void>;
  clearExpiredSkillmateSession?: () => Promise<void>;
  clearSkillflexServerSession?: () => Promise<void>;
  dispatchEvent(event: Event): boolean;
}

type SessionError = Error & { code?: string; status?: number };

export function installSupabaseClient(window: SkillflexWindow): void {
  (function initializeSkillflexSupabase() {
    const config = window.SKILLFLEX_SUPABASE_CONFIG;
    if (!config?.url && !config?.anonKey) {
      window.skillflexSupabase = null;
      window.skillflexSupabaseError = "";
      return;
    }

    if (!config.url || !config.anonKey) {
      window.skillflexSupabase = null;
      window.skillflexSupabaseError = "Set both SUPABASE_URL and SUPABASE_ANON_KEY in the server's .env file.";
      return;
    }

    let projectUrl: URL;
    try {
      projectUrl = new URL(config.url);
    } catch {
      window.skillflexSupabase = null;
      window.skillflexSupabaseError = "The Supabase URL is invalid. Use the Project URL from Project Settings → API, not the database connection string.";
      return;
    }
    const apiPath = projectUrl.pathname.replace(/\/+$/, "");
    if (!["https:", "http:"].includes(projectUrl.protocol)
      || projectUrl.hostname.includes("pooler")
      || (apiPath !== "" && apiPath !== "/rest/v1")
      || projectUrl.search
      || projectUrl.hash) {
      window.skillflexSupabase = null;
      window.skillflexSupabaseError = "The Supabase URL must be the HTTPS Project URL from Project Settings → API, not a database pooler URL.";
      return;
    }

    if (!window.supabase?.createClient) {
      console.error("Supabase JS did not load. Check the network connection and script source.");
      window.skillflexSupabase = null;
      window.skillflexSupabaseError = "Supabase’s browser library did not load. Check your internet connection, then reload.";
      return;
    }

    try {
      const client = window.supabase.createClient(projectUrl.origin, config.anonKey, {
        global: {
          fetch(input, options = {}) {
            const target = input as { url?: string; href?: string; method?: string };
            const url = new URL(typeof input === "string" ? input : (target.url || target.href) as string, projectUrl.origin);
            const method = (options.method || target.method || "GET").toUpperCase();
            const uploading = url.pathname.startsWith("/storage/v1/object/") && ["POST", "PUT"].includes(method);
            // Reads, RPCs and writes all settle. Uploads get more time for campus
            // connections; timed-out writes are never retried by this transport.
            return window.skillflexApi!.request(input, options, { timeout: uploading ? 60000 : 15000 });
          },
        },
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      });
      window.skillflexSupabase = client;
      window.skillflexSupabaseError = "";
      window.skillflexSession = null;
      client.auth.onAuthStateChange((event, session) => {
        window.skillflexSession = session;
        window.dispatchEvent(new CustomEvent("skillflex:auth-state-change", {
          detail: { event, session },
        }));
      });
      window.skillflexRestoreSession = async function restoreSkillflexSession() {
        const { data, error } = await window.skillflexSupabase!.auth.getSession();
        if (error) throw error;
        window.skillflexSession = data.session;
        window.dispatchEvent(new CustomEvent("skillflex:auth-state-change", {
          detail: { event: "SESSION_RESTORED", session: data.session },
        }));
        return data.session;
      };
      window.skillflexSignOut = async function signOutSkillflex() {
        const { error } = await window.skillflexSupabase!.auth.signOut();
        if (error) throw error;
        await window.clearSkillflexServerSession!();
        window.skillflexSession = null;
        window.dispatchEvent(new CustomEvent("skillflex:auth-state-change", {
          detail: { event: "SIGNED_OUT", session: null },
        }));
      };
    } catch (error) {
      console.error("Could not initialize the Skill Flex Supabase client.", error);
      window.skillflexSupabase = null;
      window.skillflexSupabaseError = "Could not initialize Supabase. Check that the Project URL and public key belong to the same project.";
    }
  })();

  window.syncSkillflexServerSession = async function syncSkillflexServerSession(session) {
    if (!session?.access_token) throw new Error("Sign in again to continue.");
    const syncAccessToken = (accessToken: string) => window.skillflexApi
      ? window.skillflexApi.request("/api/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: "same-origin",
      })
      : fetch("/api/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: "same-origin",
      });
    let response = await syncAccessToken(session.access_token);
    if (response.status === 401 && session.refresh_token && window.skillflexSupabase) {
      const { data, error } = await window.skillflexSupabase.auth.refreshSession({
        refresh_token: session.refresh_token,
      });
      if (error) {
        const message = error.message?.toLowerCase() || "";
        const invalidRefreshToken = error.code === "refresh_token_not_found"
          || message.includes("invalid refresh token")
          || message.includes("refresh token not found");
        if (invalidRefreshToken) {
          await window.clearExpiredSkillflexSession!();
          throw new Error("Your sign-in session expired. Please sign in again.");
        }
        throw error;
      }
      if (!data.session?.access_token) throw new Error("Your sign-in session has expired. Please sign in again.");
      response = await syncAccessToken(data.session.access_token);
    }
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      const error: SessionError = new Error(result.error || "Could not establish a secure Skill Flex session.");
      error.code = result.code || "";
      error.status = response.status;
      throw error;
    }
  };
  window.syncSkillmateServerSession = window.syncSkillflexServerSession;

  let serverSessionClearPromise: Promise<void> | null = null;

  window.clearExpiredSkillflexSession = async function clearExpiredSkillflexSession() {
    if (window.skillflexSupabase) {
      try {
        const { error } = await window.skillflexSupabase.auth.signOut({ scope: "local" });
        if (error) console.error("Could not clear the expired local Skill Flex session.", error);
      } catch (error) {
        console.error("Could not clear the expired local Skill Flex session.", error);
      }
    }
    try {
      await window.clearSkillflexServerSession!();
    } catch (error) {
      console.error("Could not clear the expired Skill Flex server session.", error);
    }
  };
  window.clearExpiredSkillmateSession = window.clearExpiredSkillflexSession;

  window.clearSkillflexServerSession = function clearSkillflexServerSession() {
    if (!serverSessionClearPromise) {
      serverSessionClearPromise = window.skillflexApi!.request("/api/session", { method: "DELETE", credentials: "same-origin" })
        .then((response) => {
          if (!response.ok) throw new Error("Could not clear the secure Skill Flex session.");
        })
        .finally(() => {
          serverSessionClearPromise = null;
        });
    }
    return serverSessionClearPromise;
  };
}
