import "server-only";
import { HttpError } from "@/lib/server/http";

/**
 * The setup endpoints accept only same-origin JSON. A cross-site page can't
 * send application/json without a CORS preflight (which these routes don't
 * answer), and a mismatching Origin is refused outright.
 */
export function assertSameOriginJson(req: Request) {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    throw new HttpError(415, "Send JSON", "BAD_CONTENT_TYPE");
  const origin = req.headers.get("origin");
  if (origin) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    let ok = false;
    try {
      ok = !!host && new URL(origin).host === host;
    } catch {}
    if (!ok) throw new HttpError(403, "Cross-site request refused", "BAD_ORIGIN");
  }
}
