// Marketplace categories and icons, taken from user.js.

export const serviceCategories: string[] = [
  "Tech help",
  "Hair & beauty",
  "Tutoring",
  "Design",
  "Food",
  "Cleaning",
  "Photography",
  "Fashion & tailoring",
  "Fitness & wellness",
  "Writing & editing",
  "Events & entertainment",
  "Errands & delivery",
  "Repairs",
  "Appliance repair",
  "Bike repair",
  "Clothing alterations",
  "Home maintenance",
  "Laundry",
  "Moving help",
  "Other",
];

const categoryIcons: Record<string, string> = {
  "Tech help": "⌘",
  "Hair & beauty": "✂",
  Tutoring: "▤",
  Design: "✎",
  Food: "⌁",
  Cleaning: "✧",
  Photography: "▣",
  "Fashion & tailoring": "◇",
  "Fitness & wellness": "↗",
  "Writing & editing": "✐",
  "Events & entertainment": "♫",
  "Errands & delivery": "➜",
  Repairs: "⚒",
  "Appliance repair": "⚒",
  "Bike repair": "⚒",
  "Clothing alterations": "◇",
  "Home maintenance": "⚒",
  Laundry: "✧",
  "Moving help": "➜",
};

// The flyer colour of a category (redesign.css, [data-paper]).
const papers: [RegExp, string][] = [
  [/tutor|academ|language|study/i, "tutoring"], [/design|art|craft/i, "design"], [/writ|proof|transl|cv|resume/i, "writing"],
  [/tech|web|cod|program|repair|data/i, "tech"], [/media|photo|video|edit/i, "media"], [/event|music|dj|decor/i, "events"],
  [/life|beauty|hair|fashion|fitness|food|clean|laundry/i, "lifestyle"],
];
export function categoryPaper(category: string): string {
  return papers.find(([pattern]) => pattern.test(category))?.[1] ?? "other";
}

export function getCategoryIcon(category: string): string {
  return categoryIcons[category] || "✦";
}

// SVG body (paths) for the outline icon of a category.
const outlinePaths: Record<string, string> = {
  All: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  Tutoring: '<path d="M12 5c-3-2-7-2-10-1v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-3-1-7-1-10 1v16"/>',
  Design: '<path d="m4 16-1 5 5-1L21 7l-4-4L4 16Zm10-10 4 4M4 16l4 4"/>',
  Writing: '<path d="M4 4h16M12 4v16M8 20h8"/>',
  "Tech Support": '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4M7 8h10"/>',
  "Media & Editing": '<rect x="3" y="5" width="18" height="15" rx="2"/><circle cx="12" cy="12" r="4"/><path d="M8 5l1-2h6l1 2"/>',
  Events: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-14 4h3"/>',
  Lifestyle: '<path d="M12 21S3 15 3 8a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 7-9 13-9 13Z"/>',
};
const outlineAlias: Record<string, string> = { "Tech help": "Tech Support", "Writing & editing": "Writing", Photography: "Media & Editing", "Events & entertainment": "Events" };

export function categoryOutlinePaths(category: string): string {
  return outlinePaths[category] || outlinePaths[outlineAlias[category]] || outlinePaths.Lifestyle;
}
