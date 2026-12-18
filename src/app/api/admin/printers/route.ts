import { requireStaff } from "@/lib/server/auth";
import { handle } from "@/lib/server/http";
import { createPrinter, createPrinterSchema, listPrinters } from "@/lib/server/printing";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return listPrinters();
  });
}

/** Registers a kitchen printer and returns its one-time pairing code. */
export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return createPrinter(staff, createPrinterSchema.parse(await req.json()));
  });
}
