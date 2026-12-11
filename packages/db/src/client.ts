import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

/** A Supabase client typed with the Mahol schema. Never construct one with the service-role key in client code. */
export type MaholClient = SupabaseClient<Database>;

type PublicSchema = Database["public"];

export type TableRow<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type ViewRow<T extends keyof PublicSchema["Views"]> = PublicSchema["Views"][T]["Row"];
export type DbEnum<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];

export type PlanRow = TableRow<"plans">;
export type PlanMemberRow = TableRow<"plan_members">;
export type PlanPrivateRow = TableRow<"plan_private">;
export type PublicProfileRow = ViewRow<"public_profiles">;

export type PlanAudience = DbEnum<"plan_audience">;
export type PlanStatus = DbEnum<"plan_status">;
export type MemberStatus = DbEnum<"member_status">;
export type JoinMode = DbEnum<"join_mode">;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
