// Browser push notifications on this device. Ported from
// updatePushSettingsStatus and the #settings-push-toggle handler in user.js,
// and push-notification-platform.js.
import { studentError, type AccountClient } from "../account/data";

export type PushStatus = { label: string; enabled: boolean; needsInstall?: boolean };

// iPhone and iPad only allow web push from an installed Home Screen app.
export function requiresHomeScreenInstall({ platform, userAgent, maxTouchPoints, standalone }: { platform: string; userAgent: string; maxTouchPoints: number; standalone: boolean }): boolean {
  const isIos = /iPhone|iPad|iPod/i.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
  return isIos && !standalone;
}

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function readPushStatus(): Promise<PushStatus> {
  if (requiresHomeScreenInstall({
    platform: navigator.platform || "", userAgent: navigator.userAgent || "", maxTouchPoints: navigator.maxTouchPoints || 0,
    standalone: (navigator as { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches,
  })) return { label: "Add to Home Screen first", enabled: false, needsInstall: true };
  if (!supported()) return { label: "Browser notifications unavailable", enabled: false };
  if (!window.isSecureContext) return { label: "Use a secure connection", enabled: false };
  if (Notification.permission === "denied") return { label: "Notifications blocked in browser", enabled: false };
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const subscription = await registration?.pushManager.getSubscription();
    return { label: subscription ? "Disable on this device" : "Enable on this device", enabled: true };
  } catch (error) {
    console.error("Could not check the browser push-notification status.", error);
    return { label: "Could not check notification status", enabled: false };
  }
}

// Turns push on or off for this device and resolves the message to show.
export async function togglePush(client: AccountClient): Promise<string> {
  if (!supported()) throw studentError("This browser does not support push notifications.");
  if (!window.isSecureContext) throw studentError("Browser notifications require a secure HTTPS connection.");
  if (Notification.permission === "denied") throw studentError("Notifications are blocked in your browser settings. Allow them for Skill Flex, then try again.");
  if (Notification.permission !== "granted" && await Notification.requestPermission() !== "granted") {
    throw studentError("Allow notifications in your browser to enable alerts.");
  }
  const registration = await navigator.serviceWorker.register("/service-worker.js", { scope: "/" });
  const current = await registration.pushManager.getSubscription();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) throw studentError("Sign in again before changing browser notifications.");
  const send = (method: "POST" | "DELETE", subscription: PushSubscription) => fetch("/api/push-subscriptions", {
    method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(subscription.toJSON()),
  });
  const failure = async (response: Response, fallback: string) => studentError((await response.json().catch(() => ({}))).error || fallback);

  if (current) {
    const response = await send("DELETE", current);
    if (!response.ok) throw await failure(response, "Could not disable browser notifications.");
    if (!await current.unsubscribe()) throw studentError("Skill Flex removed this device, but the browser could not disable its push subscription.");
    return "Browser notifications are disabled on this device.";
  }
  const configResponse = await fetch("/api/push-config", { cache: "no-store" });
  if (!configResponse.ok) throw await failure(configResponse, "Browser notifications are not configured.");
  const { publicKey } = await configResponse.json() as { publicKey: string };
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), character => character.charCodeAt(0)),
  });
  const response = await send("POST", subscription);
  if (!response.ok) {
    await subscription.unsubscribe();
    throw await failure(response, "Could not enable browser notifications.");
  }
  return "Browser notifications are enabled on this device.";
}
