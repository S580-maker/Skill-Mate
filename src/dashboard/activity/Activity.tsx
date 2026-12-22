// "My activity": counts and account links. Discover shows the same counts.
// Ported from renderMarketplaceActivity in user.js.
import type { MouseEvent } from "react";
import { filterBookings } from "../../lib/marketplace-utils";
import { useBookings } from "../bookings/state";
import { useDashboard } from "../Dashboard";
import { useMarketplace } from "../marketplace/state";
import { useMessages } from "../messages/state";
import type { Page } from "../pages";

function PageLinks({ links }: { links: [Page, string, number?][] }) {
  const { navigate } = useDashboard();
  const { showUpcoming } = useBookings();
  const go = (page: Page) => (event: MouseEvent) => { event.preventDefault(); if (page === "bookings") showUpcoming(); else navigate(page, { focusHeading: true }); };
  return (
    <div className="activity-links">{links.map(([page, label, count]) => (
      <a href={`#${page}`} data-page-link={page} key={page} onClick={go(page)}>{count === undefined ? label : <><span>{label}</span><strong data-activity-count={page}>{count}</strong></>}</a>))}</div>
  );
}

export function ActivityCounts() {
  const { profile } = useDashboard();
  const { bookings } = useBookings();
  const { chats, unread } = useMessages();
  const { savedCount } = useMarketplace();
  const upcoming = filterBookings(bookings, { direction: "made", filter: "upcoming", ownId: profile.id }).length;
  const messages = chats.reduce((total, chat) => total + unread(chat), 0);
  return <PageLinks links={[["bookings", "Upcoming bookings", upcoming], ["messages", "Unread messages", messages], ["saved", "Saved services", savedCount]]} />;
}

export function Activity() {
  const { profile } = useDashboard();
  return (
    <>
      <div className="view-heading"><div><h1>My activity</h1><p>Your bookings, conversations, and account at a glance.</p></div></div>
      <div className="activity-page-layout">
        <section className="activity-card"><h2>Your activity</h2><ActivityCounts /><p className="activity-explanation">Upcoming bookings include pending and confirmed appointments that have not passed.</p></section>
        <section className="activity-card"><h2>Your account</h2><p className="activity-account-name" data-student-full-name="">{profile.name || "Student account"}</p><p data-student-campus="">{profile.university || "Add your campus in Profile & Settings"}</p><p data-student-verification="">{profile.verified ? "Campus verified" : "Campus verification is available in your account menu."}</p>
          <PageLinks links={[["profile-settings", "Profile & settings"], ["provider", "My listings"], ["earnings", "Estimated earnings"], ["requests", "Campus requests"], ["help-support", "Help & support"]]} /></section>
      </div>
    </>
  );
}
