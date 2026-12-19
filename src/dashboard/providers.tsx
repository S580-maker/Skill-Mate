// Every feature's state, nested so later providers can read earlier ones,
// plus the dialogs any section can open (provider profile, booking request).
import type { ReactNode } from "react";
import { BookingRequestProvider } from "./bookings/BookingRequest";
import { BookingsProvider } from "./bookings/state";
import { ProviderProfile } from "./marketplace/ProviderProfile";
import { MarketplaceProvider } from "./marketplace/state";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MarketplaceProvider><BookingsProvider><BookingRequestProvider>
      {children}
      <ProviderProfile />
    </BookingRequestProvider></BookingsProvider></MarketplaceProvider>
  );
}
