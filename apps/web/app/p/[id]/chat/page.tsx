import { requireOnboardedUser } from "@/lib/auth";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ChatBlocked, ChatClosed } from "./_components/chat-locked";
import { ChatRoom } from "./_components/chat-room";
import { loadChatPage } from "./_lib/load";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("chat");
  // A members-only page: never indexed, and the title doesn't reveal the plan.
  return { title: t("title"), robots: { index: false, follow: false } };
}

/**
 * S10 plan chat (/p/<id>/chat). `/p/*` is public at the proxy (the plan page is shareable), so this
 * page does its own sign-in check. What a person may see is decided by the database (RLS on plans,
 * plan_members and messages): a plan they can't see, such as a women-only plan for a man, answers
 * exactly like a plan that doesn't exist.
 */
export default async function PlanChatPage({ params }: Params) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();

  const { user, profile } = await requireOnboardedUser(`/p/${id}/chat`);
  await enforceAccountGate();
  const supabase = await createSupabaseServerClient();
  const data = await loadChatPage(supabase, { id: user.id, profile }, id);

  switch (data.kind) {
    case "unavailable":
      notFound();
    case "blocked":
      return <ChatBlocked planId={id} reason={data.reason} />;
    case "closed":
      return <ChatClosed planId={id} closedAt={data.closedAt} />;
    case "chat":
      return (
        <ChatRoom
          planId={id}
          planTitle={data.plan.title}
          viewerId={data.viewer.id}
          isModerator={data.viewer.isModerator}
          readOnly={data.readOnly}
          messages={data.messages}
          hasMore={data.hasMore}
          names={data.names}
        />
      );
  }
}
