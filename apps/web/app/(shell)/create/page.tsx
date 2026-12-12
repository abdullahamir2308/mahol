import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { ToastProvider } from "@mahol/ui";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { PlanForm } from "./_components/plan-form";
import { emptyPlanValues } from "./_lib/form";
import { loadPlanFormOptions } from "./_lib/load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("create"))("title") };
}

/** S6 Create plan: the five-step form. Signed-in, onboarded hosts only (the proxy and this check agree). */
export default async function CreatePage() {
  const { profile } = await requireOnboardedUser("/create");
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();
  const [messages, options] = await Promise.all([
    getMessages(),
    loadPlanFormOptions(supabase, locale),
  ]);

  return (
    <NextIntlClientProvider messages={pickMessages(messages, ["ui", "create", "plan", "share"])}>
      <ToastProvider>
        <div className="py-2 lg:py-0">
          <PlanForm
            planId={null}
            planStatus={null}
            existing={null}
            // The host's own city first, so most plans need no change here.
            initial={emptyPlanValues(profile.city_id ?? options.cities[0]?.value ?? "")}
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
