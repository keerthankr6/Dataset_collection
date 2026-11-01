import { createClient } from "@supabase/supabase-js";

// Server-only client (uses the secret service-role key).
export function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
}
