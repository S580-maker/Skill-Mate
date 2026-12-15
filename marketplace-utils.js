/* Generated from src/lib/marketplace-utils.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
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
  
    // src/lib/marketplace-utils.ts
    var marketplace_utils_exports = {};
    __export(marketplace_utils_exports, {
      campusRank: () => campusRank,
      categoryFamilies: () => categoryFamilies,
      expandListings: () => expandListings,
      filterBookings: () => filterBookings,
      matchesCategory: () => matchesCategory,
      popularCategories: () => popularCategories,
      safeImageUrl: () => safeImageUrl,
      sortByCampus: () => sortByCampus
    });
    var categoryFamilies = {
      Writing: ["Writing", "Writing & editing"],
      "Tech Support": ["Tech Support", "Tech help"],
      "Media & Editing": ["Media & Editing", "Photography"],
      Events: ["Events", "Events & entertainment"],
      Lifestyle: ["Lifestyle", "Hair & beauty", "Food", "Cleaning", "Laundry", "Fashion & tailoring", "Clothing alterations", "Fitness & wellness", "Errands & delivery", "Moving help"],
      Repairs: ["Repairs", "Appliance repair", "Bike repair", "Home maintenance"],
      "Fashion & tailoring": ["Fashion & tailoring", "Clothing alterations"],
      Cleaning: ["Cleaning", "Laundry"],
      "Errands & delivery": ["Errands & delivery", "Moving help"]
    };
    var popularCategories = ["All", "Tutoring", "Design", "Writing", "Tech Support", "Media & Editing", "Events", "Lifestyle"];
    function matchesCategory(category, selected) {
      return selected === "All" || (categoryFamilies[selected] || [selected]).includes(category);
    }
    function campusRank(provider, campus) {
      const normalizeCampus = (value) => String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
      const studentCampus = normalizeCampus(campus);
      if (!studentCampus) return 0;
      if (normalizeCampus(provider.campus) === studentCampus) return 0;
      return ["online", "both"].includes(String(provider.deliveryMethod || "").toLowerCase()) ? 1 : null;
    }
    function sortByCampus(providers, campus, compare = () => 0) {
      return [...providers].sort((left, right) => Number(campusRank(left, campus)) - Number(campusRank(right, campus)) || compare(left, right));
    }
    function expandListings(providers, services) {
      return providers.flatMap((provider) => {
        const active = services.filter((service) => service.providerId === provider.id && service.active !== false);
        return active.length ? active.map((service) => ({
          ...provider,
          serviceId: service.id,
          service: service.title,
          category: service.category,
          description: service.description,
          price: service.price,
          currency: service.currency,
          groups: service.groups,
          deliveryMethod: service.deliveryMethod || "",
          estimatedDelivery: service.estimatedDelivery || "",
          priceType: service.priceType || "fixed",
          minimumPrice: service.minimumPrice ?? null,
          coverImagePath: service.coverImagePath || "",
          coverImage: service.coverImage || "",
          createdAt: service.createdAt || ""
        })) : [provider];
      });
    }
    function bookingTimestamp(booking) {
      if (booking.scheduledAt) return new Date(booking.scheduledAt).getTime();
      const match = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(booking.time || "");
      let hours = match ? Number(match[1]) : 12;
      if (match?.[3]) hours = hours % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0);
      const date = /* @__PURE__ */ new Date(`${booking.date}T${String(hours).padStart(2, "0")}:${match?.[2] || "00"}:00`);
      return Number.isFinite(date.getTime()) ? date.getTime() : 0;
    }
    function filterBookings(bookings, { direction = "made", filter = "all", ownId, now = Date.now() }) {
      const acceptedPending = (booking) => booking.status === "Pending" && Boolean(booking.providerAcceptedAt);
      const filtered = bookings.filter((booking) => {
        if (booking.providerId === ownId !== (direction === "received")) return false;
        if (filter === "upcoming") return booking.status === "Awaiting verification" || ["Confirmed", "In progress", "Pending"].includes(booking.status) && bookingTimestamp(booking) >= now;
        if (filter === "requests") return booking.status === "Pending" && !acceptedPending(booking) || ["Cancelled", "Declined"].includes(booking.status);
        if (filter === "completed") return booking.status === "Completed";
        return true;
      });
      const rank = (booking) => booking.status === "Awaiting verification" ? 0 : direction === "received" && booking.status === "Pending" && !acceptedPending(booking) ? 0 : ["Confirmed", "In progress", "Pending"].includes(booking.status) && bookingTimestamp(booking) >= now ? 1 : ["Confirmed", "In progress", "Pending"].includes(booking.status) ? 2 : booking.status === "Completed" ? 3 : 4;
      return filtered.sort((a, b) => rank(a) - rank(b) || (rank(a) <= 1 ? bookingTimestamp(a) - bookingTimestamp(b) : bookingTimestamp(b) - bookingTimestamp(a)));
    }
    function safeImageUrl(value) {
      if (typeof value !== "string") return "";
      if (/^data:image\/(png|webp|jpeg);base64,[a-z\d+/=]+$/i.test(value)) return value;
      try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname) ? url.href : "";
      } catch {
        return "";
      }
    }
    return __toCommonJS(marketplace_utils_exports);
  })();
  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.skillflexMarketplace = api;
})(typeof window === "undefined" ? globalThis : window);
