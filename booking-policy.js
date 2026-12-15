/* Generated from src/lib/booking-policy.ts by scripts/build-legacy-lib.cjs. Edit the TypeScript source, then run npm run build:legacy-lib. */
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
  
    // src/lib/booking-policy.ts
    var booking_policy_exports = {};
    __export(booking_policy_exports, {
      localStatus: () => localStatus,
      nextStep: () => nextStep
    });
    function localStatus(action, providerView) {
      return action === "Completed" && providerView ? "Awaiting verification" : action;
    }
    function nextStep(booking, providerView) {
      if (booking.pendingAppointmentProposalId && ["Pending", "Confirmed"].includes(booking.status)) return {
        owner: providerView ? "Customer" : "You",
        text: providerView ? "Waiting for the customer to review your suggested time." : "Review the suggested time before this booking can be confirmed."
      };
      switch (booking.status) {
        case "Pending":
          return { owner: providerView ? "You" : "Provider", text: providerView ? "Accept or decline this request." : "Your provider needs to confirm your request." };
        case "Confirmed":
          return { owner: providerView ? "You" : "Provider", text: providerView ? "Start work when the appointment begins." : "Your appointment is confirmed. Your provider will start the work." };
        case "In progress":
          return { owner: providerView ? "You" : "Provider", text: providerView ? "Mark complete when the agreed work is finished." : "Your provider is working on the agreed service." };
        case "Awaiting verification":
          return { owner: providerView ? "Customer" : "You", text: providerView ? "The customer needs to verify the finished work." : "Confirm completion when you are satisfied with the agreed work." };
        case "Completed":
          return { owner: "Complete", text: providerView ? "The customer verified completion." : booking.reviewed ? "Thank you for reviewing this service." : "Share a review of your completed booking." };
        default:
          return { owner: "Closed", text: booking.status === "Declined" ? "This request was declined. You can choose another provider." : "This booking was cancelled." };
      }
    }
    return __toCommonJS(booking_policy_exports);
  })();
  const api = { ...__skillflexLib };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else __skillflexRoot.skillflexBookingPolicy = api;
})(typeof window === "undefined" ? globalThis : window);
