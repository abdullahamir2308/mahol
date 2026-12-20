"use client";

import { Button, buttonClassName, Dialog } from "@mahol/ui";
import { UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Input } from "@mahol/ui";
import { createCrewAction } from "../actions";

/** "Play again with this group?": starts a crew from this plan, or opens the one that already exists. */
export function CrewCard({
  planId,
  planTitle,
  crew,
}: {
  planId: string;
  planTitle: string;
  crew: { id: string; name: string } | null;
}) {
  const t = useTranslations("after.crew");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function create() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await createCrewAction({ planId, name });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        router.push(`/crews/${result.crewId}`);
      } catch {
        setError(t("notEligible"));
      }
    });
  }

  return (
    <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sand text-ink"
        >
          <UsersRound className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-body font-semibold text-ink">
            {crew ? t("openTitle") : t("title")}
          </p>
          <p className="text-meta text-muted">{crew ? t("openDescription") : t("description")}</p>
        </div>
      </div>
      {crew ? (
        <Link
          href={`/crews/${crew.id}`}
          className={buttonClassName({ className: "self-start" })}
          data-testid="open-crew"
        >
          {t("open")}
        </Link>
      ) : (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (pending) return;
            setOpen(next);
            if (!next) setError(null);
          }}
          trigger={
            <Button className="self-start" data-testid="create-crew">
              {t("create")}
            </Button>
          }
          title={t("dialogTitle")}
          description={t("description")}
          dismissible={!pending}
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
                {t("cancel")}
              </Button>
              <Button onClick={create} loading={pending} data-testid="confirm-create-crew">
                {pending ? t("creating") : t("confirm")}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <Input
              label={t("nameLabel")}
              hint={t("nameHint")}
              optional
              maxLength={60}
              placeholder={planTitle}
              value={name}
              onChange={(event) => setName(event.target.value)}
              data-testid="crew-name"
            />
            {error ? (
              <p role="alert" className="text-sm font-medium text-accent-text">
                {error}
              </p>
            ) : null}
          </div>
        </Dialog>
      )}
    </div>
  );
}
