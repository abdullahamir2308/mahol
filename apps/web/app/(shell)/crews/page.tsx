import { loadCategories } from "@/app/(shell)/discover/_lib/data";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buttonClassName, CategoryIconCircle, EmptyState } from "@mahol/ui";
import { ChevronRight, UsersRound } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { loadMyCrews } from "./_lib/load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("crews"))("title") };
}

/** The crews the person belongs to. Crews are made from a finished plan ("Play again with this group?"). */
export default async function CrewsPage() {
  const { user } = await requireOnboardedUser("/crews");
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const [t, crews, categories] = await Promise.all([
    getTranslations("crews"),
    loadMyCrews(supabase, user.id),
    loadCategories(supabase, locale),
  ]);
  const categoryById = new Map(categories.map((c) => [c.id, c] as const));

  return (
    <div className="flex flex-col gap-4 py-2 lg:mx-auto lg:max-w-[40rem] lg:py-0">
      <header className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("listDescription")}</p>
      </header>
      {crews.length === 0 ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState
            className="py-12"
            icon={
              <span className="flex size-16 items-center justify-center rounded-pill bg-sand">
                <UsersRound aria-hidden="true" className="size-7 text-ink" />
              </span>
            }
            title={t("emptyTitle")}
            description={t("emptyDescription")}
            action={
              <Link
                href="/plans?tab=past"
                className={buttonClassName({ variant: "secondary" })}
              >
                {t("emptyAction")}
              </Link>
            }
          />
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {crews.map((crew) => {
            const category = categoryById.get(crew.categoryId);
            return (
              <li key={crew.id} data-testid="crew-item">
                <Link
                  href={`/crews/${crew.id}`}
                  className="flex min-h-16 items-center gap-3 p-4 hover:bg-sand focus-visible:bg-sand"
                >
                  <CategoryIconCircle slug={category?.slug} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body font-semibold text-ink">{crew.name}</span>
                    <span className="text-meta text-muted">
                      {t("members", { count: crew.memberCount })}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-5 shrink-0 text-muted rtl:rotate-180"
                  />
                  <span className="sr-only">{t("open")}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
