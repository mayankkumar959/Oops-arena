export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Network RTT only. Deliberately imports no store, auth session or SQL driver.
export function GET() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store, max-age=0" } });
}
