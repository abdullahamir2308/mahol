import type { MaholClient } from "@mahol/db";

/**
 * The one place the chat touches Supabase Realtime. `postgres_changes` on `messages` is filtered by
 * plan and, because Realtime applies the table's RLS policy per subscriber, a person only ever
 * receives rows they may read: members and the host of that plan, never hidden messages, never
 * messages from people they have blocked or who blocked them.
 */

export type RealtimeStatus = "SUBSCRIBED" | "CHANNEL_ERROR" | "TIMED_OUT" | "CLOSED";

export interface RealtimeSubscription {
  close(): void;
}

export interface RealtimeHandlers {
  /** A `messages` row (insert or update); validate it before use. */
  onRow(row: unknown): void;
  onStatus(status: RealtimeStatus): void;
}

/** Subscribes to the messages of one plan. `seq` makes the topic unique per attempt. */
export function subscribeToChat(
  client: MaholClient,
  planId: string,
  seq: number,
  handlers: RealtimeHandlers,
): RealtimeSubscription {
  const channel = client
    .channel(`plan-chat:${planId}:${seq}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "messages", filter: `plan_id=eq.${planId}` },
      (payload) => handlers.onRow(payload.new),
    )
    .subscribe((status) => {
      if (
        status === "SUBSCRIBED" ||
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        handlers.onStatus(status);
      }
    });
  return {
    close() {
      void client.removeChannel(channel);
    },
  };
}
