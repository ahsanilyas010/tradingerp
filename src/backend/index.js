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
//   getWorkspace()                -> { user, tenant, role, isFounder, emailVerified, settings } | null when signed out
//   signUp({email,password,fullName,company,edition,phone,country,seedMode,inviteToken}) -> { needsConfirm }
//   signIn(email,password) · signOut() · resetPassword(email) · openResetLink(token) · updatePassword(pw)
//   sendVerifyEmail() · confirmEmail(token) -> true when the address is now confirmed
//   saveProfile(name, settings) · changePassword(email, current, next)   the signed-in person's own (My settings)
//   onChange(cb(event))           -> unsubscribe
//   loadSnapshot(tenantId) -> { snapshot, version } | null · saveSnapshot(tenantId, snapshot, expectedVersion) -> version
//   snapshotVersion(tenantId) · touch()
//   inviteInfo(token) · acceptInvite(token) · listTeam() · inviteAndSend(email, role) · resendInvite(id)
//   createInvite(email, role) · revokeInvite(id) · removeMember(userId) · setMemberRole(userId, role)
//   siteSettings() -> what the founder changed (lib/site.js); works signed out
//   founderSiteSettings() -> { public, private, updated_at } · founderSaveSiteSettings(public, private)
//   founderOverview() -> { tenants, members } · founderSetTenant(id, { status, plan, trial_ends_at, notes })
//   reportFailure(failure) (lib/failures.js); works signed out, and throws when it did not arrive
//   founderFailures() -> what failed for whom, newest first · founderClearFailure(kind)
export const NOT_SET_UP = "Accounts are not set up on this site yet. The site owner needs to connect the database (see the README).";

function createUnconfiguredBackend() {
  const no = async () => { throw new Error(NOT_SET_UP); };
  return { mode: "unconfigured", siteSettings: async () => ({}), getWorkspace: async () => null, onChange: () => () => {}, inviteInfo: async () => ({ valid: false }),
    signUp: no, signIn: no, signOut: async () => {}, resetPassword: no, openResetLink: no, updatePassword: no, sendVerifyEmail: no, confirmEmail: no, acceptInvite: no, reportFailure: no };
}

// Chooses and loads the backend for a given environment (kept separate from import.meta.env so it can be tested).
export function pickBackend(env, load = {
  supabase: (u, k) => import("./supabase.js").then(m => m.createSupabaseBackend(u, k)),
  local: () => import("./local.js").then(m => m.createLocalBackend()),
  none: async () => createUnconfiguredBackend(),
}) {
  const url = env.VITE_SUPABASE_URL, key = env.VITE_SUPABASE_ANON_KEY;
  const demoOk = env.DEV || env.VITE_DEMO_MODE === "1";
  return url && key ? load.supabase(url, key) : demoOk ? load.local() : load.none();
}

// The backend is loaded once and shared, but a failed load (for example a dropped connection while fetching the
// Supabase chunk) is not remembered: the next call tries again.
export function makeGetBackend(pick) {
  let cached = null;
  return () => {
    if (!cached) { const p = pick(); cached = p; p.catch(() => { if (cached === p) cached = null; }); }
    return cached;
  };
}
export const getBackend = makeGetBackend(() => pickBackend(import.meta.env));
