/**
 * The local stack's own mailbox (Mailpit), where the send-email function's `test` sender puts the codes.
 * Local only: no e-mail ever leaves the machine.
 */
import { expect } from "@playwright/test";
import { assertLocal, localSupabase } from "./supabase";

const mailbox = process.env.E2E_MAILBOX_URL ?? "http://127.0.0.1:54324";

export interface Mail {
  Subject: string;
  Created: string;
}

/** Newest first. */
export async function mailsTo(email: string): Promise<Mail[]> {
  assertLocal(mailbox);
  const query = encodeURIComponent(`to:"${email}"`);
  const response = await fetch(`${mailbox}/api/v1/search?query=${query}`);
  if (!response.ok) throw new Error(`the local mailbox answered HTTP ${response.status}`);
  return ((await response.json()) as { messages: Mail[] }).messages;
}

/** The eight digits of the newest e-mail, once there are `count` of them. */
export async function codeFor(email: string, count = 1): Promise<string> {
  await expect.poll(async () => (await mailsTo(email)).length).toBe(count);
  return /\d{8}/.exec((await mailsTo(email))[0]?.Subject ?? "")?.[0] ?? "";
}

/**
 * The function's first call after `supabase start` loads its code, which on a busy machine takes longer than
 * the five seconds Auth waits. So wake it before asking for a code.
 */
export async function wakeSendEmail(): Promise<void> {
  const { url } = localSupabase();
  assertLocal(url);
  await expect
    .poll(
      async () =>
        (await fetch(`${url}/functions/v1/send-email`, { method: "POST", body: "{}" })).status,
      { timeout: 60_000 },
    )
    .toBe(401);
}
