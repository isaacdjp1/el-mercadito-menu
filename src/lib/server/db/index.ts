import "server-only";
import { isDemoMode } from "../env";
import { demoDb } from "./demo";
import { supabaseDb } from "./supabase";
import type { Db } from "./types";

export function db(): Db {
  return isDemoMode() ? demoDb : supabaseDb;
}
export type { Db } from "./types";
