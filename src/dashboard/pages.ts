// Dashboard sections, addressed by URL hash (#home, #bookings, ...).

export const PAGES = ["home", "activity", "requests", "bookings", "messages", "saved", "provider", "earnings", "profile-settings", "help-support"] as const;
export type Page = typeof PAGES[number];

export const pageTitles: Record<Page, string> = {
  home: "Discover", bookings: "My bookings", messages: "Messages", saved: "Saved providers",
  provider: "My listings", earnings: "Estimated earnings", "profile-settings": "Your profile",
  "help-support": "Help & support", requests: "Campus requests", activity: "My activity",
};

// "#profile" is an old alias for the profile page.
export function toPage(hash: string): Page | null {
  const name = hash.replace(/^#/, "") || "home";
  const page = name === "profile" ? "profile-settings" : name;
  return (PAGES as readonly string[]).includes(page) ? page as Page : null;
}

// The four-tab mobile bar marks the closest tab for every section.
export function mobileTab(page: Page): "home" | "bookings" | "messages" | "profile-settings" {
  if (page === "requests") return "home";
  return page === "home" || page === "bookings" || page === "messages" ? page : "profile-settings";
}
