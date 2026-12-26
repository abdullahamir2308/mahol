"use client";

import { Button, useToast } from "@mahol/ui";
import { Check, UserPlus } from "lucide-react";
import type { Locale } from "@mahol/i18n";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { isolateName } from "@/app/p/[id]/_lib/person-name";
import { setFollowAction } from "../actions";

/**
 * Follow / Following. Optimistic: the button flips at once and goes back, with a message, if the
 * database says no (you can only follow people you have shared a plan or a crew with).
 */
export function FollowButton({
  userId,
  name,
  initialFollowing,
}: {
  userId: string;
  name: string;
  initialFollowing: boolean;
}) {
  const t = useTranslations("after.follow");
  const { toast } = useToast();
  // Latin names inside Urdu text: isolated so the full stop stays with the name.
  const who = isolateName(name, useLocale() as Locale);
  const [following, setFollowing] = useState(initialFollowing);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle() {
    const next = !following;
    setFollowing(next);
    setError(null);
    startTransition(async () => {
      try {
        const result = await setFollowAction({ userId, follow: next });
        if (result.status === "error") {
          setFollowing(!next);
          setError(result.code === "not_allowed" ? t("notAllowed") : result.message);
          return;
        }
        toast({
          title: next ? t("toastFollowed", { name: who }) : t("toastUnfollowed", { name: who }),
          tone: "success",
        });
      } catch {
        setFollowing(!next);
        setError(t("notAllowed"));
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant={following ? "secondary" : "primary"}
        onClick={toggle}
        loading={pending}
        aria-pressed={following}
        aria-label={
          following ? t("followingLabel", { name: who }) : t("followLabel", { name: who })
        }
        startIcon={
          following ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <UserPlus aria-hidden="true" className="size-4" />
          )
        }
        data-testid={`follow-${userId}`}
      >
        {following ? t("following") : t("follow")}
      </Button>
      {error ? (
        <p role="alert" className="max-w-56 text-end text-caption font-medium text-accent-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
