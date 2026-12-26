import { requireAdminSection } from "@/lib/admin/access";
import { personName } from "@/lib/admin/format";
import { searchUsers } from "@/lib/admin/rpc";
import {
  ACCOUNT_STATUSES,
  canActOnAccount,
  canAssignRoles,
  USER_ROLES,
  userSearchSchema,
} from "@mahol/core";
import { Badge, EmptyState } from "@mahol/ui";
import { BadgeCheck } from "lucide-react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { SearchForm } from "../_components/search-form";
import { Card } from "../_components/card";
import { contactInfo } from "@/app/(auth)/account-status/_lib/contact";
import type { Locale } from "@mahol/i18n";
import { UserActions } from "./_components/user-actions";
import { findPeopleByEmailAction } from "./actions";

/** People search: by name, e-mail address, the last 4 digits of the phone, or an id; filter by role and status. */
export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminSection("users");
  const raw = await searchParams;
  const search = userSearchSchema.parse({
    q: typeof raw.q === "string" ? raw.q : undefined,
    ids: typeof raw.ids === "string" ? raw.ids : undefined,
    role: typeof raw.role === "string" && raw.role !== "" ? raw.role : undefined,
    status: typeof raw.status === "string" && raw.status !== "" ? raw.status : undefined,
  });
  const [t, ta, tc, format, locale, rows] = await Promise.all([
    getTranslations("admin.users"),
    getTranslations("admin"),
    getTranslations("admin.common"),
    getFormatter(),
    getLocale(),
    searchUsers(ctx.client, {
      limit: 50,
      ...(search.q ? { query: search.q } : {}),
      ...(search.ids ? { ids: search.ids } : {}),
      ...(search.role ? { role: search.role } : {}),
      ...(search.status ? { status: search.status } : {}),
    }),
  ]);

  const contact = contactInfo(locale as Locale);

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-title">{t("title")}</h1>
      <SearchForm
        action="/admin/users"
        submitLabel={tc("search")}
        resetLabel={tc("reset")}
        findByEmail={findPeopleByEmailAction}
        emailEmpty={t("emailEmpty")}
        fields={[
          {
            kind: "text",
            name: "q",
            label: t("searchLabel"),
            value: search.q ?? "",
            hint: t("hint"),
            maxLength: 254,
          },
          {
            kind: "select",
            name: "role",
            label: t("roleLabel"),
            value: search.role ?? "",
            placeholder: t("anyRole"),
            options: USER_ROLES.map((value) => ({ value, label: ta(`roles.${value}`) })),
          },
          {
            kind: "select",
            name: "status",
            label: t("statusLabel"),
            value: search.status ?? "",
            placeholder: t("anyStatus"),
            options: ACCOUNT_STATUSES.map((value) => ({ value, label: ta(`statuses.${value}`) })),
          },
        ]}
      />
      <p className="text-meta text-muted" role="status">
        {t("results", { count: rows.length })}
      </p>
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} headingLevel={2} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="user-list">
          {rows.map((row) => {
            const name = personName(row) ?? tc("unknownPerson");
            const isSelf = row.id === ctx.user.id;
            const deleted = row.deleted_at !== null;
            const canStatus = !isSelf && !deleted && canActOnAccount(ctx.role, row.role);
            const canRole = !isSelf && !deleted && canAssignRoles(ctx.role) && row.role !== "admin";
            const staffBlocked = !isSelf && !deleted && !canStatus && row.role !== "user";
            return (
              <li key={row.id}>
                <Card data-testid="user-row" data-user-id={row.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-card-title">
                      <bdi>{name}</bdi>
                    </p>
                    <Badge tone="neutral">{ta(`roles.${row.role}`)}</Badge>
                    <Badge tone={row.status === "active" ? "outline" : "accent"}>
                      {ta(`statuses.${row.status}`)}
                    </Badge>
                    {row.is_verified_host ? (
                      <Badge tone="outline" icon={<BadgeCheck className="size-4" />}>
                        {t("verifiedHost")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-meta text-muted">
                    {row.phone_last4 ? (
                      <span>{t("phoneEnding", { last4: row.phone_last4 })}</span>
                    ) : null}
                    {row.phone_last4 ? " · " : null}
                    {row.email_hint ? (
                      <>
                        <bdi dir="ltr">{row.email_hint}</bdi>
                        {" · "}
                      </>
                    ) : null}
                    {t("joined", {
                      date: format.dateTime(new Date(row.created_at), { dateStyle: "medium" }),
                    })}
                    {deleted ? ` · ${t("deleted")}` : null}
                  </p>
                  <p className="text-caption text-muted" dir="ltr">
                    {row.id}
                  </p>
                  {canStatus || canRole ? (
                    <UserActions
                      userId={row.id}
                      name={name}
                      status={row.status}
                      role={row.role}
                      canChangeStatus={canStatus}
                      canChangeRole={canRole}
                      contact={contact}
                    />
                  ) : staffBlocked ? (
                    <p className="text-meta text-muted">{t("staffNeedsAdmin")}</p>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
