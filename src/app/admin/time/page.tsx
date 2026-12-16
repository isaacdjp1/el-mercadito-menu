import type { Metadata } from "next";
import { AttendanceAdmin } from "./attendance-admin";

export const metadata: Metadata = { title: "Hours & attendance" };

/** Boss only (guarded by the admin layout and the API). */
export default function AttendancePage() {
  return <AttendanceAdmin />;
}
