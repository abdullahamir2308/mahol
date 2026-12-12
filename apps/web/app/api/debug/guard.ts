// Debug routes exist only to verify the observability wiring on staging (docs/runbooks/oncall.md,
// "Verify the wiring"). They answer 404 unless ENABLE_DEBUG_ROUTES is exactly "true", and they are
// NEVER on in production, whatever the variable says.

type Env = Record<string, string | undefined>;

export function debugRoutesEnabled(env: Env = process.env): boolean {
  if (env.APP_ENV === "production" || env.VERCEL_ENV === "production") return false;
  return env.ENABLE_DEBUG_ROUTES === "true";
}

export function debugNotFound(): Response {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
