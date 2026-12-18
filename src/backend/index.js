// Picks the backend.
//   Supabase  : VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set (see .env.example). The real, multi-tenant service.
//   Local demo: accounts and data live in this browser only and are NOT secure. Used in development, or in a
//               production build only when VITE_DEMO_MODE=1 is set on purpose.
//   Not set up: a production build with neither. The public demo and landing page still work; sign-in and
//               sign-up say plainly that accounts are not available, instead of quietly storing customers'
//               details in their own browser.
//
// Every backend exposes the same interface:
//   mode                          "supabase" | "local" | "unconfigured"
//   getWorkspace()                -> { user, tenant, role, isFounder } | null when signed out
//   signUp({email,password,fullName,company,edition,phone,country,seedMode,inviteToken}) -> { needsConfirm }
//   signIn(email,password) · signOut() · resetPassword(email) · updatePassword(pw)
//   onChange(cb(event))           -> unsubscribe
//   loadSnapshot(tenantId) -> { snapshot, version } | null · saveSnapshot(tenantId, snapshot, expectedVersion) -> version
//   snapshotVersion(tenantId) · touch()
//   inviteInfo(token) · acceptInvite(token) · listTeam() · inviteAndSend(email, role) · resendInvite(id)
//   createInvite(email, role) · revokeInvite(id) · removeMember(userId) · setMemberRole(userId, role)
//   founderOverview() -> { tenants, members } · founderSetTenant(id, { status, plan, trial_ends_at, notes })
export const NOT_SET_UP = "Accounts are not set up on this site yet. The site owner needs to connect the database (see the README).";

function createUnconfiguredBackend() {
  const no = async () => { throw new Error(NOT_SET_UP); };
  return { mode: "unconfigured", getWorkspace: async () => null, onChange: () => () => {}, inviteInfo: async () => ({ valid: false }),
    signUp: no, signIn: no, signOut: async () => {}, resetPassword: no, updatePassword: no, acceptInvite: no };
}

let cached = null;
export function getBackend() {
  if (!cached) {
    const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    const demoOk = import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "1";
    cached = url && key ? import("./supabase.js").then(m => m.createSupabaseBackend(url, key))
      : demoOk ? import("./local.js").then(m => m.createLocalBackend())
      : Promise.resolve(createUnconfiguredBackend());
  }
  return cached;
}
