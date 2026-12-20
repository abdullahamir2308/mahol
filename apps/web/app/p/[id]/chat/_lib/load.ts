import {
  chatAccess,
  type ChatBlockedReason,
  type ChatMessage,
  type MembershipStatus,
  type PlanLifecycleStatus,
} from "@mahol/core";
import { MaholDbError, type MaholClient } from "@mahol/db";
import { displayName, fetchChatNames, fetchChatPage } from "./api";

export interface ChatViewer {
  id: string;
  /** "Ali R.", for the sender line on your own pending messages. */
  name: string;
  /** Moderators and admins may hide messages (the database checks again). */
  isModerator: boolean;
}

export type ChatPageData =
  /** Missing, a draft, or hidden by the audience rules (all look the same on purpose). */
  | { kind: "unavailable" }
  | { kind: "blocked"; reason: ChatBlockedReason }
  | { kind: "closed"; closedAt: string }
  | {
      kind: "chat";
      plan: { id: string; title: string; status: PlanLifecycleStatus };
      viewer: ChatViewer;
      /** Cancelled plans can be read but not written to. */
      readOnly: "cancelled" | null;
      /** The newest page, oldest first. */
      messages: ChatMessage[];
      hasMore: boolean;
      /** Names of everyone mentioned on that page that this viewer is allowed to see. */
      names: Record<string, string>;
    };

export interface ChatLoadProfile {
  first_name: string | null;
  last_initial: string | null;
  role: string;
}

/**
 * Everything the chat page needs for a signed-in viewer, with their own session (RLS applies):
 * the plan (hidden plans come back empty), the viewer's membership, and for people who may chat the
 * newest page of messages plus the names on it.
 */
export async function loadChatPage(
  client: MaholClient,
  viewer: { id: string; profile: ChatLoadProfile },
  planId: string,
  now: Date | number = Date.now(),
): Promise<ChatPageData> {
  const { data: plan, error } = await client
    .from("plans")
    .select("id, title, status, starts_at, ends_at, host_id")
    .eq("id", planId)
    .maybeSingle();
  if (error)
    throw new MaholDbError("unknown", error.message, error.code ?? null, error.details ?? null);
  if (!plan) return { kind: "unavailable" };

  const isHost = plan.host_id === viewer.id;
  let membership: MembershipStatus | null = null;
  if (!isHost) {
    const { data: row, error: memberError } = await client
      .from("plan_members")
      .select("status")
      .eq("plan_id", planId)
      .eq("user_id", viewer.id)
      .maybeSingle();
    if (memberError) {
      throw new MaholDbError(
        "unknown",
        memberError.message,
        memberError.code ?? null,
        memberError.details ?? null,
      );
    }
    membership = (row?.status as MembershipStatus | undefined) ?? null;
  }

  const access = chatAccess({
    status: plan.status,
    startsAt: plan.starts_at,
    endsAt: plan.ends_at,
    isHost,
    membership,
    now,
  });
  if (access.kind === "unavailable") return { kind: "unavailable" };
  if (access.kind === "blocked") return { kind: "blocked", reason: access.reason };
  if (access.kind === "closed") return { kind: "closed", closedAt: access.closedAt };

  const page = await fetchChatPage(client, planId);
  const people = new Set<string>();
  for (const message of page.messages) {
    if (message.senderId && message.senderId !== viewer.id) people.add(message.senderId);
    if (message.subjectId && message.subjectId !== viewer.id) people.add(message.subjectId);
  }
  const names = await fetchChatNames(client, [...people]);
  const self = displayName(viewer.profile) ?? "";

  return {
    kind: "chat",
    plan: { id: plan.id, title: plan.title, status: plan.status },
    viewer: {
      id: viewer.id,
      name: self,
      isModerator: viewer.profile.role === "moderator" || viewer.profile.role === "admin",
    },
    readOnly: access.kind === "read_only" ? access.reason : null,
    messages: page.messages,
    hasMore: page.hasMore,
    names: Object.fromEntries(names),
  };
}
