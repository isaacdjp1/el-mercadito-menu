import "server-only";
import { db } from "./db";

/**
 * Account and sign-in audit trail. `employeeId` is whose account it concerns,
 * `actorId` who did it (null when anonymous, e.g. a failed sign-in).
 * Never pass passwords, tokens or other secrets in `details`.
 */
export async function audit(
  employeeId: string | null,
  actorId: string | null,
  action: string,
  details: Record<string, unknown> | null,
) {
  await db().insert("staff_audit_log", {
    employee_id: employeeId,
    actor_id: actorId,
    action,
    details,
    created_at: new Date().toISOString(),
  });
}
