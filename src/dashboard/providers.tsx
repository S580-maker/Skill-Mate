// Every feature's state, nested so later providers can read earlier ones,
// plus the dialogs any section can open (provider profile, booking request,
// price offer, profile editor, verification, report, safety and campus requests).
import type { ReactNode } from "react";
import { AccountProvider } from "./account/state";
import { BookingRequestProvider } from "./bookings/BookingRequest";
import { BookingsProvider } from "./bookings/state";
import { ProviderProfile } from "./marketplace/ProviderProfile";
import { MarketplaceProvider } from "./marketplace/state";
import { MessagesProvider } from "./messages/state";
import { OfferDialog } from "./negotiation/ChatPrice";
import { NegotiationProvider } from "./negotiation/state";
import { RequestsProvider } from "./requests/state";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MarketplaceProvider><MessagesProvider><BookingsProvider><NegotiationProvider><BookingRequestProvider><AccountProvider><RequestsProvider>
      {children}
      <ProviderProfile />
      <OfferDialog />
    </RequestsProvider></AccountProvider></BookingRequestProvider></NegotiationProvider></BookingsProvider></MessagesProvider></MarketplaceProvider>
  );
}
