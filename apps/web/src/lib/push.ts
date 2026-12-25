import { api } from "./api";

/** Web Push needs the service worker, which only production builds register. */
export const pushSupported =
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && import.meta.env.PROD;

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

/** Subscribe this browser. Throws when the browser or its push service refuses. */
export async function enablePush(matchId: string): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  const applicationServerKey = decodeKey((await api.pushKey()).publicKey);
  let subscription = await registration.pushManager.getSubscription();
  const current = subscription?.options.applicationServerKey;
  // The server's key changed (new database), so the old subscription is dead.
  if (subscription && current && String(new Uint8Array(current)) !== String(applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  await api.pushSubscribe(matchId, subscription.toJSON());
}

export async function disablePush(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await api.pushUnsubscribe(subscription.endpoint).catch(() => undefined);
  await subscription.unsubscribe();
}
