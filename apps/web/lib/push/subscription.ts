import { z } from "zod";
import { isAllowedPushEndpoint } from "./endpoints";

/** Body of POST /api/push/subscription: what PushSubscription.toJSON() produces. */
export const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine(isAllowedPushEndpoint, "endpoint is not a known push service"),
  keys: z.object({
    // 65-byte uncompressed P-256 point and 16-byte auth secret, unpadded base64url.
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

/** Body of DELETE /api/push/subscription. */
export const pushUnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });

/** Most devices one account keeps; the oldest are dropped beyond this. */
export const MAX_SUBSCRIPTIONS_PER_USER = 10;
