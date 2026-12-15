/* Generated from src/lib/ghana-universities.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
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
  
    // src/lib/ghana-universities.ts
    var ghana_universities_exports = {};
    __export(ghana_universities_exports, {
      fallback: () => fallback
    });
    var fallback = [
      "Academic City University",
      "Accra Institute of Technology",
      "Akenten Appiah-Menka University of Skills Training and Entrepreneurial Development",
      "Ashesi University",
      "BlueCrest University",
      "Catholic University of Ghana",
      "Central University",
      "C. K. Tedam University of Technology and Applied Sciences",
      "Evangelical Presbyterian University",
      "Family Health University",
      "Ghana Christian University",
      "Ghana Communication Technology University",
      "Ghana Institute of Management and Public Administration",
      "Ghana Institute of Journalism",
      "Ghana Technology University College",
      "Garden City University College",
      "Ho Technical University",
      "Islamic University of Ghana",
      "Kessben University",
      "Koforidua Technical University",
      "Kumasi Technical University",
      "Kwame Nkrumah University of Science and Technology",
      "Lancaster University Ghana",
      "Methodist University Ghana",
      "Mount Mary University",
      "Pentecost University",
      "Presbyterian University",
      "Radford University College",
      "Regional Maritime University",
      "Takoradi Technical University",
      "Tamale Technical University",
      "University for Development Studies",
      "University of Cape Coast",
      "University of Education, Winneba",
      "University of Energy and Natural Resources",
      "University of Environment and Sustainable Development",
      "University of Ghana",
      "University of Health and Allied Sciences",
      "University of Mines and Technology",
      "University of Professional Studies, Accra",
      "University of Media, Arts and Communication",
      "Valley View University",
      "Wisconsin International University College"
    ];
    return __toCommonJS(ghana_universities_exports);
  })();
  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.SKILLFLEX_UNIVERSITY_DIRECTORY = api;
})(typeof window === "undefined" ? globalThis : window);
