"use client";

import { unblockUserAction } from "@/components/safety/actions";
import { Avatar, Button, Dialog, useToast } from "@mahol/ui";
import { UserX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { BlockedListItem } from "../_lib/blocked";

/**
 * S14 blocked people, each with Unblock (confirmed). Names come from `list_my_blocks()` (first
 * name + last initial); when the privacy rules hide one (hide_from_men, banned or deleted
 * accounts) the row says "Blocked person" and can still be unblocked.
 */
export function BlockedList({ people }: { people: BlockedListItem[] }) {
  const t = useTranslations("safety.blocked");
  const { toast } = useToast();
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function unblock() {
    if (!target) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await unblockUserAction({ userId: target });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setTarget(null);
        toast({ title: t("unblocked"), tone: "success" });
        router.refresh();
      } catch {
        setError(t("errors.generic"));
      }
    });
  }

  if (people.length === 0) return <p className="text-body text-muted">{t("empty")}</p>;

  return (
    <>
      <ul className="flex flex-col divide-y divide-line" data-testid="blocked-list">
        {people.map((person) => (
          <li key={person.userId} className="flex items-center gap-3 py-3">
            {person.name ? (
              <Avatar person={{ name: person.name }} />
            ) : (
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-sand"
              >
                <UserX className="size-5 text-muted" />
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body font-medium text-ink">
                <bdi>{person.name ?? t("person")}</bdi>
              </span>
              <span className="text-meta text-muted">{person.since}</span>
            </div>
            <Button variant="secondary" onClick={() => setTarget(person.userId)}>
              {t("unblock")}
            </Button>
          </li>
        ))}
      </ul>
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (pending) return;
          if (!open) {
            setTarget(null);
            setError(null);
          }
        }}
        title={t("unblockTitle")}
        description={t("unblockDescription")}
        dismissible={!pending}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)} disabled={pending}>
              {t("cancel")}
            </Button>
            <Button onClick={unblock} loading={pending}>
              {t("unblockConfirm")}
            </Button>
          </>
        }
      >
        {error ? (
          <p role="alert" className="text-sm font-medium text-accent-text">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
