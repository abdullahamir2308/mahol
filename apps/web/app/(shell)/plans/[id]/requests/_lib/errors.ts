import { MaholDbError } from "@mahol/db";

const KEYS = [
  "not_authenticated",
  "invalid_input",
  "plan_not_found",
  "member_not_found",
  "invalid_state",
  "plan_not_joinable",
  "plan_started",
  "member_not_eligible",
  "forbidden",
] as const;

/** Message key under `requests.errors` for a failed approve, decline or promote. */
export type RequestErrorKey = (typeof KEYS)[number] | "generic";

export function requestErrorKey(code: string): RequestErrorKey {
  return KEYS.find((key) => key === code) ?? "generic";
}

/** The stable code of a database refusal; anything else is "generic" and gets rethrown to be reported. */
export function requestErrorCode(error: unknown): string {
  return error instanceof MaholDbError && error.code !== "unknown" ? error.code : "generic";
}
