import { z } from "zod";
import { homeFor, login } from "@/lib/server/auth";
import { handle } from "@/lib/server/http";

const schema = z
  .object({
    identifier: z.string().trim().min(3).max(200).optional(),
    email: z.string().trim().min(3).max(200).optional(), // older clients
    password: z.string().min(1).max(200),
  })
  .refine((b) => b.identifier || b.email, { message: "Enter your email or username" });

export async function POST(req: Request) {
  return handle(async () => {
    const b = schema.parse(await req.json());
    const staff = await login((b.identifier ?? b.email)!, b.password);
    return { staff, redirect: staff.must_change_password ? "/account/password" : homeFor(staff.role) };
  });
}
