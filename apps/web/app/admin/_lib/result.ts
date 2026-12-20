import type { AdminErrorKey } from "@/lib/admin/errors";

/** What every admin server action answers: it never redirects, so the form that called it can show the outcome. */
export type AdminActionResult<T extends object = Record<never, never>> =
  | ({ ok: true } & T)
  | {
      ok: false;
      code: AdminErrorKey | "invalid";
      /** Fields to mark when `code` is "invalid". */ fields?: string[];
    };

/** The result of a refused check (not signed in, or not allowed to use this section). */
export function refused(code: "not_authenticated" | "forbidden"): {
  ok: false;
  code: AdminErrorKey;
} {
  return { ok: false, code };
}
