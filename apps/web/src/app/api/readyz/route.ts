export const dynamic = "force-dynamic";

let lastError: string | null = null;

export async function GET() {
  try {
    const { databaseReady } = await import("@/db/readiness");
    await databaseReady();
    lastError = null;
    return new Response(null, { status: 200 });
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (text !== lastError) {
      lastError = text;
      console.warn(`[readyz] not ready: ${text}`);
    }
    return new Response(null, { status: 503 });
  }
}
