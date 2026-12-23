// Runtime (in-session) configuration shared across the app.
// No environment variables: everything lives in memory and resets on reload.
export const CONFIG = {
  currency: "PKR",
  locale: "en-PK",
  company: {
    name: "TradeDesk Demo Co.",
    tagline: "Business Management System",
    address: "Office 12, Blue Area, Islamabad, Pakistan",
    phone: "+92 300 0000000",
    email: "hello@tradedesk.demo",
    ntn: "1234567-8",
    strn: "32-77-8899-123-45",
  },
  taxRate: 18,
  settings: { lists: {} }, // what the client changed under Company Settings (lib/settings.js)
  vertical: null,
  tenant: null, // set when a signed-in customer workspace is open (hides demo-only controls)
};

const listeners = new Set();
export const onConfigChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const fire = () => listeners.forEach(fn => { try { fn(); } catch { /* ignore */ } });
export const setConfig = (patch) => { Object.assign(CONFIG, patch); fire(); };
export const setCompany = (patch) => { Object.assign(CONFIG.company, patch); fire(); };

export const fmt = (n) => `${CONFIG.currency} ${Math.round(n || 0).toLocaleString(CONFIG.locale)}`;
export const fmtNum = (n, d = 0) => Number(n || 0).toLocaleString(CONFIG.locale, { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtCur = (n, cur) => `${cur || CONFIG.currency} ${Number(n || 0).toLocaleString(CONFIG.locale, { maximumFractionDigits: 2 })}`;
// The calendar day where the person is. toISOString() alone gives the day in London, which in Pakistan is still
// yesterday until 5 AM.
export const dayStr = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
export const todayStr = () => dayStr(Date.now());
