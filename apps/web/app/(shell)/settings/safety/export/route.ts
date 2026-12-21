import { withRequestContext } from "@/lib/log";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { exportMyData } from "@mahol/db";
import { NextResponse, type NextRequest } from "next/server";
import { EXPORT_FAILED_PATH, exportFileName } from "../_lib/export";

// Per user, never cacheable.
export const dynamic = "force-dynamic";

/**
 * GET /settings/safety/export: "Download my data" (S18, W2.8 M5). `export_my_data()` runs with the
 * person's own session and returns only their data; this streams it back as a JSON attachment. A
 * plain link, so it works without JavaScript. The proxy sends signed-out visitors to sign in first.
 * On failure (e.g. `account_inactive` after deletion) it goes back to the settings page with a notice.
 */
export const GET = withRequestContext("/settings/safety/export", async (request: NextRequest) => {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.redirect(new URL("/sign-in", request.url), 303);
  try {
    const doc = await exportMyData(supabase);
    return new NextResponse(`${JSON.stringify(doc, null, 2)}\n`, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFileName(doc.exported_at)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.redirect(new URL(EXPORT_FAILED_PATH, request.url), 303);
  }
});
