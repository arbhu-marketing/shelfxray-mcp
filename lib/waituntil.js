// Run background work after the HTTP response has been sent (Vercel waitUntil), without adding a dependency.
// Same mechanism @vercel/functions uses: the platform exposes the request context on a well-known global symbol.
// If it is missing (local dev, other hosts) we fall back to awaiting the work, bounded by timeoutMs, so nothing is lost.
export function runAfterResponse(work, timeoutMs = 800) {
  const p = Promise.resolve().then(work).catch(() => {});
  const ctx = globalThis[Symbol.for("@vercel/request-context")]?.get?.();
  if (typeof ctx?.waitUntil === "function") { try { ctx.waitUntil(p); return null; } catch { /* fall through */ } }
  return Promise.race([p, new Promise((r) => setTimeout(r, timeoutMs))]);
}
