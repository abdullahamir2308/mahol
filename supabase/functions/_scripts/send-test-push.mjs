// Sends one test Web Push to one browser subscription, with no database involved. It answers
// "do my VAPID keys, my service worker and this device work?" before (or without) the notifications
// pipeline. Uses the same sender as the notify function (supabase/functions/_shared/webpush.ts).
//
//   1. In the browser where notifications are enabled (DevTools console):
//        copy(JSON.stringify((await (await navigator.serviceWorker.ready).pushManager.getSubscription()).toJSON()))
//      and paste it into a file OUTSIDE the repository, for example ~/sub.json. The endpoint is a bearer
//      secret for that device: do not commit it or paste it into chat.
//   2. Put the keys in the environment (supabase/functions/.env works: `node --env-file=...`):
//        VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
//   3. node --env-file=supabase/functions/.env supabase/functions/_scripts/send-test-push.mjs --subscription ~/sub.json
//
// Options: --title "..." --body "..." --url /notifications
// Needs Node 24 (it imports the TypeScript sender directly).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const { sendWebPush, isCredentialRejection } = await import(new URL("../_shared/webpush.ts", import.meta.url).href);
const { isAllowedPushEndpoint } = await import(new URL("../_shared/push-endpoints.ts", import.meta.url).href);

function option(args, name, fallback) {
  const at = args.indexOf(name);
  return at !== -1 && args[at + 1] ? args[at + 1] : fallback;
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @param {{ send?: typeof sendWebPush, allow?: (endpoint: string) => boolean }} [deps]
 * @returns {Promise<number>} exit code
 */
export async function main(argv, env = process.env, deps = {}) {
  const send = deps.send ?? sendWebPush;
  const allow = deps.allow ?? isAllowedPushEndpoint;
  const args = argv.filter((arg) => arg !== "--");
  const file = option(args, "--subscription");
  if (!file) {
    console.error("Usage: send-test-push.mjs --subscription <file with PushSubscription JSON> [--title ..] [--body ..] [--url /path]");
    return 2;
  }

  const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  if (!vapid.subject || !vapid.publicKey || !vapid.privateKey) {
    console.error("Set VAPID_SUBJECT, VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (for example with --env-file=supabase/functions/.env).");
    return 2;
  }

  let subscription;
  try {
    subscription = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    console.error(`Cannot read a JSON subscription from ${file}.`);
    return 2;
  }
  const { endpoint, keys } = subscription ?? {};
  if (typeof endpoint !== "string" || !keys?.p256dh || !keys?.auth) {
    console.error("The file must contain PushSubscription.toJSON(): { endpoint, keys: { p256dh, auth } }.");
    return 2;
  }
  if (!allow(endpoint)) {
    console.error("That endpoint is not a known push service (fcm.googleapis.com, Mozilla, Windows, Apple); refusing to post to it.");
    return 2;
  }

  const url = option(args, "--url", "/notifications");
  if (!url.startsWith("/") || url.startsWith("//")) {
    console.error("--url must be a path on the site, like /notifications.");
    return 2;
  }
  const payload = JSON.stringify({
    v: 1,
    id: "test",
    type: "test",
    title: option(args, "--title", "Test notification"),
    body: option(args, "--body", "If you can read this, Web Push works on this device."),
    url,
    tag: "test",
    lang: "en",
  });

  const outcome = await send({ endpoint, p256dh: keys.p256dh, auth: keys.auth }, payload, vapid, { ttl: 300, urgency: "high" });
  // Print the host and status only: the rest of the endpoint is a secret.
  const host = new URL(endpoint).hostname;
  console.log(`${outcome.kind.toUpperCase()} from ${host}${outcome.status ? ` (HTTP ${outcome.status})` : ""}${outcome.reason ? `: ${outcome.reason}` : ""}`);
  if (outcome.kind === "gone") console.log("The subscription is expired or revoked; enable notifications again in the app.");
  if (isCredentialRejection(outcome)) console.log("The push service refused the VAPID credentials: check that VAPID_PUBLIC_KEY is the key this device subscribed with (NEXT_PUBLIC_VAPID_PUBLIC_KEY) and that VAPID_PRIVATE_KEY belongs to it.");
  else if (outcome.kind === "rejected") console.log("The push service refused the request itself (not the keys): see the HTTP status above.");
  else if (outcome.kind === "retry") console.log("The push service is unavailable or throttling; try again later.");
  return outcome.kind === "ok" ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
