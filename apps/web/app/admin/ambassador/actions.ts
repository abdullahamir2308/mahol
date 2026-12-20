"use server";

import { getAdminActor } from "@/lib/admin/access";
import { adminErrorKey } from "@/lib/admin/errors";
import { personName } from "@/lib/admin/format";
import { createPlanForHost, findHosts } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import {
  bulkSubmissionSchema,
  hostPhonesOf,
  uuidSchema,
  validateBulkRows,
  validatePlan,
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
  name: string;
  gender: "male" | "female";
  cityId: string | null;
  phoneLast4: string | null;
}

const hostSearchSchema = z.object({ query: z.string().trim().min(1).max(60) }).strict();

/** Verified, active hosts whose first name starts with the query. */
export const findHostsAction = withActionContext(
  "admin.findHosts",
  async (input: unknown): Promise<AdminActionResult<{ hosts: HostOption[] }>> => {
    const parsed = hostSearchSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("ambassador");
    if (!actor.ok) return refused(actor.code);
    try {
      const rows = await findHosts(actor.ctx.client, { query: parsed.data.query, limit: 20 });
      return {
        ok: true,
        hosts: rows.map((r) => ({
          id: r.id,
          name: personName(r) ?? r.id.slice(0, 8),
          gender: r.gender,
          cityId: r.city_id,
          phoneLast4: r.phone_last4,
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
 * audience is theirs, not the ambassador's), then `create_plan_for_host` checks the host again and
 * writes the plan, its meeting point and the audit row in one transaction.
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
      const validation = validatePlan(
        values,
        {
          now: new Date(),
          hostGender: host.gender,
          categorySlug: await categorySlug(client, values.categoryId),
        },
        "publish",
      );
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

  const phones = hostPhonesOf(rows);
  const hostsByPhone = new Map<string, BulkHost>();
  if (phones.length > 0) {
    // The database matches each phone itself (only verified, active hosts come back, and only the last
    // 4 digits of a number), so one number per call, ten calls at a time.
    for (let i = 0; i < phones.length; i += 10) {
      const batch = phones.slice(i, i + 10);
      const found = await Promise.all(
        batch.map((phone) => findHosts(client, { phones: [phone], limit: 1 })),
      );
      batch.forEach((phone, index) => {
        const host = found[index]?.[0];
        if (host) {
          hostsByPhone.set(phone, {
            id: host.id,
            firstName: host.first_name,
            lastInitial: host.last_initial,
            gender: host.gender,
          });
        }
      });
    }
  }
  return {
    now: new Date(),
    cities: new Map(cities.data.map((c) => [c.slug.toLowerCase(), { id: c.id, slug: c.slug }])),
    categories: new Map(
      categories.data.map((c) => [c.slug.toLowerCase(), { id: c.id, slug: c.slug }]),
    ),
    hostsByPhone,
  };
}

/** A row as the browser shows it back: no ids of hosts beyond what the ambassador typed. */
export interface BulkRowReport {
  row: number;
  ok: boolean;
  errors: { column: string; code: string }[];
  host: string | null;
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
        host: personName({
          first_name: result.host.firstName,
          last_initial: result.host.lastInitial,
        }),
        title: result.plan.title,
        startsAt: result.plan.startsAt,
      }
    : {
        row: result.row,
        ok: false,
        errors: result.errors.map((e) => ({ column: e.column, code: e.code })),
        host: null,
        title: null,
        startsAt: null,
      };
}

export interface BulkDryRun {
  rows: BulkRowReport[];
  okCount: number;
  errorCount: number;
}

/** Dry run: validates every row against the live data and creates nothing. */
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
 * Creates the valid rows, one at a time, and leaves the bad rows alone. The rows are validated again here
 * (the dry run is only a preview), and the database refuses a repeat of a plan that already exists, so
 * sending the same file twice creates nothing the second time.
 */
export const createBulkPlansAction = withActionContext(
  "admin.createBulkPlans",
  async (input: unknown): Promise<AdminActionResult<BulkDryRun & { createdCount: number }>> => {
    const parsed = bulkSubmissionSchema.safeParse(input);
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
