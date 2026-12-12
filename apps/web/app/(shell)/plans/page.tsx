import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { pickMessages } from "@mahol/i18n";
import {
  buttonClassName,
  EmptyState,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToastProvider,
} from "@mahol/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import Link from "next/link";
import { MyPlanItem, type MyPlanTab } from "./_components/my-plan-item";
import { loadMyPlans } from "./_lib/load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("myPlans"))("title") };
}

const TABS: readonly MyPlanTab[] = ["hosting", "going", "past"];

/** S8 My plans: what the person hosts, what they have joined, and what is over. */
export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { user } = await requireOnboardedUser("/plans");
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const now = new Date();
  const [t, messages, data, { tab: rawTab }] = await Promise.all([
    getTranslations("myPlans"),
    getMessages(),
    loadMyPlans(supabase, user.id, locale, now),
    searchParams,
  ]);
  const { buckets, pending, hosts, categories } = data;
  const categoryName = new Map(categories.map((c) => [c.id, c.name] as const));

  // ?tab= wins; otherwise open on whatever has something in it.
  const requested = TABS.find((tab) => tab === (Array.isArray(rawTab) ? rawTab[0] : rawTab));
  const initial: MyPlanTab =
    requested ?? (buckets.hosting.length === 0 && buckets.going.length > 0 ? "going" : "hosting");

  const counts: Record<MyPlanTab, number> = {
    hosting: buckets.hosting.length,
    going: buckets.going.length,
    past: buckets.past.length,
  };
  const empty: Record<MyPlanTab, { href: string; cta: string | null }> = {
    hosting: { href: "/create", cta: t("empty.hosting.cta") },
    going: { href: "/discover", cta: t("empty.going.cta") },
    past: { href: "/discover", cta: null },
  };

  return (
    <>
      <h1 className="py-2 text-2xl font-bold">{t("title")}</h1>
      <NextIntlClientProvider messages={pickMessages(messages, ["ui", "myPlans"])}>
        <ToastProvider>
          <Tabs defaultValue={initial}>
            <TabsList label={t("tabs.label")}>
              {TABS.map((tab) => (
                <TabsTrigger key={tab} value={tab} count={counts[tab]}>
                  {t(`tabs.${tab}`)}
                </TabsTrigger>
              ))}
            </TabsList>
            {TABS.map((tab) => (
              <TabsContent key={tab} value={tab}>
                {buckets[tab].length === 0 ? (
                  <EmptyState
                    title={t(`empty.${tab}.title`)}
                    description={t(`empty.${tab}.description`)}
                    action={
                      empty[tab].cta ? (
                        <Link href={empty[tab].href} className={buttonClassName()}>
                          {empty[tab].cta}
                        </Link>
                      ) : undefined
                    }
                  />
                ) : (
                  <ul className="flex flex-col gap-6">
                    {buckets[tab].map((entry) => (
                      <MyPlanItem
                        key={entry.plan.id}
                        plan={entry.plan}
                        tab={tab}
                        membership={entry.membership}
                        pending={pending.get(entry.plan.id) ?? 0}
                        host={hosts.get(entry.plan.hostId)}
                        categoryName={categoryName.get(entry.plan.categoryId)}
                        now={now}
                      />
                    ))}
                  </ul>
                )}
              </TabsContent>
            ))}
          </Tabs>
        </ToastProvider>
      </NextIntlClientProvider>
    </>
  );
}
