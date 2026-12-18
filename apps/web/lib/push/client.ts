/**
 * Browser side of Web Push. Nothing here runs on import and nothing prompts on its own:
 *
 *  - `enablePush` asks for permission, so it must be called from a click/tap handler (browsers, and
 *    our own rule, forbid prompting on page load).
 *  - `syncPushSubscription` is the silent half: when a person already said yes, it makes sure the
 *    browser still has a subscription and the server knows it. Call it once after sign-in or on app
 *    start. It never prompts, and does nothing for someone who turned notifications off.
 *  - `disablePush` removes the subscription here and on the server (also call it on sign-out).
 *
 * All browser globals come through `PushEnv`, so the logic is unit tested without a browser.
 */
import { urlBase64ToUint8Array, vapidPublicKey } from "./vapid";

export const SUBSCRIPTION_API = "/api/push/subscription";
const OPT_IN_KEY = "mahol.push.enabled";
const SYNCED_KEY = "mahol.push.synced";
const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface PushSubscriptionLike {
  endpoint: string;
  options?: { applicationServerKey?: ArrayBuffer | null };
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
  unsubscribe(): Promise<boolean>;
}

export interface PushRegistrationLike {
  pushManager: {
    getSubscription(): Promise<PushSubscriptionLike | null>;
    subscribe(options: {
      userVisibleOnly: boolean;
      applicationServerKey: BufferSource;
    }): Promise<PushSubscriptionLike>;
  };
}

export interface PushEnv {
  isSecureContext: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission(): NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  /** The active service worker registration, or null when none is registered (dev mode, first visit). */
  registration(): Promise<PushRegistrationLike | null>;
  fetch: typeof fetch;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now(): number;
  /** NEXT_PUBLIC_VAPID_PUBLIC_KEY, inlined at build time. */
  vapidKey: string | undefined;
}

export function browserPushEnv(): PushEnv {
  const hasNotification = typeof Notification !== "undefined";
  const hasServiceWorker = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  let storage: PushEnv["storage"] = null;
  try {
    storage = typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage blocked (private mode on some browsers): the opt-in flag then lives only for this page.
  }
  return {
    isSecureContext: typeof window !== "undefined" && window.isSecureContext,
    hasServiceWorker,
    hasPushManager: typeof window !== "undefined" && "PushManager" in window,
    hasNotification,
    permission: () => (hasNotification ? Notification.permission : "denied"),
    requestPermission: () => Notification.requestPermission(),
    registration: async () =>
      hasServiceWorker
        ? (((await navigator.serviceWorker.getRegistration("/")) as
            PushRegistrationLike | undefined) ?? null)
        : null,
    fetch: (...args) => fetch(...args),
    storage,
    now: () => Date.now(),
    vapidKey: vapidPublicKey(),
  };
}

export type UnsupportedReason =
  | "insecure_context"
  | "no_service_worker"
  | "no_push_manager"
  | "no_notification_api"
  | "no_vapid_key";

export function pushSupport(
  env: PushEnv,
): { supported: true } | { supported: false; reason: UnsupportedReason } {
  if (!env.isSecureContext) return { supported: false, reason: "insecure_context" };
  if (!env.hasServiceWorker) return { supported: false, reason: "no_service_worker" };
  if (!env.hasPushManager) return { supported: false, reason: "no_push_manager" };
  if (!env.hasNotification) return { supported: false, reason: "no_notification_api" };
  if (!env.vapidKey) return { supported: false, reason: "no_vapid_key" };
  return { supported: true };
}

export type PushState =
  | { state: "unsupported"; reason: UnsupportedReason }
  | { state: "denied" } // blocked in browser settings; we cannot ask again
  | { state: "off" } // can be turned on (permission not asked, or granted but opted out)
  | { state: "on" };

/** What a settings toggle should show. Cheap: no network. */
export async function getPushState(env: PushEnv): Promise<PushState> {
  const support = pushSupport(env);
  if (!support.supported) return { state: "unsupported", reason: support.reason };
  if (env.permission() === "denied") return { state: "denied" };
  if (env.permission() !== "granted" || env.storage?.getItem(OPT_IN_KEY) !== "on") {
    return { state: "off" };
  }
  const registration = await env.registration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  return subscription ? { state: "on" } : { state: "off" };
}

type SaveOutcome = "saved" | "conflict" | "unauthenticated" | "error";

async function saveToServer(
  env: PushEnv,
  subscription: PushSubscriptionLike,
): Promise<SaveOutcome> {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return "error";
  try {
    const response = await env.fetch(SUBSCRIPTION_API, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
    if (response.ok) return "saved";
    if (response.status === 409) return "conflict";
    if (response.status === 401) return "unauthenticated";
    return "error";
  } catch {
    return "error";
  }
}

async function removeFromServer(env: PushEnv, endpoint: string): Promise<void> {
  try {
    await env.fetch(SUBSCRIPTION_API, {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
  } catch {
    // Offline: the server drops the row on the first 404/410 from the push service anyway.
  }
}

function sameKey(subscription: PushSubscriptionLike, key: string): boolean {
  const current = subscription.options?.applicationServerKey;
  if (!current) return true; // not exposed by this browser: assume it matches
  const expected = urlBase64ToUint8Array(key);
  const actual = new Uint8Array(current);
  return actual.length === expected.length && actual.every((byte, i) => byte === expected[i]);
}

/**
 * Subscribes this browser and saves it. When the server says the endpoint already belongs to
 * another account (a shared device), it throws that subscription away and subscribes once more:
 * a fresh subscription has a new endpoint.
 */
async function subscribeAndSave(
  env: PushEnv,
  registration: PushRegistrationLike,
  key: string,
): Promise<SaveOutcome> {
  let forceFresh = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    let subscription = forceFresh ? null : await registration.pushManager.getSubscription();
    if (subscription && !sameKey(subscription, key)) {
      // The VAPID key was rotated: the old subscription can never receive our pushes.
      await removeFromServer(env, subscription.endpoint);
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key),
    });
    const outcome = await saveToServer(env, subscription);
    if (outcome !== "conflict") {
      if (outcome === "saved")
        env.storage?.setItem(SYNCED_KEY, `${subscription.endpoint}|${env.now()}`);
      return outcome;
    }
    await subscription.unsubscribe();
    forceFresh = true; // never reuse the subscription the server just refused
  }
  return "error";
}

export type EnableResult =
  | { status: "enabled" }
  | { status: "denied" } // the person said no, or it was blocked before
  | { status: "dismissed" } // closed the prompt without choosing; we may ask again later
  | { status: "unsupported"; reason: UnsupportedReason }
  | { status: "not_signed_in" }
  | { status: "error" };

/**
 * Turns notifications on. MUST be called from a user gesture (a button's onClick): that is the only
 * place we ever show the permission prompt.
 */
export async function enablePush(env: PushEnv): Promise<EnableResult> {
  const support = pushSupport(env);
  if (!support.supported) return { status: "unsupported", reason: support.reason };
  const key = env.vapidKey as string;

  if (env.permission() === "denied") return { status: "denied" };
  if (env.permission() !== "granted") {
    const answer = await env.requestPermission();
    if (answer === "denied") return { status: "denied" };
    if (answer !== "granted") return { status: "dismissed" };
  }

  try {
    const registration = await env.registration();
    if (!registration) return { status: "error" };
    const outcome = await subscribeAndSave(env, registration, key);
    if (outcome === "unauthenticated") return { status: "not_signed_in" };
    if (outcome !== "saved") return { status: "error" };
    env.storage?.setItem(OPT_IN_KEY, "on");
    return { status: "enabled" };
  } catch {
    return { status: "error" };
  }
}

/** Turns notifications off for this browser: server row first, then the browser subscription. */
export async function disablePush(env: PushEnv): Promise<void> {
  env.storage?.removeItem(OPT_IN_KEY);
  env.storage?.removeItem(SYNCED_KEY);
  const registration = await env.registration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (!subscription) return;
  await removeFromServer(env, subscription.endpoint);
  await subscription.unsubscribe();
}

export type SyncResult =
  "inactive" | "fresh" | "synced" | "resubscribed" | "not_signed_in" | "error";

/**
 * Silent upkeep for someone who already opted in: re-creates a subscription the browser or the
 * server dropped (expired endpoints are deleted when a push service answers 404/410) and refreshes
 * the server's copy at most once a day. Never prompts.
 */
export async function syncPushSubscription(env: PushEnv): Promise<SyncResult> {
  if (!pushSupport(env).supported) return "inactive";
  if (env.permission() !== "granted" || env.storage?.getItem(OPT_IN_KEY) !== "on")
    return "inactive";
  const key = env.vapidKey as string;

  try {
    const registration = await env.registration();
    if (!registration) return "inactive";
    const existing = await registration.pushManager.getSubscription();

    if (existing && sameKey(existing, key)) {
      const [endpoint, at] = (env.storage?.getItem(SYNCED_KEY) ?? "").split("|");
      if (endpoint === existing.endpoint && env.now() - Number(at) < SYNC_INTERVAL_MS)
        return "fresh";
    }
    const outcome = await subscribeAndSave(env, registration, key);
    if (outcome === "unauthenticated") return "not_signed_in";
    if (outcome !== "saved") return "error";
    return existing ? "synced" : "resubscribed";
  } catch {
    return "error";
  }
}
