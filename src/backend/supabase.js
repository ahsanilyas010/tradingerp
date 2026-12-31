// Supabase backend. All isolation is enforced in the database (row-level security), not here.
export async function createSupabaseBackend(url, anonKey, clientFactory) {
  const createClient = clientFactory || (await import("@supabase/supabase-js")).createClient;
  const sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  // A login the server no longer accepts (revoked, deleted, expired for good) is not a network problem: mark it so the
  // app can sign the person out instead of retrying forever.
  const isAuthError = (error) => error?.status === 401 || error?.code === "PGRST301" || error?.code === "PGRST303" || /jwt|invalid token|not authenticated|user from sub claim|user not found/i.test(String(error?.message || ""));
  const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) { const e = new Error(error.message); e.auth = isAuthError(error); throw e; } return data; };
  const friendly = e => { const m = String(e?.message || e); return /invalid login credentials/i.test(m) ? "Wrong email or password." : /email not confirmed/i.test(m) ? "Please confirm your email first. Check your inbox for the link." : /already registered/i.test(m) ? "An account with this email already exists. Sign in instead." : /database error saving new user/i.test(m) ? "We could not create the account. If you were invited, the invitation may have expired or been sent to a different email address." : /rate limit/i.test(m) ? "Too many attempts. Please wait a minute and try again." : m; };
  const NO_EMAIL = "Email delivery is not set up on the server yet. Share the invite link instead.";
  // Calls the edge function as the signed-in user. { missing: true } means it is not deployed or unreachable.
  const callSendInvite = async body => {
    const { data, error } = await sb.functions.invoke("tradedesk-invite", { body });
    if (!error) return data;
    if (error.name === "FunctionsHttpError") {
      let payload = null; try { payload = await error.context.clone().json(); } catch { /* not JSON */ }
      if (error.context.status === 404 && (payload?.code === "NOT_FOUND" || !payload?.error)) return { missing: true };
      throw new Error(payload?.error || `Could not send the invitation (${error.context.status}).`);
    }
    return { missing: true };                       // relay or network error
  };
  // Calls the tradedesk-mail edge function (password reset and confirm-your-email links).
  const NO_MAIL = "We cannot send emails at the moment. Please contact us for help.";
  const callMail = async body => {
    const { error } = await sb.functions.invoke("tradedesk-mail", { body });
    if (!error) return;
    let payload = null; if (error.name === "FunctionsHttpError") { try { payload = await error.context.clone().json(); } catch { /* not JSON */ } }
    throw new Error(payload?.error || NO_MAIL);
  };
  // The welcome email of the founder dashboard (tradedesk-welcome edge function).
  const callWelcome = async body => {
    const { data, error } = await sb.functions.invoke("tradedesk-welcome", { body });
    if (!error) return data;
    let payload = null; if (error.name === "FunctionsHttpError") { try { payload = await error.context.clone().json(); } catch { /* not JSON */ } }
    throw new Error(payload?.error || (error.context?.status === 404 ? "The welcome email is not set up on the server yet." : "We could not reach the server. Please try again."));
  };
  return {
    mode: "supabase",
    async getWorkspace() {
      const { data, error } = await sb.auth.getSession();
      const session = data?.session;
      // With no connection an hour-old login cannot be renewed. That is not the same as being signed out.
      if (!session && error?.name === "AuthRetryableFetchError") throw new Error("No connection");
      if (!session) return null;
      const w = await rpc("my_workspace");
      const u = session.user;
      return { user: { id: u.id, email: u.email, name: w?.full_name || u.user_metadata?.full_name || u.email }, tenant: w?.tenant || null, role: w?.role || null, isFounder: !!w?.is_founder, emailVerified: w?.email_verified !== false, settings: w?.settings || {} };
    },
    async signUp({ email, password, fullName, company, edition, phone, country, seedMode, inviteToken }) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin, data: { app: "tradedesk", full_name: fullName, company, edition, phone, country, seed_mode: seedMode, invite_token: inviteToken || undefined } } });
      if (error) throw new Error(friendly(error));
      // An existing email returns a user with no identities when email confirmation is on.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error(friendly("already registered"));
      if (data.session) callMail({ action: "verify" }).catch(() => {});   // the workspace shows a reminder with "Send the link"
      return { needsConfirm: !data.session };
    },
    async signIn(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw new Error(friendly(error)); },
    async signOut() { await sb.auth.signOut(); },
    // Our own email, not Supabase's: the project's email template and redirect address may belong to another app.
    async resetPassword(email) { await callMail({ action: "reset", email }); },
    async openResetLink(token) { const { error } = await sb.auth.verifyOtp({ type: "recovery", token_hash: token }); if (error) throw new Error(/expired|invalid/i.test(error.message) ? "This link has expired or was already used. Please ask for a new one." : friendly(error)); },
    async sendVerifyEmail() { await callMail({ action: "verify" }); },
    async confirmEmail(token) { return rpc("confirm_email", { p_token: token }); },
    async saveProfile(name, settings) { await rpc("save_my_profile", { p_name: name, p_settings: settings }); },
    // Asks for the current password, so an unlocked computer is not enough to take over a login.
    async changePassword(email, current, next) {
      const { error } = await sb.auth.signInWithPassword({ email, password: current });
      if (error) throw new Error(/invalid login credentials/i.test(error.message) ? "Your current password is not correct." : friendly(error));
      await this.updatePassword(next);
    },
    async updatePassword(password) { const { error } = await sb.auth.updateUser({ password }); if (error) throw new Error(friendly(error)); },
    // Do not call back into Supabase from inside this callback; the app defers its work.
    onChange(cb) { const { data } = sb.auth.onAuthStateChange((event) => cb(event)); return () => data.subscription.unsubscribe(); },
    // Snapshots are versioned: a save only succeeds if it was made from the latest version (see 002_staff_invites.sql).
    async loadSnapshot(tenantId) { const { data, error } = await sb.from("tenant_data").select("snapshot,version").eq("tenant_id", tenantId).maybeSingle(); if (error) throw new Error(error.message); return data ? { snapshot: data.snapshot, version: data.version } : null; },
    async saveSnapshot(tenantId, snapshot, expected) {
      const { data, error } = await sb.rpc("save_snapshot", { p_tenant: tenantId, p_snapshot: snapshot, p_expected: expected || 0 });
      if (error) { const c = error.code === "40001" || /conflict/i.test(error.message); const e = new Error(c ? "A colleague saved changes to this workspace." : error.message); e.conflict = c; throw e; }
      return data;
    },
    async snapshotVersion(tenantId) { return rpc("snapshot_version", { p_tenant: tenantId }); },
    async inviteInfo(token) { return rpc("invite_info", { p_token: token }); },
    async acceptInvite(token) { await rpc("accept_invite", { p_token: token }); },
    async listTeam() { return rpc("list_team"); },
    async createInvite(email, role) { return rpc("create_invite", { p_email: email, p_role: role }); },
    // Create an invite and email it through the tradedesk-invite edge function. If that function is not deployed the
    // invite is still created and the person is told to share the link by hand. Returns { invite, emailed, error }.
    async inviteAndSend(email, role) {
      const r = await callSendInvite({ email, role });
      if (!r.missing) return { invite: r.invite, emailed: !!r.emailed, error: r.error || null };
      return { invite: await rpc("create_invite", { p_email: email, p_role: role }), emailed: false, error: NO_EMAIL };
    },
    async resendInvite(id) {
      const r = await callSendInvite({ invite_id: id });
      if (r.missing) throw new Error(NO_EMAIL);
      return { invite: r.invite, emailed: !!r.emailed, error: r.error || null };
    },
    async revokeInvite(id) { await rpc("revoke_invite", { p_id: id }); },
    async removeMember(userId) { await rpc("remove_member", { p_user: userId }); },
    async setMemberRole(userId, role) { await rpc("set_member_role", { p_user: userId, p_role: role }); },
    async touch() { await rpc("touch_member"); },
    async siteSettings() { return rpc("site_settings"); },
    async founderSiteSettings() { return rpc("founder_site_settings"); },
    async founderSaveSiteSettings(pub, priv) { await rpc("founder_save_site_settings", { p_public: pub, p_private: priv }); },
    async founderOverview() { return rpc("founder_overview"); },
    async founderWelcome(action, tenant, to) { return callWelcome({ action, tenant, to }); },
    async founderSetTenant(id, p) { await rpc("founder_set_tenant", { p_tenant: id, p_status: p.status ?? null, p_plan: p.plan ?? null, p_trial_ends: p.trial_ends_at ?? null, p_notes: p.notes ?? null }); },
  };
}
