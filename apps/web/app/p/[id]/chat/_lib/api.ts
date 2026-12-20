import {
  CHAT_PAGE_SIZE,
  chatBodySchema,
  chatReportSchema,
  classifyChatError,
  compareChatMessages,
  toChatMessage,
  type ChatFailure,
  type ChatMessage,
  type ChatReportReason,
} from "@mahol/core";
import {
  getPublicProfiles,
  hideMessage,
  MaholDbError,
  reportContent,
  type MaholClient,
} from "@mahol/db";

/**
 * Everything the chat asks the database, for any client acting as the signed-in user (the server
 * client on first render, the browser client afterwards). RLS decides what comes back: members and
 * the host only, no hidden messages, nothing from blocked people, nothing after the 14 day window.
 */

const COLUMNS = "id, plan_id, sender_id, kind, body, metadata, hidden_at, created_at";

export interface ChatCursor {
  createdAt: string;
  id: string;
}

export interface ChatPage {
  /** Oldest first. */
  messages: ChatMessage[];
  /** Older messages exist beyond this page. */
  hasMore: boolean;
}

/** PostgREST filter values: `+00:00` becomes `Z` so no `+` has to survive a query string. */
export function cursorTimestamp(value: string): string {
  return value.replace(/\+00(?::?00)?$/, "Z");
}

/** The keyset condition "strictly older than the cursor" for `order by created_at desc, id desc`. */
export function olderThan(cursor: ChatCursor): string {
  const at = cursorTimestamp(cursor.createdAt);
  return `created_at.lt.${at},and(created_at.eq.${at},id.lt.${cursor.id})`;
}

/**
 * One page of history, newest first from the database and returned oldest first. Pass the oldest
 * message you already have as `before` to page upward; without it you get the newest page.
 */
export async function fetchChatPage(
  client: MaholClient,
  planId: string,
  options: { before?: ChatCursor | null; limit?: number } = {},
): Promise<ChatPage> {
  const limit = options.limit ?? CHAT_PAGE_SIZE;
  let query = client
    .from("messages")
    .select(COLUMNS)
    .eq("plan_id", planId)
    .is("hidden_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (options.before) query = query.or(olderThan(options.before));

  const { data, error } = await query;
  if (error)
    throw new MaholDbError("unknown", error.message, error.code ?? null, error.details ?? null);

  const rows = (data ?? []).flatMap((row) => {
    const message = toChatMessage(row);
    return message && !message.hidden ? [message] : [];
  });
  const hasMore = (data ?? []).length > limit;
  return { messages: rows.slice(0, limit).sort(compareChatMessages), hasMore };
}

export type SendResult = { ok: true } | { ok: false; failure: ChatFailure };

/**
 * Inserts one message with the id the client picked. Sending the same id again is safe: the
 * database answers "duplicate key", which means the first attempt did arrive, so that counts as sent.
 */
export async function sendChatMessage(
  client: MaholClient,
  message: { id: string; planId: string; body: string },
): Promise<SendResult> {
  const body = chatBodySchema.safeParse(message.body);
  if (!body.success) return { ok: false, failure: "invalid" };
  try {
    const { error, status } = await client
      .from("messages")
      .insert({ id: message.id, plan_id: message.planId, body: body.data });
    if (!error) return { ok: true };
    const result = classifyChatError({
      code: error.code,
      message: error.message,
      details: error.details,
      status,
    });
    return result === "duplicate" ? { ok: true } : { ok: false, failure: result };
  } catch (error) {
    // fetch() itself threw (no connection, aborted).
    const result = classifyChatError({ message: String(error), status: 0 });
    return result === "duplicate" ? { ok: true } : { ok: false, failure: result };
  }
}

/** "Ali R." from a public profile, or null when the profile isn't visible to this viewer. */
export function displayName(
  profile: { first_name: string | null; last_initial: string | null } | undefined,
): string | null {
  const first = profile?.first_name?.trim();
  if (!first) return null;
  const initial = profile?.last_initial?.trim();
  return initial ? `${first} ${initial}.` : first;
}

/** Names for people the viewer may see; anyone else is simply absent. */
export async function fetchChatNames(
  client: MaholClient,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  const profiles = await getPublicProfiles(client, userIds);
  for (const [id, profile] of profiles) {
    const name = displayName(profile);
    if (name) names.set(id, name);
  }
  return names;
}

export type ReportFailure = "rate_limited" | "target_not_found" | "network" | "unknown";
export type ReportResult = { ok: true } | { ok: false; failure: ReportFailure };

/** `report_content` for one message. The database allows one open report per person and message. */
export async function reportChatMessage(
  client: MaholClient,
  input: { messageId: string; reason: ChatReportReason; details?: string },
): Promise<ReportResult> {
  const parsed = chatReportSchema.safeParse(input);
  if (!parsed.success) return { ok: false, failure: "unknown" };
  try {
    await reportContent(
      client,
      { type: "message", id: parsed.data.messageId },
      parsed.data.reason,
      parsed.data.details,
    );
    return { ok: true };
  } catch (error) {
    if (error instanceof MaholDbError) {
      if (error.code === "rate_limited") return { ok: false, failure: "rate_limited" };
      if (error.code === "target_not_found") return { ok: false, failure: "target_not_found" };
      if (classifyChatError({ message: error.message, code: error.sqlState }) === "network") {
        return { ok: false, failure: "network" };
      }
      return { ok: false, failure: "unknown" };
    }
    return {
      ok: false,
      failure:
        classifyChatError({ message: String(error), status: 0 }) === "network"
          ? "network"
          : "unknown",
    };
  }
}

/** Moderators only (the RPC checks): hides a message for everyone. */
export async function hideChatMessage(client: MaholClient, messageId: string): Promise<boolean> {
  try {
    await hideMessage(client, messageId, true);
    return true;
  } catch {
    return false;
  }
}
