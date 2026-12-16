import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { readSupabaseEnv } from "@/lib/supabase-env";

/**
 * Keeps the Supabase Auth session cookie fresh on staff routes.
 * In demo mode (no Supabase env) it does nothing.
 */
export async function proxy(request: NextRequest) {
  const env = readSupabaseEnv();
  if (!env) return NextResponse.next();
  const { url, anonKey } = env;

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}

export const config = {
  matcher: ["/admin/:path*", "/kitchen/:path*", "/barista/:path*", "/cashier/:path*", "/time/:path*", "/manage/:path*", "/account/:path*", "/login/:path*", "/setup/:path*", "/api/:path*"],
};
