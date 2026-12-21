// Saved providers. Markup from index.html (#view-saved).
import type { MouseEvent } from "react";
import { useDashboard } from "../Dashboard";
import { GridState, ProviderCard } from "./parts";
import { useDiscovery, useMarketplace } from "./state";

export function Saved() {
  const { navigate } = useDashboard();
  const { load } = useMarketplace();
  const { savedList } = useDiscovery();
  const explore = (event: MouseEvent) => { event.preventDefault(); navigate("home", { focusHeading: true }); };
  const providers = savedList();
  return (
    <>
      <div className="view-heading"><div><p className="eyebrow">Your shortlist</p><h1>Saved providers</h1><p>People and services you want to come back to.</p></div><button className="button button-outline" type="button" data-page-link="home" onClick={explore}>Explore services</button></div>
      <div className="marketplace-grid" id="saved-grid">
        {load.state !== "ready" ? <GridState /> : providers.length
          ? providers.map(provider => <ProviderCard key={`${provider.id}:${provider.serviceId}`} provider={provider} />)
          : <div className="empty-card"><span aria-hidden="true">⌕</span><strong>Your shortlist starts here</strong><small>Tap the heart on a service to save its provider for later.</small><button className="button button-outline" type="button" data-page-link="home" onClick={explore}>Explore services</button></div>}
      </div>
    </>
  );
}
