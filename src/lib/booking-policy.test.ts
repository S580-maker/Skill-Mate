import { expect, test } from "vitest";
import * as policy from "./booking-policy";
import type { BookingStatus } from "./booking-policy";

test("booking next steps identify the actor throughout both sides of the lifecycle", () => {
  for (const [status, providerOwner, customerOwner] of <[BookingStatus, string, string][]>[
    ["Pending", "You", "Provider"], ["Confirmed", "You", "Provider"],
    ["In progress", "You", "Provider"], ["Awaiting verification", "Customer", "You"],
    ["Completed", "Complete", "Complete"], ["Cancelled", "Closed", "Closed"], ["Declined", "Closed", "Closed"],
  ]) {
    expect(policy.nextStep({ status }, true).owner).toBe(providerOwner);
    expect(policy.nextStep({ status }, false).owner).toBe(customerOwner);
  }
  expect(policy.nextStep({ status: "Pending", pendingAppointmentProposalId: "proposal" }, false).owner).toBe("You");
  expect(policy.localStatus("Completed", true)).toBe("Awaiting verification");
  expect(policy.localStatus("Completed", false)).toBe("Completed");
});
