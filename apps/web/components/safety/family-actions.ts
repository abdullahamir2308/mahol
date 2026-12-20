"use server";

import { getActor } from "@/app/(shell)/plans/_lib/actor";
import { siteOrigin } from "@/app/p/[id]/_lib/origin";
import { whatsappHref } from "@/app/p/[id]/_lib/share";
import { getWhenFormatter } from "@/app/p/[id]/_lib/when";
import { withActionContext } from "@/lib/log";
import { familyLinkInputSchema, familySharePath, revokeFamilyLinkSchema } from "@mahol/core";
import { createFamilyLink, revokeFamilyLink, toMaholDbError } from "@mahol/db";
import { TIME_ZONE } from "@mahol/i18n";
import { getFormatter, getTranslations } from "next-intl/server";
import { dbErrorCode, errorKey, FAMILY_ERROR_KEYS } from "./errors";

/**
 * S15 family share (W2.5). create_family_link returns the token once; we build the public URL and
 * the localised WhatsApp text here and never store or log the token. Links can be listed (own, or
 * all of a plan's for its host) and turned off (revoke_family_link).
 */

type Failure = { status: "error"; code: string; message: string };

export type FamilyLinkCreated = {
  status: "ok";
  url: string;
  message: string;
  whatsappHref: string;
  expiresLabel: string;
};

export interface FamilyLinkRow {
  id: string;
  mine: boolean;
  expiresLabel: string;
  createdLabel: string;
}

export type FamilyLinkList = { status: "ok"; isHost: boolean; links: FamilyLinkRow[] } | Failure;

async function failure(code: string): Promise<Failure> {
  const t = await getTranslations("share.family.errors");
  return { status: "error", code, message: t(errorKey(FAMILY_ERROR_KEYS, code)) };
}

async function dateLabel(iso: string): Promise<string> {
  const format = await getFormatter();
  return format.dateTime(new Date(iso), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
}

export const createFamilyLinkAction = withActionContext(
  "createFamilyLink",
  async (input: unknown): Promise<FamilyLinkCreated | Failure> => {
    const parsed = familyLinkInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { planId } = parsed.data;

    const { data: plan, error } = await actor.client
      .from("plans")
      .select("title, starts_at")
      .eq("id", planId)
      .maybeSingle();
    if (error) throw toMaholDbError(error);
    if (!plan) return failure("plan_not_found");

    let link: { token: string; expires_at: string };
    try {
      link = await createFamilyLink(actor.client, planId);
    } catch (err) {
      const code = dbErrorCode(err);
      if (code === "generic") throw err;
      return failure(code);
    }

    const [origin, when, t] = await Promise.all([
      siteOrigin(),
      getWhenFormatter(),
      getTranslations("share.family"),
    ]);
    const url = `${origin}${familySharePath(link.token)}`;
    const message = t("message", {
      title: plan.title,
      when: when.when(new Date(plan.starts_at), "short", true),
      url,
    });
    return {
      status: "ok",
      url,
      message,
      whatsappHref: whatsappHref(message),
      expiresLabel: await dateLabel(link.expires_at),
    };
  },
);

export const listFamilyLinksAction = withActionContext(
  "listFamilyLinks",
  async (input: unknown): Promise<FamilyLinkList> => {
    const parsed = familyLinkInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { planId } = parsed.data;

    const [{ data: plan }, { data: rows, error }] = await Promise.all([
      actor.client.from("plans").select("host_id").eq("id", planId).maybeSingle(),
      // RLS: your own links, or every link of a plan you host. Never the token (only its hash exists).
      actor.client
        .from("family_share_links")
        .select("id, created_by, created_at, expires_at")
        .eq("plan_id", planId)
        .is("revoked_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
    if (error) throw toMaholDbError(error);
    const links = await Promise.all(
      (rows ?? []).map(async (row) => ({
        id: row.id,
        mine: row.created_by === actor.user.id,
        expiresLabel: await dateLabel(row.expires_at),
        createdLabel: await dateLabel(row.created_at),
      })),
    );
    return { status: "ok", isHost: plan?.host_id === actor.user.id, links };
  },
);

export const revokeFamilyLinkAction = withActionContext(
  "revokeFamilyLink",
  async (input: unknown): Promise<{ status: "ok" } | Failure> => {
    const parsed = revokeFamilyLinkSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    try {
      await revokeFamilyLink(actor.client, parsed.data.linkId);
    } catch (err) {
      const code = dbErrorCode(err);
      if (code === "generic") throw err;
      return failure(code);
    }
    return { status: "ok" };
  },
);
