import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { ToastProvider } from "@mahol/ui";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { PlanForm } from "./_components/plan-form";
import { applyCrewPrefill, loadCrewForCreate } from "./_lib/crew";
import { emptyPlanValues } from "./_lib/form";
import { loadPlanFormOptions } from "./_lib/load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("create"))("title") };
}

/** S6 Create plan: the five-step form. Signed-in, onboarded hosts only (the proxy and this check agree). */
export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ crew?: string | string[] }>;
}) {
  const { profile } = await requireOnboardedUser("/create");
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const [messages, options, { crew: crewParam }] = await Promise.all([
    getMessages(),
    loadPlanFormOptions(supabase, locale),
    searchParams,
  ]);
  // "Create next plan for this crew": the same form, started like the crew's last plan.
  const crew = await loadCrewForCreate(
    supabase,
    Array.isArray(crewParam) ? crewParam[0] : crewParam,
  );
  const base = emptyPlanValues(profile.city_id ?? options.cities[0]?.value ?? "");

  const crewT = await getTranslations("crews");

  return (
    <NextIntlClientProvider messages={pickMessages(messages, ["ui", "create", "plan", "share"])}>
      <ToastProvider>
        <div className="py-2 lg:py-0">
          {crew ? (
            <div
              data-testid="crew-banner"
              className="mb-4 flex flex-col gap-0.5 rounded-tile bg-sand p-4 text-ink"
            >
              <p className="text-body font-semibold">
                {crewT("create.banner", { crew: crew.name })}
              </p>
              <p className="text-meta text-muted">{crewT("create.note")}</p>
            </div>
          ) : null}
          <PlanForm
            crewId={crew?.id ?? null}
            planId={null}
            planStatus={null}
            existing={null}
            // The host's own city first, so most plans need no change here.
            initial={crew ? applyCrewPrefill(base, crew.prefill) : base}
            // Onboarding guarantees a gender; the proxy and requireOnboardedUser keep anyone else out.
            hostGender={profile.gender ?? "male"}
            cities={options.cities}
            categories={options.categories}
            nowIso={new Date().toISOString()}
          />
        </div>
      </ToastProvider>
    </NextIntlClientProvider>
  );
}
