"use client";

import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { linkedAccountsAction, type LinkedAccountView } from "../users/actions";
import { FormError } from "./form-error";

/**
 * Shown when a moderator chooses "Ban": the other live accounts on the same mailbox, each with a box to
 * ban it too. Nothing is ticked beforehand, because two people can share a mailbox. The address is partly
 * hidden, as in the people search.
 */
export function LinkedAccounts({
  userId,
  selected,
  onChange,
}: {
  userId: string;
  selected: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations("admin.linkedAccounts");
  const ts = useTranslations("admin.statuses");
  const tc = useTranslations("admin.common");
  const format = useFormatter();
  const [accounts, setAccounts] = useState<LinkedAccountView[] | "loading" | "failed">("loading");

  useEffect(() => {
    let current = true;
    linkedAccountsAction({ userId })
      .then((result) => {
        if (current) setAccounts(result.ok ? result.accounts : "failed");
      })
      .catch(() => {
        if (current) setAccounts("failed");
      });
    return () => {
      current = false;
    };
  }, [userId]);

  if (accounts === "loading")
    return (
      <p role="status" className="text-meta text-muted">
        {t("loading")}
      </p>
    );
  if (accounts === "failed") return <FormError>{t("failed")}</FormError>;
  if (accounts.length === 0)
    return (
      <p role="status" className="text-meta text-muted" data-testid="linked-none">
        {t("none")}
      </p>
    );

  return (
    <fieldset className="flex flex-col gap-2" data-testid="linked-accounts">
      <legend className="text-body font-medium">{t("title")}</legend>
      <p className="text-meta text-muted">{t("hint")}</p>
      {accounts.map((account) => (
        <label
          key={account.id}
          className="flex min-h-11 items-start gap-3 rounded-card border border-line bg-surface p-3"
          data-testid="linked-account"
          data-user-id={account.id}
        >
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0 accent-ink"
            checked={selected.includes(account.id)}
            disabled={!account.canBan}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...selected, account.id]
                  : selected.filter((id) => id !== account.id),
              )
            }
          />
          <span className="flex min-w-0 flex-col">
            <span className="text-body">
              {withBdiName((name) => t("banToo", { name }), account.name ?? tc("unknownPerson"))}
            </span>
            <span className="text-meta text-muted">
              {ts(account.status)}
              {" · "}
              {t("joined", {
                date: format.dateTime(new Date(account.joinedAt), { dateStyle: "medium" }),
              })}
              {account.emailHint ? (
                <>
                  {" · "}
                  <bdi dir="ltr">{account.emailHint}</bdi>
                </>
              ) : null}
            </span>
            {!account.canBan && account.status !== "banned" ? (
              <span className="text-meta text-muted">{t("cannotBan")}</span>
            ) : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
