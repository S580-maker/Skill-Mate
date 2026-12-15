import { mountPage } from "../pages/mount";
import { Dashboard } from "./Dashboard";
import { Discover } from "./marketplace/Discover";
import { Saved } from "./marketplace/Saved";
import { MarketplaceProvider } from "./marketplace/state";
import { MyListings } from "./provider/MyListings";

// Sections that have moved to React; the rest show placeholders.
const sections = { home: <Discover />, saved: <Saved />, provider: <MyListings /> };

mountPage({ "dashboard-root": <Dashboard sections={sections} wrapper={MarketplaceProvider} /> });
