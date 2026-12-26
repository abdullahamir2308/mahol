import { requireAdminSection } from "@/lib/admin/access";
import { toMaholDbError } from "@mahol/db";
import { EmptyState } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import { Card } from "../_components/card";
import { AddWordForm } from "./_components/add-word-form";
import { WordRow } from "./_components/word-row";

/** More than anybody keeps by hand; the page says so when the list is cut. */
const LIST_MAX = 500;

/** The words of the chat filter (moderators and admins): add, switch off, remove. Matches are only flagged. */
export default async function WordsPage() {
  const ctx = await requireAdminSection("words");
  const [t, found] = await Promise.all([
    getTranslations("admin.words"),
    ctx.client
      .from("moderation_terms")
      .select("id, term, is_active", { count: "exact" })
      .order("term")
      .limit(LIST_MAX),
  ]);
  if (found.error) throw toMaholDbError(found.error);
  const words = found.data;
  const total = found.count ?? words.length;

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-title">{t("title")}</h1>
        <p className="max-w-[40rem] text-body text-muted">{t("intro")}</p>
      </div>

      <section aria-labelledby="add-heading" className="flex flex-col gap-3">
        <h2 id="add-heading" className="text-heading">
          {t("add.title")}
        </h2>
        <Card>
          <AddWordForm />
        </Card>
      </section>

      <section aria-labelledby="list-heading" className="flex flex-col gap-3">
        <h2 id="list-heading" className="text-heading">
          {t("list.title")}
        </h2>
        <p className="text-meta text-muted" data-testid="words-count">
          {t("list.count", { count: total, on: words.filter((w) => w.is_active).length })}
          {total > words.length ? ` ${t("list.cut", { max: LIST_MAX })}` : null}
        </p>
        {words.length === 0 ? (
          <EmptyState title={t("list.empty")} headingLevel={3} />
        ) : (
          <Card className="gap-0 py-1">
            <ul className="flex flex-col divide-y divide-line" data-testid="word-list">
              {words.map((word) => (
                // The key carries the stored value, so a reload shows what the database holds.
                <li key={`${word.id}-${word.is_active}`}>
                  <WordRow id={word.id} word={word.term} active={word.is_active} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}
