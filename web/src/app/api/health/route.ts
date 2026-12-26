// GET /api/health: verifies the app can reach Supabase.
// Reads only the public categories table, so it works without a session.
import { connection, NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";

export async function GET() {
  // Always run per request (never prerendered at build time). Must stay outside
  // the try/catch so Next.js can handle its own control flow.
  await connection();
  const headers = { "Cache-Control": "no-store" };

  try {
    const supabase = await createClient();
    const { count, error } = await supabase
      .from("categories")
      .select("id", { count: "exact", head: true });

    if (error) {
      console.error(JSON.stringify({ event: "health_check_failed", error: error.message }));
      return NextResponse.json(
        { status: "error", database: "unreachable" },
        { status: 503, headers },
      );
    }

    return NextResponse.json(
      { status: "ok", database: "reachable", categories: count },
      { headers },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ event: "health_check_failed", error: message }));
    return NextResponse.json(
      { status: "error", database: "misconfigured" },
      { status: 503, headers },
    );
  }
}
