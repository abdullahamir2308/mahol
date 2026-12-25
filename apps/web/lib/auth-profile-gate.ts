import { accountGateRoute, type AccountGateRoute } from "@mahol/core";
import { getMyAccountStatus, type MaholClient } from "@mahol/db";

/**
 * The account gate's routing hint and database read (Phase 2.5, G4). Used by proxy.ts, the shell and
 * admin layouts, and the sign-in hand-off (/auth/continue).
 *
 * The gate asks one question of the database, `get_my_account_status()`: is this account active, and
 * has it accepted the CURRENT terms version? Doing that on every request would add a round trip to
 * every page, so a short-lived cookie (`mahol-gate`, value = user id) remembers a "yes".
 *
 * Staleness bound: a hint lives GATE_HINT_SECONDS (120). So a suspension, a ban or a new terms version
 * reaches a signed-in person within two minutes of the next page load after it happens, and never
 * later. A hint can only skip the read, never grant anything: it is set only after the database said
 * "active and accepted", it names one user, it expires on its own, and RLS (not this cookie) stays
 * the access control. Anyone who forges it only skips their own consent screen; nothing is recorded
 * as accepted. The consent screen, the account-status screen and sign-in always read the database.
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

/** True when the cookie value is a hint for this very user (never for someone else's session). */
export function gateHintIsFor(cookieValue: string | undefined, userId: string): boolean {
  return cookieValue !== undefined && cookieValue.length > 0 && cookieValue === userId;
}

export interface GateReading {
  route: AccountGateRoute;
  status: string;
  legalAccepted: boolean;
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
    };
  } catch {
    return null;
  }
}
