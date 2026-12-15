/* Generated from src/lib/supabase-client.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
(function (__skillflexRoot) {
  "use strict";
  var __skillflexLib = (() => {
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __export = (target, all) => {
      for (var name in all)
        __defProp(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
  
    // src/lib/supabase-client.ts
    var supabase_client_exports = {};
    __export(supabase_client_exports, {
      installSupabaseClient: () => installSupabaseClient
    });
    function installSupabaseClient(window) {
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
        let projectUrl;
        try {
          projectUrl = new URL(config.url);
        } catch {
          window.skillflexSupabase = null;
          window.skillflexSupabaseError = "The Supabase URL is invalid. Use the Project URL from Project Settings → API, not the database connection string.";
          return;
        }
        const apiPath = projectUrl.pathname.replace(/\/+$/, "");
        if (!["https:", "http:"].includes(projectUrl.protocol) || projectUrl.hostname.includes("pooler") || apiPath !== "" && apiPath !== "/rest/v1" || projectUrl.search || projectUrl.hash) {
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
                const target = input;
                const url = new URL(typeof input === "string" ? input : target.url || target.href, projectUrl.origin);
                const method = (options.method || target.method || "GET").toUpperCase();
                const uploading = url.pathname.startsWith("/storage/v1/object/") && ["POST", "PUT"].includes(method);
                return window.skillflexApi.request(input, options, { timeout: uploading ? 6e4 : 15e3 });
              }
            },
            auth: {
              autoRefreshToken: true,
              persistSession: true,
              detectSessionInUrl: true
            }
          });
          window.skillflexSupabase = client;
          window.skillflexSupabaseError = "";
          window.skillflexSession = null;
          client.auth.onAuthStateChange((event, session) => {
            window.skillflexSession = session;
            window.dispatchEvent(new CustomEvent("skillflex:auth-state-change", {
              detail: { event, session }
            }));
          });
          window.skillflexRestoreSession = async function restoreSkillflexSession() {
            const { data, error } = await window.skillflexSupabase.auth.getSession();
            if (error) throw error;
            window.skillflexSession = data.session;
            window.dispatchEvent(new CustomEvent("skillflex:auth-state-change", {
              detail: { event: "SESSION_RESTORED", session: data.session }
            }));
            return data.session;
          };
          window.skillflexSignOut = async function signOutSkillflex() {
            const { error } = await window.skillflexSupabase.auth.signOut();
            if (error) throw error;
            await window.clearSkillflexServerSession();
            window.skillflexSession = null;
            window.dispatchEvent(new CustomEvent("skillflex:auth-state-change", {
              detail: { event: "SIGNED_OUT", session: null }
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
        const syncAccessToken = (accessToken) => window.skillflexApi ? window.skillflexApi.request("/api/session", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          credentials: "same-origin"
        }) : fetch("/api/session", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          credentials: "same-origin"
        });
        let response = await syncAccessToken(session.access_token);
        if (response.status === 401 && session.refresh_token && window.skillflexSupabase) {
          const { data, error } = await window.skillflexSupabase.auth.refreshSession({
            refresh_token: session.refresh_token
          });
          if (error) {
            const message = error.message?.toLowerCase() || "";
            const invalidRefreshToken = error.code === "refresh_token_not_found" || message.includes("invalid refresh token") || message.includes("refresh token not found");
            if (invalidRefreshToken) {
              await window.clearExpiredSkillflexSession();
              throw new Error("Your sign-in session expired. Please sign in again.");
            }
            throw error;
          }
          if (!data.session?.access_token) throw new Error("Your sign-in session has expired. Please sign in again.");
          response = await syncAccessToken(data.session.access_token);
        }
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          const error = new Error(result.error || "Could not establish a secure Skill Flex session.");
          error.code = result.code || "";
          error.status = response.status;
          throw error;
        }
      };
      window.syncSkillmateServerSession = window.syncSkillflexServerSession;
      let serverSessionClearPromise = null;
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
          await window.clearSkillflexServerSession();
        } catch (error) {
          console.error("Could not clear the expired Skill Flex server session.", error);
        }
      };
      window.clearExpiredSkillmateSession = window.clearExpiredSkillflexSession;
      window.clearSkillflexServerSession = function clearSkillflexServerSession() {
        if (!serverSessionClearPromise) {
          serverSessionClearPromise = window.skillflexApi.request("/api/session", { method: "DELETE", credentials: "same-origin" }).then((response) => {
            if (!response.ok) throw new Error("Could not clear the secure Skill Flex session.");
          }).finally(() => {
            serverSessionClearPromise = null;
          });
        }
        return serverSessionClearPromise;
      };
    }
    return __toCommonJS(supabase_client_exports);
  })();
  __skillflexLib.installSupabaseClient(__skillflexRoot);
})(typeof window === "undefined" ? globalThis : window);
