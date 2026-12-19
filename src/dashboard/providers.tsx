// Every feature's state, nested so later providers can read earlier ones.
import type { ReactNode } from "react";
import { BookingsProvider } from "./bookings/state";
import { MarketplaceProvider } from "./marketplace/state";

export function Providers({ children }: { children: ReactNode }) {
  return <MarketplaceProvider><BookingsProvider>{children}</BookingsProvider></MarketplaceProvider>;
}
