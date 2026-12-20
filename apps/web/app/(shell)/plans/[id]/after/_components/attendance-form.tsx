"use client";

import { Button, cn, useToast } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { markAttendanceAction } from "../actions";
import type { AfterAttendee } from "../_lib/load";

type Mark = boolean | null;

function Segment({
  pressed,
  onClick,
  children,
  testId,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "min-h-11 min-w-20 px-3 text-meta font-semibold transition-colors",
        pressed ? "bg-ink text-canvas" : "bg-surface text-ink hover:bg-sand",
      )}
    >
      {children}
    </button>
  );
}

/**
 * S12, the host's "Who came?": every approved member gets Came / Didn't come. Nothing is saved until
 * the host taps Save, and only people whose mark changed are sent.
 */
export function AttendanceForm({
  planId,
  attendees,
}: {
  planId: string;
  attendees: readonly AfterAttendee[];
}) {
  const t = useTranslations("after.attendance");
  const router = useRouter();
  const { toast } = useToast();
  const ids = useId();
  const [saved, setSaved] = useState<Record<string, Mark>>(() =>
    Object.fromEntries(attendees.map((a) => [a.userId, a.attended])),
  );
  const [marks, setMarks] = useState<Record<string, Mark>>(saved);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (attendees.length === 0) {
    return <p className="text-body text-muted">{t("empty")}</p>;
  }

  const values = attendees.map((a) => marks[a.userId] ?? null);
  const came = values.filter((v) => v === true).length;
  const missed = values.filter((v) => v === false).length;
  const open = values.length - came - missed;
  const changed = attendees.filter((a) => (marks[a.userId] ?? null) !== (saved[a.userId] ?? null));

  function set(userId: string, value: boolean) {
    setMarks((all) => ({ ...all, [userId]: all[userId] === value ? null : value }));
  }

  function save() {
    // The database cannot clear a mark, so an undone mark has nothing to send.
    const toSend = changed.filter((a) => marks[a.userId] !== null);
    if (toSend.length === 0) {
      setError(t("nothingToSave"));
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await markAttendanceAction({
          planId,
          attendedIds: toSend.filter((a) => marks[a.userId] === true).map((a) => a.userId),
          noShowIds: toSend.filter((a) => marks[a.userId] === false).map((a) => a.userId),
        });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setSaved(marks);
        toast({ title: t("saved"), tone: "success" });
        router.refresh();
      } catch {
        setError(t("nothingToSave"));
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-meta text-muted" data-testid="attendance-summary" aria-live="polite">
          {t("summary", { came, missed, open })}
        </p>
        <Button
          variant="secondary"
          onClick={() => setMarks(Object.fromEntries(attendees.map((a) => [a.userId, true])))}
          data-testid="mark-all-came"
        >
          {t("markAllCame")}
        </Button>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
        {attendees.map((attendee) => {
          const mark = marks[attendee.userId] ?? null;
          const name = attendee.name ?? t("private");
          return (
            <li
              key={attendee.userId}
              data-testid="attendee"
              className="flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <span
                id={`${ids}-${attendee.userId}`}
                className="min-w-0 text-body font-semibold text-ink break-words"
              >
                {name}
              </span>
              <span
                role="group"
                aria-labelledby={`${ids}-${attendee.userId}`}
                className="inline-flex shrink-0 divide-x divide-line overflow-hidden rounded-pill border border-line rtl:divide-x-reverse"
              >
                <Segment
                  pressed={mark === true}
                  onClick={() => set(attendee.userId, true)}
                  testId={`came-${attendee.userId}`}
                >
                  {t("came")}
                </Segment>
                <Segment
                  pressed={mark === false}
                  onClick={() => set(attendee.userId, false)}
                  testId={`noshow-${attendee.userId}`}
                >
                  {t("noShow")}
                </Segment>
              </span>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-meta font-medium text-accent-text">
          {error}
        </p>
      ) : null}
      <Button
        onClick={save}
        loading={pending}
        disabled={changed.length === 0}
        data-testid="save-attendance"
        className="self-start"
      >
        {pending ? t("saving") : t("save")}
      </Button>
    </div>
  );
}
