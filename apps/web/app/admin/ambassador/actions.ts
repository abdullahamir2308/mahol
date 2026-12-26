"use server";

import { getAdminActor } from "@/lib/admin/access";
import { adminErrorKey } from "@/lib/admin/errors";
import { personName } from "@/lib/admin/format";
import { createPlanForHost, findHosts } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import {
  bulkCreateSubmissionSchema,
  bulkSubmissionSchema,
  hostEmailsOf,
  hostPhonesOf,
  normalizeHostEmail,
  normalizeHostPhone,
  uuidSchema,
  validateBulkRows,
  validatePlanForHost,
  type BulkContext,
  type BulkHost,
  type BulkPlanPayload,
  type BulkRowResult,
  type PlanErrors,
} from "@mahol/core";
import { toMaholDbError, type MaholClient } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { refused, type AdminActionResult } from "../_lib/result";

// ---------------------------------------------------------------------------------------------
// Host picker
// ---------------------------------------------------------------------------------------------

export interface HostOption {
  id: string;
  /** Null when the host keeps their profile private from this caller: show a neutral label instead. */
  name: string | null;
  /** Null together with the name. */
  gender: "male" | "female" | null;
  nameHidden: boolean;
  cityId: string | null;
  phoneLast4: string | null;
  /** The address partly hidden, for a host without a phone. */
  emailHint: string | null;
}

const hostSearchSchema = z.object({ query: z.string().trim().min(1).max(254) }).strict();

/**
 * Verified, active hosts whose first name starts with the query, or the one whose phone number or e-mail
 * address the query is. A host who hides from men is never found by name (a typed name cannot be confirmed), but a
 * phone number or address finds them, with no name and no gender for a man (the database decides, not this code).
 */
export const findHostsAction = withActionContext(
  "admin.findHosts",
  async (input: unknown): Promise<AdminActionResult<{ hosts: HostOption[] }>> => {
    const parsed = hostSearchSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("ambassador");
    if (!actor.ok) return refused(actor.code);
    try {
      const phone = normalizeHostPhone(parsed.data.query);
      const email = normalizeHostEmail(parsed.data.query);
      if (!phone && !email && parsed.data.query.length > 60) return { ok: false, code: "invalid" };
      const rows = await findHosts(actor.ctx.client, {
        ...(phone
          ? { phones: [phone] }
          : email
            ? { emails: [email] }
            : { query: parsed.data.query }),
        limit: 20,
      });
      return {
        ok: true,
        hosts: rows.map((r) => ({
          id: r.id,
          name: r.name_hidden ? null : (personName(r) ?? r.id.slice(0, 8)),
          gender: r.gender,
          nameHidden: r.name_hidden,
          cityId: r.city_id,
          phoneLast4: r.phone_last4,
          emailHint: r.email_hint,
        })),
      };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

// ---------------------------------------------------------------------------------------------
// One plan on behalf of a host
// ---------------------------------------------------------------------------------------------

const onBehalfSchema = z
  .object({ hostId: uuidSchema, values: z.record(z.string(), z.unknown()) })
  .strict();

async function categorySlug(client: MaholClient, categoryId: unknown): Promise<string | null> {
  if (!uuidSchema.safeParse(categoryId).success) return null;
  const { data, error } = await client
    .from("categories")
    .select("slug")
    .eq("id", categoryId as string)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  return data?.slug ?? null;
}

/**
 * Creates and publishes a plan for a verified host. The plan rules run with the HOST's gender (the
 * audience is theirs, not the ambassador's; for a host whose gender is hidden from this caller only a
 * family plan passes here), then `create_plan_for_host` checks the host again, applies the real audience
 * rule, writes the plan, its meeting point and the audit row in one transaction, and tells the host.
 */
export const createPlanForHostAction = withActionContext(
  "admin.createPlanForHost",
  async (
    input: unknown,
  ): Promise<
    AdminActionResult<{ planId: string }> | { ok: false; code: "invalid"; errors: PlanErrors }
  > => {
    const parsed = onBehalfSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("ambassador");
    if (!actor.ok) return refused(actor.code);
    const { client } = actor.ctx;
    try {
      const [host] = await findHosts(client, { ids: [parsed.data.hostId], limit: 1 });
      if (!host) return { ok: false, code: "host_not_allowed" };
      const values = parsed.data.values;
      const validation = validatePlanForHost(values, {
        now: new Date(),
        hostGender: host.gender,
        categorySlug: await categorySlug(client, values.categoryId),
      });
      if (!validation.ok) return { ok: false, code: "invalid", errors: validation.errors };
      const d = validation.data;
      const planId = await createPlanForHost(client, {
        hostId: host.id,
        categoryId: d.categoryId,
        cityId: d.cityId,
        title: d.title,
        description: d.description,
        startsAt: d.startsAt,
        endsAt: d.endsAt,
        areaName: d.areaName,
        meetingPoint: d.meetingPoint,
        mapsUrl: d.mapsUrl,
        capacity: d.capacity,
        costPerPersonPkr: d.costPerPersonPkr,
        costNote: d.costNote,
        audience: d.audience,
        joinMode: d.joinMode,
        skillLevel: d.skillLevel,
      });
      revalidatePath("/admin/ambassador", "layout");
      return { ok: true, planId };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

// ---------------------------------------------------------------------------------------------
// Bulk create from CSV
// ---------------------------------------------------------------------------------------------

/** Live cities and categories by slug, and the verified hosts for the phones in the file. */
async function bulkContext(
  client: MaholClient,
  rows: Parameters<typeof hostPhonesOf>[0],
): Promise<BulkContext> {
  const [cities, categories] = await Promise.all([
    client.from("cities").select("id, slug").eq("is_live", true),
    client.from("categories").select("id, slug").eq("is_live", true),
  ]);
  if (cities.error) throw toMaholDbError(cities.error);
  if (categories.error) throw toMaholDbError(categories.error);

  // ONE database call for every number and address in the file (at most 200 rows). Only verified, active hosts come back,
  // each with the number or address it matched; the database also counts each of them against
  // the caller's daily lookup limit and leaves out the name and gender of hosts who hide from men.
  const phones = hostPhonesOf(rows);
  const emails = hostEmailsOf(rows);
  const hostsByPhone = new Map<string, BulkHost>();
  const hostsByEmail = new Map<string, BulkHost>();
  if (phones.length + emails.length > 0) {
    const found = await findHosts(client, {
      ...(phones.length > 0 ? { phones } : {}),
      ...(emails.length > 0 ? { emails } : {}),
      limit: 200,
    });
    for (const host of found) {
      const entry: BulkHost = {
        id: host.id,
        firstName: host.first_name,
        lastInitial: host.last_initial,
        gender: host.gender,
        nameHidden: host.name_hidden,
        phoneLast4: host.phone_last4,
        emailHint: host.email_hint,
      };
      if (host.matched_phone !== null) hostsByPhone.set(host.matched_phone, entry);
      if (host.matched_email !== null) hostsByEmail.set(host.matched_email, entry);
    }
  }
  return {
    now: new Date(),
    cities: new Map(cities.data.map((c) => [c.slug.toLowerCase(), { id: c.id, slug: c.slug }])),
    categories: new Map(
      categories.data.map((c) => [c.slug.toLowerCase(), { id: c.id, slug: c.slug }]),
    ),
    hostsByPhone,
    hostsByEmail,
  };
}

/** A row as the browser shows it back: no ids of hosts beyond what the ambassador typed. */
export interface BulkRowReport {
  row: number;
  ok: boolean;
  errors: { column: string; code: string }[];
  /** The host's name, or null (not ok, or a host with a private profile). */
  host: string | null;
  /** Set for a host with a private profile: the last 4 digits of their phone, to recognise them by. */
  hostPrivateLast4: string | null;
  /** The same for one without a phone: their address, partly hidden. */
  hostPrivateEmail: string | null;
  title: string | null;
  startsAt: string | null;
  /** Set after a create: the plan id, or the reason this row was not created. */
  created?: { planId: string } | { errorKey: string };
}

function report(result: BulkRowResult): BulkRowReport {
  return result.ok
    ? {
        row: result.row,
        ok: true,
        errors: [],
        host: result.host.nameHidden
          ? null
          : personName({
              first_name: result.host.firstName,
              last_initial: result.host.lastInitial,
            }),
        hostPrivateLast4: result.host.nameHidden ? result.host.phoneLast4 : null,
        hostPrivateEmail:
          result.host.nameHidden && !result.host.phoneLast4 ? result.host.emailHint : null,
        title: result.plan.title,
        startsAt: result.plan.startsAt,
      }
    : {
        row: result.row,
        ok: false,
        errors: result.errors.map((e) => ({ column: e.column, code: e.code })),
        host: null,
        hostPrivateLast4: null,
        hostPrivateEmail: null,
        title: null,
        startsAt: null,
      };
}

export interface BulkDryRun {
  rows: BulkRowReport[];
  okCount: number;
  errorCount: number;
}

/** Dry run: validates every row against the live data and creates nothing. One host lookup for the file. */
export const validateBulkPlansAction = withActionContext(
  "admin.validateBulkPlans",
  async (input: unknown): Promise<AdminActionResult<BulkDryRun>> => {
    const parsed = bulkSubmissionSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("ambassador");
    if (!actor.ok) return refused(actor.code);
    try {
      const ctx = await bulkContext(actor.ctx.client, parsed.data.rows);
      const result = validateBulkRows(parsed.data.rows, ctx);
      return {
        ok: true,
        rows: result.rows.map(report),
        okCount: result.okCount,
        errorCount: result.errorCount,
      };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

/**
 * Creates the valid rows of ONE chunk (at most BULK_CREATE_CHUNK = 25 rows, so a call always finishes in
 * time; the browser sends a bigger file as several calls), one at a time, and leaves the bad rows alone.
 * The rows are validated again here (the dry run is only a preview), and the database refuses a repeat of
 * a plan that already exists, so sending the same rows twice creates nothing the second time.
 */
export const createBulkPlansAction = withActionContext(
  "admin.createBulkPlans",
  async (input: unknown): Promise<AdminActionResult<BulkDryRun & { createdCount: number }>> => {
    const parsed = bulkCreateSubmissionSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("ambassador");
    if (!actor.ok) return refused(actor.code);
    const { client } = actor.ctx;
    let ctx: BulkContext;
    try {
      ctx = await bulkContext(client, parsed.data.rows);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    const validation = validateBulkRows(parsed.data.rows, ctx);
    const rows: BulkRowReport[] = [];
    let createdCount = 0;
    let stop = false;
    for (const result of validation.rows) {
      const line = report(result);
      if (result.ok) {
        if (stop) {
          line.created = { errorKey: "rate_limited" };
        } else {
          const payload: BulkPlanPayload = result.plan;
          try {
            line.created = { planId: await createPlanForHost(client, payload) };
            createdCount += 1;
          } catch (error) {
            const key = adminErrorKey(error);
            line.created = { errorKey: key };
            // Out of budget for today: the rest would fail the same way.
            if (key === "rate_limited") stop = true;
          }
        }
      }
      rows.push(line);
    }
    if (createdCount > 0) revalidatePath("/admin/ambassador", "layout");
    return {
      ok: true,
      rows,
      okCount: validation.okCount,
      errorCount: validation.errorCount,
      createdCount,
    };
  },
);
