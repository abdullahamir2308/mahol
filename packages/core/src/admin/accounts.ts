import { z } from "zod";
import { uuidSchema } from "../ids";
import { hasPhoneLikeDigits, LIFT_BLOCK_REASON_MAX } from "./moderation";

/** Admin inputs for accounts without a phone (Phase 2.6, R2). The database checks all of it again. */

export const EMAIL_MAX = 254;

/** What chat apps and web pages leave in a copied address: zero-width and text-direction characters. */
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/**
 * An address as people paste it, like `private.clean_email`: without invisible characters and "mailto:", and of
 * "Ali Khan <ali@x.pk>" only the part inside the brackets. Only A to Z become small letters: toLowerCase() turns some look-alike letters into plain ones.
 */
function cleanEmail(text: string): string {
  const plain = text
    .replace(INVISIBLE, "")
    .replace(/\u00A0/g, " ")
    .trim();
  const inside = /^[^<>]*<([^<>]+)>$/.exec(plain)?.[1]?.trim() ?? plain;
  const address = /^mailto:/i.test(inside) ? inside.slice(7).replace(/\?.*$/, "") : inside;
  return address.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/**
 * What an address can't hold: brackets, quotes and backticks mean that it was cut out of something else. An
 * apostrophe inside the name is fine (o'neil@x.ie).
 */
const LEFTOVER = /[<>()[\]{}"`]|(?:^|[^A-Za-z0-9])'|'(?:[^A-Za-z0-9]|$)|@.*'/;

/** One address, trimmed and in small letters. The same loose shape as `private.email_normalised`. */
export const adminEmailSchema = z
  .string({ error: "invalid_email" })
  .transform(cleanEmail)
  .pipe(
    z
      .string()
      .max(EMAIL_MAX, { error: "invalid_email" })
      .regex(/^[!-?A-~]+@[!-?A-~]+\.[!-\-/-?A-~]+$/, { error: "invalid_email" })
      .refine((email) => !LEFTOVER.test(email), { error: "invalid_email" }),
  );

export const emailInputSchema = z.object({ email: adminEmailSchema }).strict();

export const EMAIL_INVITES_MAX = 200;

/**
 * "Ali Khan<ali@x.pk>" and "\"Khan, Ali\" <ali@x.pk>" become "ali@x.pk". What stands before the bracket is dropped
 * only when it can't be an address itself, so no pasted address is lost without a word.
 */
function dropNames(text: string): string {
  return text
    .replace(/"[^"\n]*"(?=[^\S\n]*<)/g, "")
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=>)/)
        .map((piece) => {
          const at = piece.lastIndexOf("<");
          if (at < 0 || !piece.endsWith(">")) return piece;
          const before = piece.slice(0, at).split(/([\s,;\u060C\u061B]+)/);
          // Words after the last separator that isn't a space, or after the last address, are the name.
          let keep = before.length;
          while (keep > 0 && !/[@,;\u060C\u061B]/.test(before[keep - 1]!)) keep--;
          return `${before.slice(0, keep).join("")} ${piece.slice(at + 1, -1)} `;
        })
        .join(""),
    )
    .join("\n");
}

/**
 * The addresses in a pasted text: one per line, or separated by spaces, commas or semicolons. Each once,
 * in the order they were typed. Nothing is judged here, so a typing mistake or a look-alike letter shows up
 * in the answer.
 */
export function splitEmails(text: string): string[] {
  const parts = dropNames(text.replace(INVISIBLE, ""))
    .split(/[\s,;\u060C\u061B]+/)
    .map((part) => cleanEmail(part.replace(/^[<("']+|[>)"']+$/g, "")));
  return [...new Set(parts.filter((part) => part !== ""))];
}

/** Any text is accepted as an entry: the database answers per entry whether it is an address. */
export const addEmailInvitesInputSchema = z
  .object({ emails: z.array(z.string().max(1000)).min(1).max(EMAIL_INVITES_MAX) })
  .strict();

export const removeEmailInviteInputSchema = z.object({ inviteId: uuidSchema }).strict();

/** "Lift e-mail block" (admins only). The reason goes into the audit log, so it can't hold an address or a number. */
export const liftEmailBlockInputSchema = z
  .object({
    email: adminEmailSchema,
    reason: z
      .string()
      .trim()
      .max(LIFT_BLOCK_REASON_MAX)
      .refine((value) => !value.includes("@") && !hasPhoneLikeDigits(value), {
        error: "reason_has_contact",
      })
      .nullish()
      .transform((value) => (value ? value : null)),
  })
  .strict();

/** `app_settings.hosts_need_checked_id` (admin only). */
export const hostCheckInputSchema = z.object({ enabled: z.boolean() }).strict();

/** The hourly limits on new Google and e-mail accounts, with the ranges of the database. */
export const SIGNUP_LIMITS = [
  { name: "total", column: "signups_per_hour", min: 0, max: 5000 },
  { name: "email", column: "email_signups_per_hour", min: 0, max: 5000 },
  { name: "connection", column: "signups_per_connection_per_hour", min: 1, max: 5000 },
] as const;
export type SignupLimitName = (typeof SIGNUP_LIMITS)[number]["name"];
export type SignupLimits = Record<SignupLimitName, number>;

const limit = (name: SignupLimitName) => {
  const { min, max } = SIGNUP_LIMITS.find((l) => l.name === name)!;
  return z.number().int().min(min).max(max);
};

/** An e-mail limit as high as the total would protect no places for Google. A total of 0 stops everything. */
export const signupLimitsInputSchema = z
  .object({ total: limit("total"), email: limit("email"), connection: limit("connection") })
  .strict()
  .refine((v) => v.total === 0 || v.email < v.total, {
    path: ["email"],
    error: "email_limit_not_lower",
  });

const WESTERN = (text: string) =>
  text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** What the form holds (text) as numbers; anything that isn't a whole number becomes NaN, so it is refused. */
export function signupLimitsFromForm(values: Record<SignupLimitName, string>): SignupLimits {
  const read = (value: string) => {
    const text = WESTERN(value.trim());
    return /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
  };
  return {
    total: read(values.total),
    email: read(values.email),
    connection: read(values.connection),
  };
}
