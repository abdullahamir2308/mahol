import type { MaholClient } from "@mahol/db";

type RealtimeChannel = ReturnType<MaholClient["channel"]>;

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
  /**
   * Rows arrive from now on. This comes AFTER "SUBSCRIBED", which only means the channel was joined: Realtime
   * then starts reading the database for it, and rows written in between (seconds, on a cold server) are not
   * delivered. Read the newest page again when this comes.
   */
  onReady(): void;
}

/**
 * Subscribes to the messages of one plan. `seq` makes the topic unique per attempt.
 *
 * The person's access token must reach Realtime BEFORE the channel joins. Joined without it the
 * subscription runs as `anon`, which cannot see the table's columns, and Realtime answers "invalid
 * column for filter plan_id": the socket looks connected but no row ever arrives. supabase-js hands
 * the token over asynchronously, so wait for it here instead of racing it.
 */
export function subscribeToChat(
  client: MaholClient,
  planId: string,
  seq: number,
  handlers: RealtimeHandlers,
): RealtimeSubscription {
  let channel: RealtimeChannel | null = null;
  let closed = false;

  const join = () => {
    if (closed) return;
    channel = client
      .channel(`plan-chat:${planId}:${seq}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages", filter: `plan_id=eq.${planId}` },
        (payload) => handlers.onRow(payload.new),
      )
      .on("system", {}, (event: { extension?: string; status?: string }) => {
        if (event.extension === "postgres_changes" && event.status === "ok") handlers.onReady();
      })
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
  };

  // No session (or a failed token read) still joins: Realtime then refuses it and the controller
  // backs off and retries, instead of this subscription hanging silently.
  client.realtime.setAuth().then(join, join);

  return {
    close() {
      closed = true;
      if (channel) void client.removeChannel(channel);
    },
  };
}
