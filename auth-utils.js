/* Generated from src/lib/auth-utils.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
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
  
    // src/lib/auth-utils.ts
    var auth_utils_exports = {};
    __export(auth_utils_exports, {
      getResendRetryDelay: () => getResendRetryDelay,
      maskEmail: () => maskEmail,
      requestAuth: () => requestAuth
    });
  
    // legacy-global:src/lib/api-client.ts
    var request = (...args) => __skillflexRoot.skillflexApi.request(...args);
  
    // src/lib/auth-utils.ts
    function maskEmail(email) {
      const [name, domain] = email.split("@");
      if (!name || !domain) return email;
      return `${name.slice(0, 1)}${"•".repeat(Math.min(Math.max(name.length - 1, 4), 7))}@${domain}`;
    }
    function getResendRetryDelay(response, error) {
      const retryAfter = response.headers?.get("retry-after");
      if (retryAfter) {
        const seconds = Number(retryAfter);
        if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
        const retryAt = Date.parse(retryAfter);
        if (Number.isFinite(retryAt)) return Math.max(1, Math.ceil((retryAt - Date.now()) / 1e3));
      }
      const reset = Number(response.headers?.get("ratelimit-reset"));
      if (Number.isFinite(reset) && reset > 0) return Math.ceil(reset);
      const match = String(error).match(/wait\s+(\d+)\s+seconds?/i);
      return match ? Math.max(1, Number(match[1])) : 30;
    }
    async function requestAuth(url, options, config) {
      try {
        return await request(url, options, config);
      } catch (error) {
        if (error?.name === "TimeoutError") {
          throw new Error("That request took too long. Check your connection, then try again.", { cause: error });
        }
        throw error;
      }
    }
    return __toCommonJS(auth_utils_exports);
  })();
  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.skillflexAuthUtils = api;
})(globalThis);
