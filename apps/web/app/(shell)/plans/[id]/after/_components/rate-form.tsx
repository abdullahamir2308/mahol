"use client";

import { RATING_COMMENT_MAX } from "@mahol/core";
import { Button, cn, useToast } from "@mahol/ui";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { ratePlanAction } from "../actions";

/** 1 to 5 stars (native radio buttons, so the arrow keys work) and an optional comment. */
export function RateForm({
  planId,
  initial,
}: {
  planId: string;
  initial: { score: number; comment: string | null } | null;
}) {
  const t = useTranslations("after.rate");
  const router = useRouter();
  const { toast } = useToast();
  const name = useId();
  const [score, setScore] = useState<number | null>(initial?.score ?? null);
  const [comment, setComment] = useState(initial?.comment ?? "");
  const [error, setError] = useState<string | null>(null);
  const [hasRating, setHasRating] = useState(initial !== null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (score === null) {
      setError(t("pickScore"));
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await ratePlanAction({ planId, score, comment });
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setHasRating(true);
        toast({ title: t("saved"), tone: "success" });
        router.refresh();
      } catch {
        setError(t("pickScore"));
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-body font-semibold text-ink">{t("scoreLabel")}</legend>
        <div className="flex items-center gap-1" data-testid="rating-stars">
          {[1, 2, 3, 4, 5].map((value) => {
            const filled = score !== null && value <= score;
            return (
              <label
                key={value}
                className="relative flex size-11 cursor-pointer items-center justify-center rounded-pill has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
              >
                <input
                  type="radio"
                  name={`${name}-score`}
                  value={value}
                  checked={score === value}
                  onChange={() => setScore(value)}
                  className="peer sr-only"
                  aria-label={t("star", { score: value })}
                  data-testid={`star-${value}`}
                />
                <Star
                  aria-hidden="true"
                  className={cn("size-8", filled ? "fill-ink text-ink" : "text-muted")}
                  strokeWidth={1.75}
                />
              </label>
            );
          })}
        </div>
        {hasRating && score !== null ? (
          <p className="text-meta text-muted" data-testid="your-rating">
            {t("yours", { score })}
          </p>
        ) : null}
      </fieldset>
      <TextareaField
        label={t("commentLabel")}
        hint={t("commentHint")}
        optional
        rows={3}
        maxLength={RATING_COMMENT_MAX}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        data-testid="rating-comment"
      />
      {error ? (
        <p role="alert" className="text-meta font-medium text-accent-text">
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={pending} className="self-start" data-testid="send-rating">
        {pending ? t("sending") : hasRating ? t("update") : t("submit")}
      </Button>
    </form>
  );
}
