"use client";

import { TextareaField } from "@/app/(shell)/create/_components/textarea-field";
import { EMAIL_INVITES_MAX, splitEmails } from "@mahol/core";
import type { EmailInviteResult } from "@mahol/db";
import { Button } from "@mahol/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { FormError } from "../../_components/form-error";
import { addEmailInvitesAction } from "../actions";

interface Outcome {
  added: number;
  already: number;
  problems: { email: string; result: "invalid" | "not_accepted" }[];
}

function outcomeOf(emails: string[], results: EmailInviteResult[]): Outcome {
  return {
    added: results.filter((r) => r === "added").length,
    already: results.filter((r) => r === "already_invited").length,
    problems: results.flatMap((result, i) =>
      result === "invalid" || result === "not_accepted" ? [{ email: emails[i]!, result }] : [],
    ),
  };
}

/** Paste one or more addresses. Afterwards only the ones with a problem stay in the field, to be fixed. */
export function AddInvitesForm() {
  const t = useTranslations("admin.invites.add");
  const te = useTranslations("admin.errors");
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pending, startTransition] = useTransition();
  const emails = splitEmails(text);
  const tooMany = emails.length > EMAIL_INVITES_MAX;

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setOutcome(null);
    if (emails.length === 0 || tooMany) return;
    startTransition(async () => {
      let result;
      try {
        result = await addEmailInvitesAction({ emails });
      } catch {
        setError(te("network"));
        return;
      }
      if (!result.ok) {
        setError(te(result.code));
        return;
      }
      const done = outcomeOf(emails, result.results);
      setOutcome(done);
      setText(done.problems.map((p) => p.email).join("\n"));
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-4">
      <TextareaField
        name="emails"
        label={t("label")}
        hint={t("hint", { max: EMAIL_INVITES_MAX })}
        dir="ltr"
        rows={5}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={text}
        error={tooMany ? t("tooMany", { count: emails.length, max: EMAIL_INVITES_MAX }) : undefined}
        onChange={(event) => setText(event.target.value)}
      />
      <div role="status" className="flex flex-col gap-1 empty:hidden" data-testid="invite-outcome">
        {outcome ? (
          <>
            <p className="text-body">
              {t("outcome", { added: outcome.added, already: outcome.already })}
            </p>
            {outcome.problems.length > 0 ? (
              <ul className="flex flex-col gap-1 text-meta">
                {outcome.problems.map(({ email, result }) => (
                  <li key={email}>
                    <bdi dir="ltr" className="break-all">
                      {email}
                    </bdi>
                    {": "}
                    {t(`problems.${result}`)}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <div>
        <Button type="submit" loading={pending} disabled={emails.length === 0 || tooMany}>
          {t("submit", { count: emails.length })}
        </Button>
      </div>
    </form>
  );
}
