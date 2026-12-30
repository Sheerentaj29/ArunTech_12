// ─── Next.js instrumentation hook ────────────────────────────────────────
// Runs once per server start. On the nodejs runtime it installs the
// portable storage-path resolution (see src/lib/portable-fs.ts): uploaded
// assets stored with absolute paths from other machines are re-resolved
// against the project root, so a downloaded project renders every shipped
// photo, drawing, certificate and logo without manual path fixes.
//
// The shim lives in a server-only module that is imported dynamically —
// nothing node-specific is statically imported here, so the edge runtime
// bundle stays clean.
//
// It also performs a boot-time database connection check and stores the
// result on globalThis so /api/health can report the exact error (Prisma
// engine load failures crash the request worker before a route handler
// can respond — surfacing the state at boot makes the cause visible).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installPortableFs } = await import("./lib/portable-fs");
  installPortableFs();

  try {
    const { db } = await import("./lib/db");
    const started = Date.now();
    await db.$connect();
    const g = globalThis as unknown as {
      __dbBootCheck?: { ok: boolean; ms: number; error: string | null }
    };
    g.__dbBootCheck = { ok: true, ms: Date.now() - started, error: null };
    console.log(`[boot] database connection OK in ${Date.now() - started}ms`);
  } catch (e) {
    const g = globalThis as unknown as {
      __dbBootCheck?: { ok: boolean; ms: number; error: string | null }
    };
    g.__dbBootCheck = {
      ok: false,
      ms: -1,
      error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 500) : String(e).slice(0, 500),
    };
    console.error("[boot] database connection FAILED:", e);
  }
}
