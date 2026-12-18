// Local demo backend: accounts, tenants and data live in this browser's localStorage. It mirrors the
// Supabase backend so the whole sign-up, workspace and founder flow can be tried with no setup.
// NOT secure and NOT shared between devices. Production uses Supabase (see supabase.js).
const K = { users: "td.local.users", tenants: "td.local.tenants", members: "td.local.members", founders: "td.local.founders", session: "td.local.session", data: id => `td.local.data.${id}` };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const norm = e => String(e || "").trim().toLowerCase();
const DAY = 864e5;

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
  const tenantStatsFor = t => { const snap = read(K.data(t.id), null); if (!snap) return t.stats || { invoices: 0, customers: 0, data_kb: 0 }; return { invoices: snap.db?.invoices?.length || 0, customers: snap.db?.customers?.length || 0, data_kb: Math.round(JSON.stringify(snap).length / 1024) }; };
  const isOpen = t => t.status === "active" || (t.status === "trial" && new Date(t.trial_ends_at) > new Date());

  return {
    mode: "local",
    async getWorkspace() {
      const u = sessionUser(); if (!u) return null;
      const m = read(K.members, []).find(x => x.user_id === u.id);
      const t = m ? read(K.tenants, []).find(x => x.id === m.tenant_id) : null;
      const { notes, stats, demo, last_seen_hours, ...pub } = t || {};
      return { user: { id: u.id, email: u.email, name: m?.full_name || u.name || u.email }, tenant: t ? { ...pub, open: isOpen(t) } : null, role: m?.role || null, isFounder: read(K.founders, []).includes(u.id) };
    },
    async signUp({ email, password, fullName, company, edition, phone, country, seedMode }) {
      email = norm(email); const users = read(K.users, []);
      if (users.some(u => u.email === email)) throw new Error("An account with this email already exists. Sign in instead.");
      const salt = uid(), id = uid(), tid = uid(), now = new Date().toISOString();
      write(K.users, [...users, { id, email, name: fullName, salt, hash: await hash(password, salt) }]);
      write(K.tenants, [...read(K.tenants, []), { id: tid, name: company, edition, seed_mode: seedMode || "sample", plan: "trial", status: "trial", trial_ends_at: new Date(Date.now() + 14 * DAY).toISOString(), created_at: now, country: country || "", phone: phone || "", notes: "" }]);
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
    async updatePassword() { throw new Error("Not available in local demo mode."); },
    onChange(cb) { subs.add(cb); return () => subs.delete(cb); },
    async loadSnapshot(tid) { return read(K.data(tid), null); },
    async saveSnapshot(tid, snap) {
      const t = read(K.tenants, []).find(x => x.id === tid); if (!t || !isOpen(t)) throw new Error("This workspace is not open for writing.");
      try { write(K.data(tid), snap); } catch { throw new Error("Browser storage is full. Local demo mode keeps data in this browser only."); }
    },
    async touch() { const u = sessionUser(); if (!u) return; write(K.members, read(K.members, []).map(m => (m.user_id === u.id ? { ...m, last_seen_at: new Date().toISOString() } : m))); },
    async founderOverview() {
      const u = sessionUser(); if (!u || !read(K.founders, []).includes(u.id)) throw new Error("not authorized");
      const members = read(K.members, []);
      const tenants = read(K.tenants, []).map(t => {
        const ms = members.filter(m => m.tenant_id === t.id), owner = ms.find(m => m.role === "owner") || ms[0], st = tenantStatsFor(t);
        const seen = ms.map(m => m.last_seen_at).filter(Boolean).sort().pop() || null;
        return { id: t.id, name: t.name, edition: t.edition, seed_mode: t.seed_mode, plan: t.plan, status: t.status, trial_ends_at: t.trial_ends_at, created_at: t.created_at, country: t.country, phone: t.phone, notes: t.notes || "", members: ms.length, owner_email: owner?.email || null, owner_name: owner?.full_name || null, last_seen_at: seen, data_kb: st.data_kb, data_updated_at: seen, invoices: st.invoices, customers: st.customers, demo: !!t.demo };
      }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return { tenants, members: members.map(({ user_id, ...m }) => m) };
    },
    async founderSetTenant(id, p) {
      const u = sessionUser(); if (!u || !read(K.founders, []).includes(u.id)) throw new Error("not authorized");
      write(K.tenants, read(K.tenants, []).map(t => (t.id === id ? { ...t, ...Object.fromEntries(Object.entries({ status: p.status, plan: p.plan, trial_ends_at: p.trial_ends_at, notes: p.notes }).filter(([, v]) => v != null)) } : t)));
    },
  };
}
