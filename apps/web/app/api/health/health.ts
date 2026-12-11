import { version } from "../../../package.json";

export type HealthPayload = {
  status: "ok";
  version: string;
  commit: string;
};

type Env = Record<string, string | undefined>;

/** Git SHA of the running build: Vercel sets one, CI/other hosts set the other. */
export function resolveCommit(env: Env = process.env): string {
  return env.VERCEL_GIT_COMMIT_SHA || env.GIT_COMMIT_SHA || "dev";
}

export function buildHealth(env: Env = process.env): HealthPayload {
  return { status: "ok", version, commit: resolveCommit(env) };
}
