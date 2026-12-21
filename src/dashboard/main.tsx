import { mountPage } from "../pages/mount";
import { MyBookings } from "./bookings/MyBookings";
import { Dashboard } from "./Dashboard";
import { Earnings } from "./earnings/Earnings";
import { Discover } from "./marketplace/Discover";
import { Saved } from "./marketplace/Saved";
import { Messages } from "./messages/Messages";
import { MyListings } from "./provider/MyListings";
import { Providers } from "./providers";
import { Settings } from "./settings/Settings";

// Sections that have moved to React; the rest show placeholders.
const sections = { home: <Discover />, saved: <Saved />, provider: <MyListings />, bookings: <MyBookings />, messages: <Messages />, earnings: <Earnings />, "profile-settings": <Settings /> };

mountPage({ "dashboard-root": <Dashboard sections={sections} wrapper={Providers} /> });
