import { withRequestContext } from "@/lib/log";
import { supabasePublicEnv } from "@/lib/supabase/env";
import { isCityRegion, type CityEntry } from "@mahol/core";
import type { Database } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";

/**
 * GET /api/cities: the open cities, for the city picker. Fetched when the picker opens, so no page carries 200
 * cities it may never show. The same for everybody (public reference data, read without a session), so it can be
 * cached; a minute at most, so a city an admin adds or switches off shows soon. Choosing one is checked again by
 * the database.
 */
export const GET = withRequestContext("/api/cities", async () => {
  const { url, key } = supabasePublicEnv();
  const client = createClient<Database>(url, key, { auth: { persistSession: false } });
  const { data, error } = await client
    .from("cities")
    .select("id, slug, name_en, name_ur, region, aliases, is_focus")
    .eq("is_live", true)
    .order("name_en");
  if (error) throw error;
  const cities = data.map((c): CityEntry => ({
    id: c.id,
    slug: c.slug,
    en: c.name_en,
    ur: c.name_ur,
    region: isCityRegion(c.region) ? c.region : null,
    aliases: c.aliases,
    focus: c.is_focus,
  }));
  return Response.json(
    { cities },
    { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
  );
});
