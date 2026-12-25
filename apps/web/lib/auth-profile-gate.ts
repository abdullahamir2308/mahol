import "server-only";
import { accountGateRoute, type AccountGateRoute } from "@mahol/core";
import { getMyAccountStatus, type MaholClient } from "@mahol/db";
import { createHmac, timingSafeEqual } from "node:crypto";
import { derivedServerKey } from "./supabase/service-role";

/**
 * The account gate's routing hint and database read (Phase 2.5, G4). Used by proxy.ts, the shell and
 * admin layouts, and the sign-in hand-off (/auth/continue).
 *
 * The gate asks one question of the database, `get_my_account_status()`: is this account active, and
 * has it accepted the CURRENT terms version? Doing that on every request would add a round trip to
 * every page, so a short-lived cookie (`mahol-gate`) remembers a "yes".
 *
 * The cookie is `<expiry>~<terms version>~<HMAC>`, the HMAC covering the user id, the version and the
 * expiry under a key derived from the server's service-role key. So it can't be forged, moved to
 * another account or kept past its time. Without that key nothing is cached and every check reads the
 * database.
 *
 * Staleness bound: a hint lives GATE_HINT_SECONDS (120). So a suspension, a ban or a new terms version
 * reaches a signed-in person within two minutes, and never later. A hint only skips the read, and it
 * is set only after the database said "active and accepted"; RLS (not this cookie) stays the access
 * control for the data. The consent screen, the account-status screen and sign-in always read the
 * database.
 */
export const GATE_HINT_SECONDS = 120;

/** Cookie options for the hint (httpOnly, not readable by scripts). */
export function gateCookieOptions() {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: GATE_HINT_SECONDS,
  } as const;
}

const sign = (key: Buffer, userId: string, version: string, expires: string) =>
  createHmac("sha256", key).update(`${userId}|${version}|${expires}`).digest("base64url");

/** The cookie value for a person who is active and accepted `version`, or null (nothing to cache). */
export function gateHint(userId: string, version: string, now = Date.now()): string | null {
  const key = derivedServerKey("gate-hint");
  if (!key) return null;
  const expires = String(now + GATE_HINT_SECONDS * 1000);
  return `${expires}~${version}~${sign(key, userId, version, expires)}`;
}

/** True when the cookie value is an unexpired hint this server signed for this very user. */
export function gateHintIsFor(
  cookieValue: string | undefined,
  userId: string,
  now = Date.now(),
): boolean {
  const key = derivedServerKey("gate-hint");
  if (!key || !cookieValue) return false;
  const [expires, version, signature, extra] = cookieValue.split("~");
  if (!expires || !version || !signature || extra !== undefined) return false;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(key, userId, version, expires));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  return Number(expires) > now;
}

export interface GateReading {
  route: AccountGateRoute;
  status: string;
  legalAccepted: boolean;
  /** The terms version the database says is current. */
  legalVersion: string;
}

/**
 * Reads the gate from the database as the signed-in person. Returns null when the database can't
 * be reached or answers something unexpected: the caller decides whether to fail open (the proxy,
 * which the layouts then back up) or closed (the layouts).
 */
export async function readAccountGate(client: MaholClient): Promise<GateReading | null> {
  try {
    const status = await getMyAccountStatus(client);
    return {
      route: accountGateRoute(status),
      status: status.status,
      legalAccepted: status.legalAccepted,
      legalVersion: status.legalVersion,
    };
  } catch {
    return null;
  }
}
