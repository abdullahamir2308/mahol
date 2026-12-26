import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { requireAdminSection } from "@/lib/admin/access";
import { AUDIT_GROUPS, type AuditGroup } from "@/lib/admin/constants";
import { shortId } from "@/lib/admin/format";
import { loadAuditLog } from "@/lib/admin/queries";
import { buttonClassName, EmptyState } from "@mahol/ui";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { uuidSchema } from "@mahol/core";
import { z } from "zod";
import { Card } from "../_components/card";
import { FilterLinks } from "../_components/filter-links";

const searchSchema = z.object({
  group: z.enum(AUDIT_GROUPS).optional().catch(undefined),
  before: z.iso.datetime({ offset: true }).optional().catch(undefined),
  beforeId: uuidSchema.optional().catch(undefined),
});

function hrefFor(
  group: AuditGroup | undefined,
  cursor?: { createdAt: string; id: string },
): string {
  const params = new URLSearchParams();
  if (group) params.set("group", group);
  if (cursor) {
    params.set("before", cursor.createdAt);
    params.set("beforeId", cursor.id);
  }
  const query = params.toString();
  return query ? `/admin/audit?${query}` : "/admin/audit";
}

/** Metadata values worth showing as text. Nested values are shown as JSON, never interpreted. */
function metadataLine(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata);
  if (entries.length === 0) return "";
  return entries
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" · ");
}

/** The audit log, newest first. Append-only: the page only reads. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminSection("audit");
  const raw = await searchParams;
  const { group, before, beforeId } = searchSchema.parse({
    group: typeof raw.group === "string" ? raw.group : undefined,
    before: typeof raw.before === "string" ? raw.before : undefined,
    beforeId: typeof raw.beforeId === "string" ? raw.beforeId : undefined,
  });
  const [t, tc, ta, format, { items, hasMore }] = await Promise.all([
    getTranslations("admin.audit"),
    getTranslations("admin.common"),
    getTranslations("admin"),
    getFormatter(),
    loadAuditLog(ctx.client, {
      ...(group ? { group } : {}),
      ...(before && beforeId ? { before: { createdAt: before, id: beforeId } } : {}),
    }),
  ]);
  const last = items.at(-1);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </div>
      <FilterLinks
        label={t("groupLabel")}
        items={[
          { key: "all", href: "/admin/audit", label: tc("all"), active: group === undefined },
          ...AUDIT_GROUPS.map((value) => ({
            key: value,
            href: hrefFor(value),
            label: t(`groups.${value}`),
            active: value === group,
          })),
        ]}
      />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} headingLevel={2} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="audit-list">
          {items.map((entry) => {
            const details = metadataLine(entry.metadata);
            return (
              <li key={entry.id}>
                <Card data-testid="audit-row" data-action={entry.action}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-card-title break-all" dir="ltr">
                      {entry.action}
                    </p>
                    <time dateTime={entry.createdAt} className="text-meta text-muted">
                      {format.dateTime(new Date(entry.createdAt), {
                        dateStyle: "medium",
                        timeStyle: "medium",
                      })}
                    </time>
                  </div>
                  <p className="text-meta text-muted">
                    {withBdiName((name) => t("by", { name }), entry.actor?.name ?? tc("system"))}
                    {" · "}
                    {entry.targetId ? (
                      <span dir="ltr">{`${entry.targetType} ${shortId(entry.targetId)}`}</span>
                    ) : (
                      t("noTarget")
                    )}
                  </p>
                  {entry.actor ? (
                    <p className="text-caption text-muted">{ta(`roles.${entry.actor.role}`)}</p>
                  ) : null}
                  {details ? (
                    <p className="text-meta break-words" dir="ltr">
                      {details}
                    </p>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && last ? (
        <Link
          href={hrefFor(group, { createdAt: last.createdAt, id: last.id })}
          className={buttonClassName({ variant: "secondary", className: "self-start" })}
        >
          {tc("showOlder")}
        </Link>
      ) : null}
    </div>
  );
}
