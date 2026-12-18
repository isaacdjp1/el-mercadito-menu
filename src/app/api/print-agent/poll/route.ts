import { handle } from "@/lib/server/http";
import { agentInfoSchema, agentPoll, deviceFromRequest } from "@/lib/server/printing";

/** Kitchen Print Agent heartbeat: reports itself, receives its config and claims due jobs. */
export async function POST(req: Request) {
  return handle(async () => {
    const device = await deviceFromRequest(req);
    const body = await req.json().catch(() => ({}));
    return agentPoll(device, agentInfoSchema.parse(body ?? {}));
  });
}
