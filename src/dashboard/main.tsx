import { mountPage } from "../pages/mount";
import { Activity } from "./activity/Activity";
import { MyBookings } from "./bookings/MyBookings";
import { Dashboard } from "./Dashboard";
import { Earnings } from "./earnings/Earnings";
import { Discover } from "./marketplace/Discover";
import { Saved } from "./marketplace/Saved";
import { Messages } from "./messages/Messages";
import { MyListings } from "./provider/MyListings";
import { Providers } from "./providers";
import { Requests } from "./requests/Requests";
import { Settings } from "./settings/Settings";
import { Support } from "./support/Support";

// Sections that have moved to React; the rest show placeholders.
const sections = { home: <Discover />, saved: <Saved />, provider: <MyListings />, bookings: <MyBookings />, messages: <Messages />, earnings: <Earnings />, "profile-settings": <Settings />, requests: <Requests />, activity: <Activity />, "help-support": <Support /> };

mountPage({ "dashboard-root": <Dashboard sections={sections} wrapper={Providers} /> });
