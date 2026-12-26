import { requireAdminSection } from "@/lib/admin/access";
import { loadPeople } from "@/lib/admin/queries";
import { uuidSchema } from "@mahol/core";
import { adminListEmailInvites } from "@mahol/db";
import { buttonClassName, EmptyState } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { Card } from "../_components/card";
import { AddInvitesForm } from "./_components/add-invites-form";
import { FindInvite } from "./_components/find-invite";
import { InviteRow } from "./_components/invite-row";

const PAGE_SIZE = 50;
const cursorSchema = z
  .object({ before: z.iso.datetime({ offset: true }), id: uuidSchema })
  .nullable()
  .catch(null);

/** Invites by e-mail address (admins only): add, find, list and remove. Addresses are partly hidden. */
export default async function InvitesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminSection("invites");
  const raw = await searchParams;
  const cursor = cursorSchema.parse({ before: raw.before, id: raw.id });
  const [t, tc, found] = await Promise.all([
    getTranslations("admin.invites"),
    getTranslations("admin.common"),
    adminListEmailInvites(ctx.client, {
      limit: PAGE_SIZE + 1,
      before: cursor ? { created_at: cursor.before, id: cursor.id } : null,
    }),
  ]);
  const rows = found.slice(0, PAGE_SIZE);
  const last = found.length > PAGE_SIZE ? rows.at(-1) : undefined;
  const people = await loadPeople(
    ctx.client,
    rows.map((row) => row.invited_by),
  );

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </div>

      <section aria-labelledby="add-heading" className="flex flex-col gap-3">
        <h2 id="add-heading" className="text-heading">
          {t("add.title")}
        </h2>
        <Card>
          <AddInvitesForm />
        </Card>
      </section>

      <section aria-labelledby="find-heading" className="flex flex-col gap-3">
        <h2 id="find-heading" className="text-heading">
          {t("find.title")}
        </h2>
        <Card>
          <FindInvite />
        </Card>
      </section>

      <section aria-labelledby="list-heading" className="flex flex-col gap-3">
        <h2 id="list-heading" className="text-heading">
          {t("list.title")}
        </h2>
        {rows.length === 0 ? (
          <EmptyState title={t("list.empty")} headingLevel={3} />
        ) : (
          <ul className="flex flex-col gap-3" data-testid="invite-list">
            {rows.map((row) => (
              <li key={row.id}>
                <InviteRow
                  invite={row}
                  invitedBy={row.invited_by ? (people.get(row.invited_by)?.name ?? null) : null}
                />
              </li>
            ))}
          </ul>
        )}
        {last ? (
          <Link
            href={`/admin/invites?before=${encodeURIComponent(last.created_at)}&id=${last.id}`}
            className={buttonClassName({ variant: "secondary", className: "self-start" })}
          >
            {tc("showOlder")}
          </Link>
        ) : null}
      </section>
    </div>
  );
}
