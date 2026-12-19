// Every feature's state, nested so later providers can read earlier ones,
// plus the dialogs any section can open (provider profile, booking request,
// price offer).
import type { ReactNode } from "react";
import { BookingRequestProvider } from "./bookings/BookingRequest";
import { BookingsProvider } from "./bookings/state";
import { ProviderProfile } from "./marketplace/ProviderProfile";
import { MarketplaceProvider } from "./marketplace/state";
import { MessagesProvider } from "./messages/state";
import { OfferDialog } from "./negotiation/ChatPrice";
import { NegotiationProvider } from "./negotiation/state";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MarketplaceProvider><MessagesProvider><BookingsProvider><NegotiationProvider><BookingRequestProvider>
      {children}
      <ProviderProfile />
      <OfferDialog />
    </BookingRequestProvider></NegotiationProvider></BookingsProvider></MessagesProvider></MarketplaceProvider>
  );
}
