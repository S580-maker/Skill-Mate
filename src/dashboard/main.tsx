import { mountPage } from "../pages/mount";
import { Dashboard } from "./Dashboard";
import { Discover } from "./marketplace/Discover";
import { Saved } from "./marketplace/Saved";
import { MarketplaceProvider } from "./marketplace/state";

// Sections that have moved to React; the rest show placeholders.
const sections = { home: <Discover />, saved: <Saved /> };

mountPage({ "dashboard-root": <Dashboard sections={sections} wrapper={MarketplaceProvider} /> });
