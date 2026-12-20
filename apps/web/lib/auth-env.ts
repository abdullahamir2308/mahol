/**
 * Which deployment this server is (W2.5 review): the OTP protections may relax ONLY on a developer's
 * machine and in CI. Staging and production must run with real Turnstile keys and the limiter.
 *
 *   APP_ENV (server, runtime) > NEXT_PUBLIC_APP_ENV (build) > "unknown" on Vercel > "development".
 *
 * Anything that isn't `development` or `test` is strict, including an unset value on Vercel.
 */
type Env = Record<string, string | undefined>;

export function deploymentEnv(env: Env = process.env): string {
  const value = (env.APP_ENV || env.NEXT_PUBLIC_APP_ENV || "").trim().toLowerCase();
  if (value) return value;
  return env.VERCEL ? "unknown" : "development";
}

/** True only for local development and CI test builds. */
export function isLocalEnv(env: Env = process.env): boolean {
  const value = deploymentEnv(env);
  return value === "development" || value === "test";
}
