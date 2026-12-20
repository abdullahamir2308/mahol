"use client";

import { unblockUserAction } from "@/components/safety/actions";
import { Button, Dialog, useToast } from "@mahol/ui";
import { UserX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export interface BlockedPerson {
  userId: string;
  /** Already formatted ("Blocked on 20 Dec 2026"). */
  since: string;
}

/**
 * S14 blocked people, each with Unblock (confirmed). Names aren't shown: get_public_profiles hides
 * blocked people from both sides, so the list identifies rows by date (follow-up: a definer
 * `list_my_blocks()` that returns the first name to the blocker).
 */
export function BlockedList({ people }: { people: BlockedPerson[] }) {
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
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-sand"
            >
              <UserX className="size-5 text-muted" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-medium text-ink">{t("person")}</span>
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
