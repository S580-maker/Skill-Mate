/* Generated from src/lib/api-client.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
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
  
    // src/lib/api-client.ts
    var api_client_exports = {};
    __export(api_client_exports, {
      json: () => json,
      request: () => request
    });
    async function request(url, options = {}, { fetch: transport = globalThis.fetch, timeout = 15e3 } = {}) {
      const callerSignal = options.signal || (url instanceof Request ? url.signal : null);
      const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
      return transport(url, { ...options, signal });
    }
    async function json(url, options = {}, config) {
      const response = await request(url, options, config);
      if (response.status === 204) return null;
      const body = await response.json().catch(() => {
        if (response.ok) throw new Error("The server returned an unreadable response. Please try again.");
        return null;
      });
      if (!response.ok) {
        const details = body && typeof body === "object" ? body : {};
        const error = Object.assign(new Error(typeof details.error === "string" ? details.error : "Your request could not be completed. Please try again."), {
          code: typeof details.code === "string" ? details.code : "",
          status: response.status
        });
        throw error;
      }
      return body;
    }
    return __toCommonJS(api_client_exports);
  })();
  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.skillflexApi = api;
})(typeof window === "undefined" ? globalThis : window);
