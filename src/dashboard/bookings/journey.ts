// Per-account, per-tab booking drafts and request ids, plus the fixed-name
// journey events. Ported from journey-state.js. Never stores payment or auth
// data, and never sends search text, scope or messages anywhere.

const MAX_AGE = 24 * 60 * 60 * 1000;
const memory = new Map<string, { savedAt: number; value: unknown }>();

export type BookingDraft = { date: string; time: string; note: string; location: string; locationType: string; slot: string };

function keys(userId: string, suffix: string) {
  return { current: `skillflex-journey-v1:${userId}:${suffix}`, legacy: `skillmate-journey-v1:${userId}:${suffix}` };
}

function read(userId: string, suffix: string): unknown {
  const { current, legacy } = keys(userId, suffix);
  try {
    let item = memory.get(current);
    if (!memory.has(current)) {
      const stored = sessionStorage.getItem(current);
      item = JSON.parse((stored === null ? sessionStorage.getItem(legacy) : stored) || "null");
      if (item && stored === null) persist(userId, suffix, item);
    }
    return item && Date.now() - item.savedAt < MAX_AGE ? item.value : null;
  } catch { return null; }
}

// Resolves false when browser storage refused the value; it stays in memory.
function persist(userId: string, suffix: string, item: { savedAt: number; value: unknown }): boolean {
  const { current, legacy } = keys(userId, suffix);
  memory.set(current, item);
  const serialized = JSON.stringify(item);
  try { sessionStorage.setItem(current, serialized); } catch {
    // Reuse a legacy slot when quota prevents temporarily storing two copies.
    try {
      if (sessionStorage.getItem(current) === null && sessionStorage.getItem(legacy) !== null) {
        sessionStorage.setItem(legacy, serialized);
        return true;
      }
    } catch { /* The in-page value remains available when storage is blocked. */ }
    return false;
  }
  try { sessionStorage.removeItem(legacy); } catch { /* Current data wins. */ }
  return true;
}

// A value kept only for the next page load, so it always comes from storage.
export function readAtLoad(userId: string, suffix: string): unknown {
  memory.delete(keys(userId, suffix).current);
  return read(userId, suffix);
}

export const store = (userId: string, suffix: string, value: unknown) => persist(userId, suffix, { savedAt: Date.now(), value });
const draftKey = (providerId: string, serviceId: string, agreementId = "") => `booking:${providerId}:${serviceId}:${agreementId}`;

export function readDraft(userId: string, providerId: string, serviceId: string, agreementId = ""): BookingDraft | null {
  const draft = read(userId, draftKey(providerId, serviceId, agreementId));
  return draft && typeof draft === "object" ? draft as BookingDraft : null;
}

export function saveDraft(userId: string, providerId: string, serviceId: string, agreementId: string, draft: BookingDraft): boolean {
  return store(userId, draftKey(providerId, serviceId, agreementId), draft);
}

// Clears the saved draft only if it is still the one that was sent, so a
// draft for a newer request survives a slow write. A null tombstone keeps a
// cleared draft from falling back to legacy data.
export function clearSentDraft(userId: string, providerId: string, serviceId: string, agreementId: string, sent: BookingDraft | null) {
  const suffix = draftKey(providerId, serviceId, agreementId);
  if (!sent || JSON.stringify(read(userId, suffix)) === JSON.stringify(sent)) store(userId, suffix, null);
}

// The same request signature gets the same id, so a retry after a lost
// response cannot create a second booking.
const attempts = new Map<string, string>();
export function requestId(userId: string, signature: string): string {
  const saved = read(userId, "booking-attempts");
  for (const attempt of Array.isArray(saved) ? saved : []) {
    if (Array.isArray(attempt) && typeof attempt[0] === "string" && /^[0-9a-f-]{36}$/i.test(attempt[1])) attempts.set(attempt[0], attempt[1]);
  }
  const known = attempts.get(signature);
  if (known) return known;
  const id = crypto.randomUUID();
  attempts.set(signature, id);
  if (attempts.size > 20) attempts.delete(attempts.keys().next().value as string);
  store(userId, "booking-attempts", [...attempts]);
  return id;
}

export function forgetRequest(userId: string, id: string) {
  for (const [signature, value] of attempts) if (value === id) attempts.delete(signature);
  store(userId, "booking-attempts", [...attempts]);
}

const recorded = new Set<string>();
// Only fixed event names are sent, once per page, and never with Do Not Track.
export function record(client: { rpc(name: string, args: Record<string, unknown>): PromiseLike<unknown> } | null, event: string) {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (!client || recorded.has(event) || nav.doNotTrack === "1" || nav.globalPrivacyControl) return;
  recorded.add(event);
  try { Promise.resolve(client.rpc("record_marketplace_journey", { p_event: event })).catch(() => {}); } catch { /* Optional reporting never interrupts the journey. */ }
}
