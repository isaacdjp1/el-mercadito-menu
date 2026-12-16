import { getStaff } from "@/lib/server/auth";
import { demoBus } from "@/lib/server/db/demo";
import { isDemoMode } from "@/lib/server/env";

/**
 * Demo-mode realtime: a Server-Sent Events stream of table changes from the
 * in-process database. In Supabase mode clients use Supabase Realtime instead.
 */
/** Tables whose changes anyone may hear about (no row data is ever sent). */
const PUBLIC_TABLES = new Set(["products", "extras", "extra_links", "categories", "modifier_options", "app_settings", "*"]);

export async function GET(req: Request) {
  if (!isDemoMode()) return new Response("Use Supabase Realtime", { status: 404 });
  // Customers (no session) get menu-change pings only; staff get everything.
  const isStaff = !!(await getStaff());
  const bus = demoBus();
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (data: unknown) => {
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const onChange = (e: { table?: string }) => {
        if (isStaff || (e.table && PUBLIC_TABLES.has(e.table))) send({ table: e.table });
      };
      bus.on("change", onChange);
      const ping = setInterval(() => send({ ping: Date.now() }), 20000);
      send({ hello: true });
      cleanup = () => {
        clearInterval(ping);
        bus.off("change", onChange);
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
