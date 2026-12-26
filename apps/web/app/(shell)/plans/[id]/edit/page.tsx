import { PlanForm } from "@/app/(shell)/create/_components/plan-form";
import { valuesFromStored, type StoredPlanForForm } from "@/app/(shell)/create/_lib/form";
import { loadHostCheck } from "@/app/(shell)/create/_lib/host-check";
import { loadCategoryOptions } from "@/app/(shell)/create/_lib/load";
import { loadCity } from "@/app/(shell)/discover/_lib/data";
import { requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isEditableStatus, uuidSchema } from "@mahol/core";
import { PLAN_DETAIL_COLUMNS, toMaholDbError } from "@mahol/db";
import { pickMessages } from "@mahol/i18n";
import type { Metadata } from "next";
import { ToastProvider } from "@mahol/ui";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("create"))("editTitle") };
}

/** S6 in edit mode: continue a draft or change a live plan (not who can join, once it is live). */
export default async function EditPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();

  const { user, profile } = await requireOnboardedUser(`/plans/${id}/edit`);
  const supabase = await createSupabaseServerClient();
  const locale = await getLocale();

  const [planRes, privateRes, messages, categories] = await Promise.all([
    supabase.from("plans").select(PLAN_DETAIL_COLUMNS).eq("id", id).maybeSingle(),
    supabase
      .from("plan_private")
      .select("meeting_point_text, maps_url")
      .eq("plan_id", id)
      .maybeSingle(),
    getMessages(),
    loadCategoryOptions(supabase, locale),
  ]);
  if (planRes.error) throw toMaholDbError(planRes.error);
  if (privateRes.error) throw toMaholDbError(privateRes.error);

  const plan = planRes.data;
  // Somebody else's plan, a missing one and one that can't be edited anymore all look the same.
  if (!plan || plan.host_id !== user.id || !isEditableStatus(plan.status)) notFound();

  const [city, hostCheck] = await Promise.all([
    // Its city keeps its name here, also when it is closed.
    loadCity(supabase, locale, { id: plan.city_id }),
    plan.status === "draft" ? loadHostCheck(supabase, user.id) : null,
  ]);
  const stored: StoredPlanForForm = {
    ...plan,
    meeting_point_text: privateRes.data?.meeting_point_text ?? null,
    maps_url: privateRes.data?.maps_url ?? null,
  };

  return (
    <NextIntlClientProvider
      messages={pickMessages(messages, ["ui", "create", "plan", "share", "cities"])}
    >
      <ToastProvider>
        <div className="py-2 lg:py-0">
          <PlanForm
            planId={plan.id}
            planStatus={plan.status}
            existing={{
              status: plan.status,
              audience: plan.audience === "mixed" ? "family" : plan.audience,
              startsAt: plan.starts_at,
              spotsTaken: plan.spots_taken,
            }}
            initial={valuesFromStored(stored)}
            hostCheck={hostCheck}
            hostGender={profile.gender ?? "male"}
            cityName={city?.name ?? ""}
            categories={categories}
            nowIso={new Date().toISOString()}
            initialCover={{
              path: plan.cover_path,
              preset: plan.cover_preset,
              color: plan.cover_color,
            }}
          />
        </div>
      </ToastProvider>
    </NextIntlClientProvider>
  );
}
