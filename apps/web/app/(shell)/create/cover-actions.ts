"use server";

import { libraryPhoto } from "@/lib/covers/resolve";
import { coverVariantsExist, removeStaleCovers } from "@/lib/covers/storage";
import { logger, withActionContext } from "@/lib/log";
import { createRateLimiter } from "@/lib/rate-limit";
import {
  COVER_BUCKET,
  COVER_VARIANT_WIDTHS,
  coverBasePath,
  coverObjectName,
  createCoverUploadSchema,
  newCoverKey,
  setPlanCoverSchema,
  type CoverVariantWidth,
} from "@mahol/core";
import { randomFillSync } from "node:crypto";
import { toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { getActor } from "../plans/_lib/actor";

export type CoverUploadTarget = { width: CoverVariantWidth; url: string };
export type CreateCoverUploadResult =
  | { status: "ok"; key: string; targets: CoverUploadTarget[] }
  | {
      status: "error";
      code:
        | "invalid_input"
        | "not_authenticated"
        | "plan_not_found"
        | "not_allowed"
        | "rate_limited"
        | "failed";
    };

/** Upload URLs per user per hour (each upload takes one; a host rarely needs more than a few). */
export const COVER_UPLOADS_PER_HOUR = 20;
const uploadLimiter = createRateLimiter(COVER_UPLOADS_PER_HOUR, 60 * 60 * 1000);

/**
 * Step one of an upload: signed upload URLs for `<planId>/<key>-{800,1600}.webp` (`.jpg` when the
 * browser can only encode JPEG), created with the host's own session, so storage RLS decides (only
 * the plan's host may write in its folder; never the service role). The browser then PUTs the two
 * variants to them with progress, without loading the Supabase client, and `setPlanCoverAction`
 * records the key. Rate limited per user.
 */
export const createCoverUploadAction = withActionContext(
  "createCoverUpload",
  async (input: unknown): Promise<CreateCoverUploadResult> => {
    const parsed = createCoverUploadSchema.safeParse(input);
    if (!parsed.success) return { status: "error", code: "invalid_input" };
    const { planId, format } = parsed.data;

    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };
    const { user, client } = actor;
    if (!uploadLimiter.take(user.id)) {
      logger.warn("cover upload rate limited");
      return { status: "error", code: "rate_limited" };
    }

    const { data: plan, error: loadError } = await client
      .from("plans")
      .select("id, host_id, status")
      .eq("id", planId)
      .maybeSingle();
    if (loadError) throw toMaholDbError(loadError);
    if (!plan || plan.host_id !== user.id) return { status: "error", code: "plan_not_found" };
    if (plan.status === "cancelled" || plan.status === "completed") {
      return { status: "error", code: "not_allowed" };
    }

    const key = newCoverKey((bytes) => randomFillSync(bytes));
    const base = coverBasePath(planId, key, format);
    const targets: CoverUploadTarget[] = [];
    for (const width of COVER_VARIANT_WIDTHS) {
      const { data, error } = await client.storage
        .from(COVER_BUCKET)
        .createSignedUploadUrl(coverObjectName(base, width));
      if (error || !data) {
        logger.warn("cover upload url failed", { error: error?.message ?? "no data" });
        return { status: "error", code: "failed" };
      }
      targets.push({ width, url: data.signedUrl });
    }
    return { status: "ok", key, targets };
  },
);

export type SetPlanCoverResult =
  | { status: "ok" }
  | {
      status: "error";
      code:
        | "invalid_input"
        | "not_authenticated"
        | "plan_not_found"
        | "not_allowed"
        | "upload_missing"
        | "save_failed";
    };

/**
 * Sets a plan's cover after the plan itself is saved (S6 step 1). Uploads arrive first: the
 * browser puts `<planId>/<key>-{800,1600}.webp|.jpg` in the plan-covers bucket through signed upload
 * URLs from `createCoverUploadAction` (storage RLS checked they host the plan). This action then records the choice and removes
 * the plan's older cover objects. A preset's colour comes from the library, never from the client.
 */
export const setPlanCoverAction = withActionContext(
  "setPlanCover",
  async (input: unknown): Promise<SetPlanCoverResult> => {
    const parsed = setPlanCoverSchema.safeParse(input);
    if (!parsed.success) return { status: "error", code: "invalid_input" };
    const { planId, cover } = parsed.data;

    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };
    const { user, client } = actor;

    const { data: plan, error: loadError } = await client
      .from("plans")
      .select("id, host_id, status")
      .eq("id", planId)
      .maybeSingle();
    if (loadError) throw toMaholDbError(loadError);
    if (!plan || plan.host_id !== user.id) return { status: "error", code: "plan_not_found" };
    if (plan.status === "cancelled" || plan.status === "completed") {
      return { status: "error", code: "not_allowed" };
    }

    let patch: {
      cover_path: string | null;
      cover_preset: string | null;
      cover_color: string | null;
    };
    let keepBase: string | null = null;
    if (cover.kind === "upload") {
      keepBase = coverBasePath(planId, cover.key, cover.format);
      if (!(await coverVariantsExist(client, planId, keepBase))) {
        return { status: "error", code: "upload_missing" };
      }
      patch = { cover_path: keepBase, cover_preset: null, cover_color: cover.color.toUpperCase() };
    } else if (cover.kind === "preset") {
      const photo = libraryPhoto(cover.id);
      if (!photo) return { status: "error", code: "invalid_input" };
      patch = { cover_path: null, cover_preset: cover.id, cover_color: photo.color };
    } else {
      patch = { cover_path: null, cover_preset: null, cover_color: null };
    }

    const { data: updated, error } = await client
      .from("plans")
      .update(patch)
      .eq("id", planId)
      .select("id")
      .maybeSingle();
    if (error) throw toMaholDbError(error);
    if (!updated) return { status: "error", code: "plan_not_found" };

    try {
      await removeStaleCovers(client, planId, keepBase);
    } catch (cleanupError) {
      // The choice is saved; a leftover object is unlinked and harmless. Log and carry on.
      logger.warn("plan cover cleanup failed", {
        error: cleanupError instanceof Error ? cleanupError.message : "unknown",
      });
    }

    revalidatePath(`/p/${planId}`);
    revalidatePath("/plans");
    revalidatePath("/discover");
    return { status: "ok" };
  },
);
