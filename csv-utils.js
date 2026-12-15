/* Generated from src/lib/csv-utils.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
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
  
    // src/lib/csv-utils.ts
    var csv_utils_exports = {};
    __export(csv_utils_exports, {
      cell: () => cell,
      encode: () => encode
    });
    function cell(value) {
      const text = String(value ?? "");
      const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
      return `"${safe.replaceAll('"', '""')}"`;
    }
    function encode(rows) {
      return rows.map((row) => row.map(cell).join(",")).join("\r\n");
    }
    return __toCommonJS(csv_utils_exports);
  })();
  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.skillflexCsv = api;
})(typeof window === "undefined" ? globalThis : window);
