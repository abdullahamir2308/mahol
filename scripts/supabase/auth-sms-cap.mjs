// Supabase Auth's own hourly SMS limit (`rate_limit_sms_sent`) and the Send SMS hook, changed together and
// in an order that never leaves a high limit without an active hook. Used by hosted-auth-config.mjs
// (staging) and release-send-sms-hook.mjs (production). docs/runbooks/deploy.md, "Hourly message limit".
//
// Auth counts every call to /auth/v1/otp, also those the hook refuses, so a low limit there lets anyone
// block real sign-ins. With the hook active, the limit that counts is ours (app_settings.sms_sends_per_hour,
// real sends only). Without it, Auth's is the only one, so it must be low.
//
//   on    hook on, read back -> the function refuses a signed call -> Auth is really using the hook
//         -> raise the limit, read back
//   off   lower the limit, read back -> hook off, read back
//   Anything that fails, or can't be checked, ends with the low limit.
//
// "Really using": Auth's settings say that the hook is on some seconds before the running Auth acts on it
// (seen on staging: about 5 s, in which it still used its own provider). Staging proves it with a direct
// call to Auth that must be refused. Production does the same only for a number of our own, given on purpose
// (SMS_HOOK_PROBE_PHONE), after waiting SETTLE_MS: without the hook the call would text whoever has it.
// Without that number nothing is proven there, so the limit stays low.

import { createHmac, randomUUID } from "node:crypto";

/** Auth's limit whenever the hook is off or not proven. A lower value set by hand is kept then. */
export const SMS_RATE_LIMIT_MAX = 30;
/**
 * Auth's limit behind a proven hook: high enough that using it up isn't practical, still finite so a flood
 * of refused calls (each one runs the function) has an end. Auth's per-IP limit (rate_limit_otp, 1000 per
 * 5 minutes) allows one address 12,000 calls an hour, so this takes more than 80 addresses at full speed.
 * The Management API accepts 1 to 2147483647.
 */
export const SMS_RATE_LIMIT_BEHIND_HOOK = 1_000_000;

/** A changed Auth setting or function secret takes a moment to reach the running service. */
export const ATTEMPT_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];
/** How long production waits after switching the hook on: over ten times the delay seen on staging. */
export const SETTLE_MS = 60_000;
/**
 * Fit the Pakistani pattern and are nobody's: not test numbers and not seeded demo users (01 to 40), for
 * which Auth answers a phone change with `phone_exists` before it asks the hook.
 */
export const NOBODY = "+923000000000";
export const NOBODY_ELSE = "+923000000099";

export const sendSmsHookUri = (ref) => `https://${ref}.supabase.co/functions/v1/send-sms`;

/** A Send SMS event for a number without an allowance. */
const smsEvent = () => ({
  user: { id: randomUUID(), phone: NOBODY.slice(1) },
  // Another number than the user's: the function refuses that too (destination_mismatch), so nothing
  // is sent even if somebody announced NOBODY through /auth/otp a moment ago.
  sms: { otp: "000000", phone: NOBODY_ELSE.slice(1) },
});

/** An event signed as Supabase Auth signs it (Standard Webhooks). */
export function signedEvent(secret, event) {
  const id = `gate_${randomUUID()}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify(event);
  const key = Buffer.from(secret.slice(secret.indexOf("whsec_") + "whsec_".length), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
  };
}

/** The function itself, asked the way Auth asks it. Nothing can be sent (see signedEvent). */
export async function functionRefuses({ ref, secret, fetchImpl, sleep, log }) {
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let text = "";
    try {
      const init = { method: "POST", ...signedEvent(secret, smsEvent()) };
      const response = await fetchImpl(sendSmsHookUri(ref), init);
      status = response.status;
      text = await response.text();
    } catch {
      // No answer: tried again below.
    }
    log(`Signed call to send-sms: HTTP ${status} ${text.slice(0, 200)}`);
    let error;
    try {
      error = JSON.parse(text)?.error;
    } catch {
      // Not JSON: not our function's answer.
    }
    if (status === 200 && error?.http_code === 403 && error.message === "sms_refused: no_allowance") {
      return true;
    }
    // Accepted: trying again would only hide it.
    if (status >= 200 && status < 300 && !error) return false;
    if (attempt === ATTEMPT_DELAYS_MS.length) return false;
    await sleep(ATTEMPT_DELAYS_MS[attempt]);
  }
}

/** Calls to the project's Auth server with its public key, as anyone could make them. */
export async function publicAuthClient({ request, ref, fetchImpl }) {
  const keys = await request("GET", `/v1/projects/${ref}/api-keys`);
  const found =
    keys.find((key) => key.type === "publishable") ?? keys.find((key) => key.name === "anon");
  if (!found?.api_key) throw new Error("the project has no publishable or anon key");
  return async (method, path, body, session) => {
    const response = await fetchImpl(`https://${ref}.supabase.co/auth/v1${path}`, {
      method,
      headers: {
        apikey: found.api_key,
        "Content-Type": "application/json",
        ...(session ? { Authorization: `Bearer ${session}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = {};
    try {
      json = JSON.parse(text) ?? {};
    } catch {
      // Not JSON (a gateway error page): the status says enough.
    }
    return { status: response.status, json };
  };
}

/** Status, code and message only: a success body holds a session. */
export const showReply = ({ status, json }) =>
  `HTTP ${status} ${json.error_code ?? ""} "${String(json.msg ?? json.message ?? "").slice(0, 200)}"`;
export const refusedWith = ({ status, json }, reason) =>
  status === 403 && (json.msg ?? json.message) === `sms_refused: ${reason}`;

/**
 * Asks Auth for a code directly until our function's refusal comes back: on staging for nobody's number, in
 * production only for the number of an account of our own (`createUser` false, so it can't sign anyone up). "refused", "accepted" (at once: trying again would only hide it), "limited" (HTTP 429: proves
 * nothing) or "not refused".
 */
export async function directCall({ auth, sleep, log, phone = NOBODY, createUser = true }) {
  for (let attempt = 0; ; attempt++) {
    const reply = await auth("POST", "/otp", { phone, create_user: createUser });
    log(`Direct /auth/v1/otp call: ${showReply(reply)}`);
    if (refusedWith(reply, "no_allowance")) return "refused";
    if (reply.status === 429) return "limited";
    if (reply.status >= 200 && reply.status < 300) return "accepted";
    if (attempt === ATTEMPT_DELAYS_MS.length) return "not refused";
    await sleep(ATTEMPT_DELAYS_MS[attempt]);
  }
}

const isLow = (limit) => typeof limit === "number" && limit <= SMS_RATE_LIMIT_MAX;
export const hookActive = (auth, uri) =>
  auth.hook_send_sms_enabled === true && auth.hook_send_sms_uri === uri;

/** Brings Auth's limit down to the low one if it is higher, and reads it back. Returns Auth's settings. */
export async function lowerSmsLimit({ request, ref, log }) {
  const path = `/v1/projects/${ref}/config/auth`;
  const current = await request("GET", path);
  if (isLow(current.rate_limit_sms_sent)) return current;
  log(`Auth's hourly SMS limit: ${current.rate_limit_sms_sent ?? "(unset)"} -> ${SMS_RATE_LIMIT_MAX}`);
  await request("PATCH", path, { rate_limit_sms_sent: SMS_RATE_LIMIT_MAX });
  const after = await request("GET", path);
  if (!isLow(after.rate_limit_sms_sent)) {
    throw new Error("rate_limit_sms_sent did not take effect: Auth's hourly SMS limit is still high");
  }
  return after;
}

/** After a failure: the low limit, whatever state Auth is in. Never throws, so the first error is reported. */
async function restoreLowLimit({ request, ref, log }) {
  try {
    await lowerSmsLimit({ request, ref, log });
  } catch {
    try {
      // Perhaps only the reading failed.
      await request("PATCH", `/v1/projects/${ref}/config/auth`, {
        rate_limit_sms_sent: SMS_RATE_LIMIT_MAX,
      });
      log("Auth's hourly SMS limit was set to the low value, but could not be read back.");
    } catch {
      log(
        `ACTION NEEDED: Auth's hourly SMS limit could not be lowered. Set it to ${SMS_RATE_LIMIT_MAX} in the ` +
          "dashboard (Authentication, Rate Limits). docs/runbooks/deploy.md, 'Hourly message limit'.",
      );
    }
  }
}

/**
 * Applies `patchOf(current)` (which must not contain the limit) and the limit that goes with the hook.
 * `hook` is `{ secret }` to switch it on; "off" or undefined (left alone, so not proven) mean the low limit.
 * The hook is proven through Auth itself: with `callAuth` (staging only) for nobody's number, else for
 * `probePhone`, a number of our own. Without a proof the limit is the low one. That is an error on staging;
 * in production only if Auth took the call or never refused it as we do, because then the hook doesn't work.
 * Returns `{ auth, changed, proven }`; throws after restoring the low limit.
 */
export async function applyAuthSettings({
  request,
  ref,
  hook,
  callAuth = false,
  probePhone,
  patchOf,
  showPatch,
  fetchImpl,
  sleep,
  log,
}) {
  const path = `/v1/projects/${ref}/config/auth`;
  const on = typeof hook === "object";
  const uri = sendSmsHookUri(ref);
  let changed = false;
  const patchAuth = async (body) => {
    changed = true;
    await request("PATCH", path, body);
    return request("GET", path);
  };
  try {
    let auth = await request("GET", path);
    // Also when somebody switched the hook off by hand and left the limit high.
    if (!isLow(auth.rate_limit_sms_sent) && !(on && hookActive(auth, uri))) {
      changed = true;
      auth = await lowerSmsLimit({ request, ref, log });
    }

    const patch = patchOf(auth);
    if (Object.keys(patch).length > 0) {
      showPatch(auth, patch);
      auth = await patchAuth(patch);
      // A hook secret can't be verified by reading it back; for SMS the signed call below proves it works.
      const left = Object.keys(patchOf(auth)).filter((key) => !/^hook_\w+_secrets$/.test(key));
      if (left.length > 0) {
        throw new Error(`PATCH accepted but these keys did not take effect: ${left.join(", ")}`);
      }
    }
    if (!on) return { auth, changed, proven: false };

    if (!(await functionRefuses({ ref, secret: hook.secret, fetchImpl, sleep, log }))) {
      throw new Error("send-sms did not refuse a signed call for a number without an allowance");
    }
    if (!callAuth && ("hook_send_sms_enabled" in patch || "hook_send_sms_uri" in patch)) {
      log(`Waiting ${SETTLE_MS / 1000} s for the running Auth to take over the hook.`);
      await sleep(SETTLE_MS);
    }
    let answer = "not made";
    if (callAuth || probePhone) {
      const client = await publicAuthClient({ request, ref, fetchImpl });
      const target = callAuth ? {} : { phone: probePhone, createUser: false };
      answer = await directCall({ auth: client, sleep, log, ...target });
      if (answer !== "refused" && (callAuth || answer !== "limited")) {
        throw new Error(
          `the hook is not proven, so Auth's hourly SMS limit stays low: a direct call was ${answer}` +
            (answer === "limited" ? " by Auth's own rate limit; run this again in an hour" : ""),
        );
      }
    }
    if (answer !== "refused") {
      if (!isLow(auth.rate_limit_sms_sent)) {
        changed = true;
        auth = await lowerSmsLimit({ request, ref, log });
      }
      return { auth, changed, proven: false };
    }
    if (auth.rate_limit_sms_sent !== SMS_RATE_LIMIT_BEHIND_HOOK) {
      log(`Auth's hourly SMS limit: ${auth.rate_limit_sms_sent} -> ${SMS_RATE_LIMIT_BEHIND_HOOK}`);
      auth = await patchAuth({ rate_limit_sms_sent: SMS_RATE_LIMIT_BEHIND_HOOK });
    } else {
      auth = await request("GET", path);
    }
    if (auth.rate_limit_sms_sent !== SMS_RATE_LIMIT_BEHIND_HOOK) {
      throw new Error(`rate_limit_sms_sent did not take effect: Auth has ${auth.rate_limit_sms_sent}`);
    }
    if (!hookActive(auth, uri)) throw new Error("the Send SMS hook was switched off meanwhile");
    return { auth, changed, proven: true };
  } catch (err) {
    await restoreLowLimit({ request, ref, log });
    throw err;
  }
}
