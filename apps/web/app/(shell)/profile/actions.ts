"use server";

import { localeCookie } from "@/i18n/locale-form";
import { withActionContext } from "@/lib/log";
import { toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getActor } from "../plans/_lib/actor";
import { profileEditSchema, profileErrorsFrom, type ProfileErrors } from "./_lib/schema";

export type UpdateProfileResult =
  | { status: "saved" }
  | { status: "invalid"; errors: ProfileErrors }
  | { status: "error"; code: "save_failed" | "not_authenticated" };

/**
 * Saves the person's own profile basics. Only these columns are ever written: first name, last
 * initial, city, language and bio. Gender, role, status, verification and the privacy settings are not
 * in the list, so a crafted request cannot reach them (and the database would refuse most of them
 * anyway). The city must be live, like at onboarding.
 */
export const updateProfileAction = withActionContext(
  "updateProfile",
  async (input: unknown): Promise<UpdateProfileResult> => {
    const parsed = profileEditSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid", errors: profileErrorsFrom(parsed.error) };
    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };
    const { client, user } = actor;
    const data = parsed.data;

    const { data: city, error: cityError } = await client
      .from("cities")
      .select("id")
      .eq("id", data.cityId)
      .eq("is_live", true)
      .maybeSingle();
    if (cityError) throw toMaholDbError(cityError);
    if (!city) return { status: "invalid", errors: { cityId: "city_required" } };

    const { data: updated, error } = await client
      .from("profiles")
      .update({
        first_name: data.firstName,
        last_initial: data.lastInitial,
        city_id: data.cityId,
        locale: data.locale,
        bio: data.bio,
      })
      .eq("id", user.id)
      .select("id")
      .maybeSingle();
    if (error) throw toMaholDbError(error);
    if (!updated) return { status: "error", code: "save_failed" };

    (await cookies()).set(localeCookie(data.locale));
    revalidatePath("/profile");
    return { status: "saved" };
  },
);
