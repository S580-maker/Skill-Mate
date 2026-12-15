// Two-letter initials for avatars without a photo.
export function initialsFor(name = "Student"): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
}
