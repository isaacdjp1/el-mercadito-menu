import { handle } from "@/lib/server/http";
import { connectionStatus, ensureDemoSetupCode, setupState } from "@/lib/server/setup";

/**
 * Public: is the first-time setup open, and is the server really connected?
 * Answers only booleans and short messages — never keys, codes or accounts.
 */
export async function GET() {
  return handle(async () => {
    const connection = await connectionStatus();
    let needed: boolean | null = null;
    try {
      needed = (await setupState()).needed;
    } catch {
      needed = null;
    }
    if (needed) await ensureDemoSetupCode();
    return { needed, connection: needed === false ? { mode: connection.mode } : connection };
  });
}
