// Picks the backend. With VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set (see .env.example) the app
// uses Supabase auth + the multi-tenant database in supabase/migrations. Without them it falls back to a
// local demo backend that keeps accounts in this browser only, so the app still runs with no setup.
//
// Both backends expose the same interface:
//   mode                          "supabase" | "local"
//   getWorkspace()                -> { user, tenant, role, isFounder } | null when signed out
//   signUp({email,password,fullName,company,edition,phone,country,seedMode}) -> { needsConfirm }
//   signIn(email,password) · signOut() · resetPassword(email) · updatePassword(pw)
//   onChange(cb(event))           -> unsubscribe
//   loadSnapshot(tenantId) · saveSnapshot(tenantId, snapshot) · touch()
//   founderOverview() -> { tenants, members } · founderSetTenant(id, { status, plan, trial_ends_at, notes })
let cached = null;
export function getBackend() {
  if (!cached) {
    const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    cached = url && key
      ? import("./supabase.js").then(m => m.createSupabaseBackend(url, key))
      : import("./local.js").then(m => m.createLocalBackend());
  }
  return cached;
}
