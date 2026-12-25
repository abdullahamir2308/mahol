import {
  signWebhook,
  parseWebhookSecret,
} from "../../../../supabase/functions/_shared/standard-webhooks.ts";

/** Obviously fake, right-shaped: `v1,whsec_` and 32 bytes in base64. */
export const SECRET = `v1,whsec_${Buffer.alloc(32, 7).toString("base64")}`;
export const OTHER_SECRET = `v1,whsec_${Buffer.alloc(32, 9).toString("base64")}`;

/** A request as Supabase Auth sends it (the shape GoTrue v2.199.0 produced on the local stack). */
export async function hookRequest(
  event: unknown,
  options: { id?: string; at?: number; secret?: string } = {},
): Promise<Request> {
  const body = typeof event === "string" ? event : JSON.stringify(event);
  const id = options.id ?? "msg_1";
  const timestamp = String(Math.floor((options.at ?? Date.now()) / 1000));
  const key = parseWebhookSecret(options.secret ?? SECRET)!;
  const signature = Buffer.from(await signWebhook(key, id, timestamp, body), "base64url");
  return new Request("https://hook.test/functions/v1/send-sms", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature.toString("base64")}`,
    },
    body,
  });
}
