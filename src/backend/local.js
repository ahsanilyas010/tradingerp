// Local demo backend: accounts, tenants and data live in this browser's localStorage. It mirrors the
// Supabase backend so the whole sign-up, workspace and founder flow can be tried with no setup.
// NOT secure and NOT shared between devices. Production uses Supabase (see supabase.js).
import { readSite } from "../lib/site.js";

const K = { site: "td.local.site", invites: "td.local.invites", users: "td.local.users", tenants: "td.local.tenants", members: "td.local.members", founders: "td.local.founders", session: "td.local.session", data: id => `td.local.data.${id}` };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const norm = e => String(e || "").trim().toLowerCase();
const DAY = 864e5;
const ROLE_IDS = ["admin", "member", "accounts", "sales", "storekeeper", "viewer"];   // assignable roles (see lib/access.js)

export const LOCAL_FOUNDER = { email: "founder@tradedesk.demo", password: "Founder#2026" };

async function hash(password, salt) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${password}`));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// A handful of fictional customers so the founder dashboard has something to show in demo mode.
function seedDemoCustomers() {
  const rows = [
    ["Al-Barkat Traders", "distribution", "growth", "active", 160, 3], ["Lahore Lighting House", "importer", "starter", "active", 140, 2], ["Metro Fresh Mart", "retail", "growth", "active", 120, 6],
    ["Karachi Spice Merchants", "wholesale", "starter", "active", 95, 2], ["Pixel Bridge Agency", "services", "starter", "trial", 11, 1], ["Hattar Moulds & Plastics", "manufacturing", "enterprise", "active", 80, 9],
    ["Indus Brake & Clutch", "automotive", "growth", "active", 70, 5], ["Java Link Exports", "exporter", "growth", "active", 52, 3], ["Faisalabad Fabrics Co.", "wholesale", "trial", "trial", 9, 1],
    ["Quetta Dry Fruit House", "distribution", "trial", "trial", 5, 1], ["Sialkot Sports Imports", "importer", "trial", "trial", 2, 1], ["City Pharmacy Chain", "retail", "starter", "suspended", 130, 4],
    ["Gujrat Fan Works", "manufacturing", "starter", "cancelled", 110, 2], ["Nova Tutoring Services", "services", "trial", "trial", 18, 1],
  ];
  const names = ["Imran Khalid", "Sana Mirza", "Usman Raza", "Ayesha Siddiqui", "Fahad Butt", "Hina Qureshi", "Kamran Shah", "Nadia Javed", "Omar Farooq", "Rabia Hussain", "Saad Iqbal", "Zara Malik", "Asad Chaudhry", "Maria Aslam"];
  const now = Date.now(), tenants = [], members = [];
  rows.forEach(([name, edition, plan, status, age, n], i) => {
    const id = `demo-${i + 1}`, created = now - age * DAY, slug = name.toLowerCase().replace(/[^a-z]+/g, "");
    const active = status === "active" ? 1 + (i % 4) : status === "trial" ? 2 + i : 40 + i;
    tenants.push({ id, name, edition, seed_mode: i % 3 ? "blank" : "sample", plan, status, trial_ends_at: new Date(created + 14 * DAY).toISOString(), created_at: new Date(created).toISOString(), country: "Pakistan", phone: `+92 3${i % 5}0 55${String(i).padStart(2, "0")}001`, notes: status === "suspended" ? "Payment overdue" : "", demo: true, stats: { invoices: status === "trial" ? 3 + i * 2 : 120 + i * 37, customers: status === "trial" ? 4 + i : 30 + i * 6, data_kb: 40 + i * 25 }, last_seen_hours: active });
    for (let m = 0; m < n; m++) members.push({ tenant_id: id, user_id: `${id}-u${m}`, email: `${m ? names[(i + m) % names.length].split(" ")[0].toLowerCase() : names[i].split(" ")[0].toLowerCase()}@${slug}.demo`, full_name: m ? names[(i + m) % names.length] : names[i], role: m ? "member" : "owner", created_at: new Date(created + m * DAY).toISOString(), last_seen_at: status === "cancelled" ? new Date(now - 60 * DAY).toISOString() : new Date(now - (active + m * 7) * 3600e3).toISOString() });
  });
  return { tenants, members };
}

export async function createLocalBackend() {
  const subs = new Set(); const emit = ev => subs.forEach(cb => cb(ev));
  async function init() {
    if (read(K.users, null)) return;
    const { tenants, members } = seedDemoCustomers(); const salt = uid(); const id = uid();
    write(K.users, [{ id, email: LOCAL_FOUNDER.email, name: "Founder", salt, hash: await hash(LOCAL_FOUNDER.password, salt) }]);
    write(K.founders, [id]); write(K.tenants, tenants); write(K.members, members);
  }
  await init();

  const sessionUser = () => { const id = localStorage.getItem(K.session); return id ? read(K.users, []).find(u => u.id === id) || null : null; };
  const readData = id => { const d = read(K.data(id), null); return d ? (d.snapshot ? d : { snapshot: d, version: 1 }) : null; };   // older entries were a bare snapshot
  const tenantStatsFor = t => { const snap = readData(t.id)?.snapshot; if (!snap) return t.stats || { invoices: 0, customers: 0, data_kb: 0 }; return { invoices: snap.db?.invoices?.length || 0, customers: snap.db?.customers?.length || 0, data_kb: Math.round(JSON.stringify(snap).length / 1024) }; };
  const myMembership = () => { const me = sessionUser(); const mem = me && read(K.members, []).find(m => m.user_id === me.id); if (!mem) throw new Error("not authorized"); return { me, mem }; };
  const needFounder = () => { const u = sessionUser(); if (!u || !read(K.founders, []).includes(u.id)) throw new Error("not authorized"); };
  const site = () => readSite(read(K.site, {}).public);
  const INVITE_BAD = "This invitation is invalid, has expired, or was sent to a different email address.";
  const findInvite = (token, email) => read(K.invites, []).find(i => i.token === token && !i.accepted_at && new Date(i.expires_at) > new Date() && norm(i.email) === norm(email));
  const isOpen = t => t.status === "active" || (t.status === "trial" && new Date(t.trial_ends_at) > new Date());

  return {
    mode: "local",
    async getWorkspace() {
      const u = sessionUser(); if (!u) return null;
      const m = read(K.members, []).find(x => x.user_id === u.id);
      const t = m ? read(K.tenants, []).find(x => x.id === m.tenant_id) : null;
      const { notes, stats, demo, last_seen_hours, ...pub } = t || {};
      return { user: { id: u.id, email: u.email, name: m?.full_name || u.name || u.email }, tenant: t ? { ...pub, open: isOpen(t) } : null, role: m?.role || null, isFounder: read(K.founders, []).includes(u.id), emailVerified: true, settings: m?.settings || {} };
    },
    async signUp({ email, password, fullName, company, edition, phone, country, seedMode, inviteToken }) {
      email = norm(email); const users = read(K.users, []);
      if (users.some(u => u.email === email)) throw new Error("An account with this email already exists. Sign in instead.");
      if (inviteToken) {
        const inv = findInvite(inviteToken, email); if (!inv) throw new Error(INVITE_BAD);
        const salt = uid(), id = uid(), now = new Date().toISOString();
        write(K.users, [...users, { id, email, name: fullName, salt, hash: await hash(password, salt) }]);
        write(K.members, [...read(K.members, []), { tenant_id: inv.tenant_id, user_id: id, email, full_name: fullName, role: inv.role, created_at: now, last_seen_at: now }]);
        write(K.invites, read(K.invites, []).map(i => (i.id === inv.id ? { ...i, accepted_at: now } : i)));
        localStorage.setItem(K.session, id); emit("SIGNED_IN");
        return { needsConfirm: false };
      }
      const salt = uid(), id = uid(), tid = uid(), now = new Date().toISOString();
      write(K.users, [...users, { id, email, name: fullName, salt, hash: await hash(password, salt) }]);
      write(K.tenants, [...read(K.tenants, []), { id: tid, name: company, edition, seed_mode: seedMode || "sample", plan: "trial", status: "trial", trial_ends_at: new Date(Date.now() + site().trialDays * DAY).toISOString(), created_at: now, country: country || "", phone: phone || "", notes: "" }]);
      write(K.members, [...read(K.members, []), { tenant_id: tid, user_id: id, email, full_name: fullName, role: "owner", created_at: now, last_seen_at: now }]);
      localStorage.setItem(K.session, id); emit("SIGNED_IN");
      return { needsConfirm: false };
    },
    async signIn(email, password) {
      const u = read(K.users, []).find(x => x.email === norm(email));
      if (!u || u.hash !== await hash(password, u.salt)) throw new Error("Wrong email or password.");
      localStorage.setItem(K.session, u.id); emit("SIGNED_IN");
    },
    async signOut() { localStorage.removeItem(K.session); emit("SIGNED_OUT"); },
    async resetPassword() { throw new Error("Password reset emails need the Supabase backend. In local demo mode, create a new account instead."); },
    async saveProfile(name, settings) { const { me } = myMembership(); write(K.members, read(K.members, []).map(m => (m.user_id === me.id ? { ...m, full_name: name.trim(), settings } : m))); },
    async changePassword() { throw new Error("Not available in local demo mode."); },
    async updatePassword() { throw new Error("Not available in local demo mode."); },
    async openResetLink() { throw new Error("Not available in local demo mode."); },
    async sendVerifyEmail() { throw new Error("Not available in local demo mode."); },
    async confirmEmail() { return false; },
    onChange(cb) { subs.add(cb); return () => subs.delete(cb); },
    async loadSnapshot(tid) { return readData(tid); },
    async saveSnapshot(tid, snap, expected) {
      const t = read(K.tenants, []).find(x => x.id === tid); if (!t || !isOpen(t)) throw new Error("This workspace is not open for writing.");
      const who = sessionUser(); if (read(K.members, []).some(m => m.tenant_id === tid && who && m.user_id === who.id && m.role === "viewer")) throw new Error("Viewers have read-only access.");
      const cur = readData(tid), have = cur ? cur.version : 0;
      if ((expected || 0) !== have) { const e = new Error("A colleague saved changes to this workspace."); e.conflict = true; throw e; }
      try { write(K.data(tid), { snapshot: snap, version: have + 1 }); } catch { throw new Error("Browser storage is full. Local demo mode keeps data in this browser only."); }
      return have + 1;
    },
    async snapshotVersion(tid) { return readData(tid)?.version ?? null; },
    async inviteInfo(token) { const i = read(K.invites, []).find(x => x.token === token && !x.accepted_at && new Date(x.expires_at) > new Date()); const t = i && read(K.tenants, []).find(x => x.id === i.tenant_id); return i && t ? { valid: true, company: t.name, email: i.email, role: i.role } : { valid: false }; },
    async acceptInvite(token) {
      const u = sessionUser(); if (!u) throw new Error("Sign in first.");
      if (read(K.members, []).some(m => m.user_id === u.id)) throw new Error("This login already belongs to a workspace.");
      const inv = findInvite(token, u.email); if (!inv) throw new Error(INVITE_BAD);
      const now = new Date().toISOString();
      write(K.members, [...read(K.members, []), { tenant_id: inv.tenant_id, user_id: u.id, email: u.email, full_name: u.name, role: inv.role, created_at: now, last_seen_at: now }]);
      write(K.invites, read(K.invites, []).map(i => (i.id === inv.id ? { ...i, accepted_at: now } : i)));
    },
    async listTeam() {
      const { me, mem } = myMembership(); const ms = read(K.members, []).filter(m => m.tenant_id === mem.tenant_id);
      const admin = mem.role === "owner" || mem.role === "admin";
      return { me: me.id, role: mem.role, members: ms.sort((a, b) => (b.role === "owner") - (a.role === "owner") || a.created_at.localeCompare(b.created_at)).map(({ tenant_id, ...m }) => m), invites: admin ? read(K.invites, []).filter(i => i.tenant_id === mem.tenant_id && !i.accepted_at && new Date(i.expires_at) > new Date()).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [] };
    },
    async createInvite(email, role) {
      const { mem } = myMembership(); const em = norm(email);
      if (mem.role !== "owner" && mem.role !== "admin") throw new Error("not authorized");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) throw new Error("Enter a valid email address.");
      if (!ROLE_IDS.includes(role)) throw new Error("Choose a role.");
      if (role === "admin" && mem.role !== "owner") throw new Error("Only the owner can invite an admin.");
      if (read(K.members, []).some(m => m.tenant_id === mem.tenant_id && norm(m.email) === em)) throw new Error("That person is already in your team.");   // only your own team: never reveal accounts elsewhere
      const open = read(K.invites, []).filter(i => i.tenant_id === mem.tenant_id && !i.accepted_at && new Date(i.expires_at) > new Date());
      // The same address again keeps its link (it may already be in an email); only the role and the 7 days change.
      const live = open.find(i => norm(i.email) === em);
      if (!live && read(K.members, []).filter(m => m.tenant_id === mem.tenant_id).length + open.length >= site().teamLimit) throw new Error("Team size limit reached.");   // only a NEW invitation counts against the limit, as in the database
      if (live && mem.role !== "owner" && (live.role === "admin" || role === "admin")) throw new Error("Only the owner can change an admin invitation.");
      const inv = live ? { ...live, role, expires_at: new Date(Date.now() + 7 * DAY).toISOString() }
        : { id: uid(), tenant_id: mem.tenant_id, email: em, role, token: (uid() + uid()).replace(/-/g, ""), created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * DAY).toISOString(), accepted_at: null };
      write(K.invites, [...read(K.invites, []).filter(i => !(i.tenant_id === mem.tenant_id && norm(i.email) === em && !i.accepted_at)), inv]);
      return { id: inv.id, email: em, role, token: inv.token, expires_at: inv.expires_at };
    },
    // Demo mode cannot send email: the invite is created and the link is shared by hand.
    async inviteAndSend(email, role) { return { invite: await this.createInvite(email, role), emailed: false, error: "Demo mode: no email is sent. Share the invite link instead." }; },
    async resendInvite() { throw new Error("Demo mode: no email is sent. Share the invite link instead."); },
    async revokeInvite(id) {
      const { mem } = myMembership(); const inv = read(K.invites, []).find(i => i.id === id && !i.accepted_at);
      if (!inv || inv.tenant_id !== mem.tenant_id || (mem.role !== "owner" && mem.role !== "admin")) throw new Error("not authorized");
      write(K.invites, read(K.invites, []).filter(i => i.id !== id));
    },
    async removeMember(userId) {
      const { me, mem } = myMembership(); if (mem.role !== "owner" && mem.role !== "admin") throw new Error("not authorized");
      const tm = read(K.members, []).find(m => m.tenant_id === mem.tenant_id && m.user_id === userId);
      if (!tm) throw new Error("That person is not in your team."); if (userId === me.id) throw new Error("You cannot remove yourself.");
      if (tm.role === "owner") throw new Error("The owner cannot be removed."); if (tm.role === "admin" && mem.role !== "owner") throw new Error("Only the owner can remove an admin.");
      write(K.members, read(K.members, []).filter(m => !(m.tenant_id === mem.tenant_id && m.user_id === userId)));
    },
    async setMemberRole(userId, role) {
      const { mem } = myMembership(); if (mem.role !== "owner" && mem.role !== "admin") throw new Error("Only the owner or an admin can change roles.");
      if (!ROLE_IDS.includes(role)) throw new Error("Choose a role.");
      const tm = read(K.members, []).find(m => m.tenant_id === mem.tenant_id && m.user_id === userId);
      if (!tm) throw new Error("That person is not in your team."); if (tm.role === "owner") throw new Error("The owner role cannot be changed.");
      if (mem.role === "admin" && (tm.role === "admin" || role === "admin")) throw new Error("Only the owner can add or change admins.");
      write(K.members, read(K.members, []).map(m => (m.tenant_id === mem.tenant_id && m.user_id === userId ? { ...m, role } : m)));
    },
    async touch() { const u = sessionUser(); if (!u) return; write(K.members, read(K.members, []).map(m => (m.user_id === u.id ? { ...m, last_seen_at: new Date().toISOString() } : m))); },
    async siteSettings() { return read(K.site, {}).public || {}; },
    async founderSiteSettings() { needFounder(); return { public: {}, private: {}, updated_at: null, ...read(K.site, {}) }; },
    async founderSaveSiteSettings(pub, priv) {
      needFounder(); const kept = priv.plans.map(p => p.id), t = read(K.tenants, []).find(x => x.plan !== "trial" && !kept.includes(x.plan));
      if (t) throw new Error(`${t.name} is on a plan you removed. Move them to another plan first.`);
      write(K.site, { public: pub, private: priv, updated_at: new Date().toISOString() });
    },
    async reportFailure() { throw new Error("Demo mode: nobody is told."); },
    async founderFailures() { needFounder(); return []; },
    async founderClearFailure() { needFounder(); },
    async founderOverview() {
      needFounder();
      const members = read(K.members, []);
      const tenants = read(K.tenants, []).map(t => {
        const ms = members.filter(m => m.tenant_id === t.id), owner = ms.find(m => m.role === "owner") || ms[0], st = tenantStatsFor(t);
        const seen = ms.map(m => m.last_seen_at).filter(Boolean).sort().pop() || null;
        return { id: t.id, name: t.name, edition: t.edition, seed_mode: t.seed_mode, plan: t.plan, status: t.status, trial_ends_at: t.trial_ends_at, created_at: t.created_at, country: t.country, phone: t.phone, notes: t.notes || "", members: ms.length, owner_email: owner?.email || null, owner_name: owner?.full_name || null, last_seen_at: seen, data_kb: st.data_kb, data_updated_at: seen, invoices: st.invoices, customers: st.customers, demo: !!t.demo };
      }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return { tenants, members: members.map(({ user_id, ...m }) => m) };
    },
    async founderSetTenant(id, p) {
      needFounder();
      write(K.tenants, read(K.tenants, []).map(t => (t.id === id ? { ...t, ...Object.fromEntries(Object.entries({ status: p.status, plan: p.plan, trial_ends_at: p.trial_ends_at, notes: p.notes }).filter(([, v]) => v != null)) } : t)));
    },
  };
}
