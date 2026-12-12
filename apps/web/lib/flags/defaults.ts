// Feature flags (docs/ops.md §10.5). Every flag has a SAFE DEFAULT that applies whenever PostHog is
// not configured, does not answer in time, errors, or has never heard of the flag.
//
// Safe means closed: a new or risky feature is off, so a PostHog outage can never open something
// that was meant to be gated (for example sign-up on an invite-only production).
//
// Adding a flag: add it here with its default, note its owner and removal date in docs/DECISIONS.md
// (§10.5), and create it in PostHog. Remove it within 2 releases after it reaches 100%.
export const FLAG_DEFAULTS = {
  /** Open sign-up for the public. Off = invite-only (Phase 1 production). Owner: Abdullah. */
  public_signup: false,
} as const satisfies Record<string, boolean>;

export type FlagName = keyof typeof FLAG_DEFAULTS;

export const FLAG_NAMES = Object.keys(FLAG_DEFAULTS) as FlagName[];

export function isFlagName(value: string): value is FlagName {
  return Object.hasOwn(FLAG_DEFAULTS, value);
}
