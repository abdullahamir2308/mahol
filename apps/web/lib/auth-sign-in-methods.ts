/**
 * Which ways to sign in this deployment offers. Server only. Nothing here is a second switch to keep in step:
 *
 *   phone    Supabase Auth has phone sign-in on (staging and local; off in production)
 *   email    Auth has e-mail sign-in on, AND our Send Email hook has run here with a real sender
 *            (get_sign_in_options). Without the hook Supabase would send by itself, past our limits.
 *   google   a client id was built in (NEXT_PUBLIC_GOOGLE_CLIENT_ID), and Auth has Google on
 */
import { getSignInOptions, type MaholClient } from "@mahol/db";
import { isLocalEnv } from "./auth-env";
import { logger } from "./log";
import { supabasePublicEnv } from "./supabase/env";

type Env = Record<string, string | undefined>;

export interface SignInMethods {
  phone: boolean;
  email: boolean;
  /** The OAuth client id (public), or null. */
  googleClientId: string | null;
  inviteOnly: boolean;
}

/**
 * Literal access, so Next.js builds the value in. Local and test servers may also set it when they start:
 * e2e runs one build with and without the button.
 */
export function googleClientId(
  env: Env = process.env,
  configured: string | undefined = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
): string | null {
  const id = (configured || (isLocalEnv(env) ? env.NEXT_PUBLIC_GOOGLE_CLIENT_ID : "") || "").trim();
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(id) ? id : null;
}

type AuthSettings = { phone: boolean; email: boolean; google: boolean };

/** Auth's own public list of what is on, remembered for a minute. null when it can't be read. */
export async function loadAuthSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<AuthSettings | null> {
  try {
    const { url, key } = supabasePublicEnv();
    const response = await fetchImpl(`${url}/auth/v1/settings`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(3_000),
      next: { revalidate: 60 },
    } as RequestInit);
    if (!response.ok) return null;
    const { external } = (await response.json()) as { external?: Record<string, unknown> };
    if (!external) return null;
    return {
      phone: external.phone === true,
      email: external.email === true,
      google: external.google === true,
    };
  } catch {
    return null;
  }
}

export async function loadSignInMethods(
  client: MaholClient,
  { settings = loadAuthSettings(), clientId = googleClientId() } = {},
): Promise<SignInMethods> {
  const [auth, options] = await Promise.all([settings, getSignInOptions(client).catch(() => null)]);
  if (!auth || !options) {
    logger.warn("auth.methods_unknown", { auth: Boolean(auth), database: Boolean(options) });
  }
  const email = Boolean(options?.email_codes) && auth?.email !== false;
  const google = auth?.google === false ? null : clientId;
  return {
    email,
    googleClientId: google,
    // Never an empty page: if Auth didn't say, and nothing else is there, show the oldest way.
    phone: auth ? auth.phone : !email && !google,
    inviteOnly: options?.invite_only ?? false,
  };
}
