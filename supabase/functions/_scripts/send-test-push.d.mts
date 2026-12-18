import type { PushOutcome, PushTarget, SendOptions, VapidKeys } from "../_shared/webpush.ts";

export function main(
  argv: string[],
  env?: Record<string, string | undefined>,
  deps?: {
    send?: (target: PushTarget, payload: string, vapid: VapidKeys, options?: SendOptions) => Promise<PushOutcome>;
    allow?: (endpoint: string) => boolean;
  },
): Promise<number>;
