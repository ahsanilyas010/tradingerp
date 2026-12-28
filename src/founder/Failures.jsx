// What failed for clients in the last 30 days (lib/failures.js), for the founder dashboard. "Copy details" is for the
// person who repairs it. "Done" clears an entry; if it happens again it comes back as new, with an email.
import { useState, useEffect } from "react";
import { Copy, Check } from "lucide-react";
import { G, Btn } from "../apt/AptCrm.jsx";
import { Card } from "../verticals/shared.jsx";

const titleOf = ({ part, screen }) => part === "screen" ? `The “${screen}” screen stopped working` : part.startsWith("form ") ? `A form on the “${screen}” screen stopped working` : part === "action" ? `Something on the “${screen}” screen failed`
  : part === "saving" ? "Changes could not be saved" : part === "opening" ? "The workspace could not be opened" : "The whole page stopped working";
const when = d => new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const times = n => (n === 1 ? "once" : `${n} times`);
const detailsOf = f => [
  `TradeDesk failure: ${titleOf(f)}`, `Message: ${f.error}`, `Part: ${f.part}, screen: ${f.screen}, edition: ${f.edition || "unknown"}, role: ${f.role || "not signed in"}`,
  `Place in the built code: ${f.place || "unknown"}`, `Version: ${f.version || "unknown"}, browser: ${f.browser || "unknown"}`,
  `Happened ${times(f.times)}, first ${new Date(f.first_at).toISOString()}, last ${new Date(f.last_at).toISOString()}`,
].join("\n");

export default function Failures({ backend, refreshed }) {
  const [list, setList] = useState(null), [err, setErr] = useState(""), [copied, setCopied] = useState("");
  useEffect(() => { backend.founderFailures().then(l => { setList(l); setErr(""); }, e => setErr(e.message)); }, [backend, refreshed]);
  const clear = async f => { try { await backend.founderClearFailure(f.kind); setList(l => l.filter(x => x !== f)); } catch (e) { setErr(e.message); } };
  const copy = async f => { try { await navigator.clipboard.writeText(detailsOf(f)); setCopied(f.kind); } catch { setErr("The details could not be copied."); } };
  const quiet = text => <p style={{ fontSize: 12, color: G.muted, margin: "0 0 14px" }}>{text}</p>;
  if (err && !list) return quiet(/schema cache|does not exist/i.test(err) ? "You are not told yet when something fails for a client. Apply supabase/migrations/013_failures.sql first." : `Could not load what failed for clients: ${err}`);
  if (!list) return null;
  if (!list.length) return quiet("Nothing failed for a client in the last 30 days.");
  return (
    <Card title={`Failed for clients (${list.length})`} color={G.red} style={{ marginBottom: 14 }}>
      {err && <div role="alert" style={{ padding: "8px 16px", fontSize: 12, fontWeight: 700, color: G.red }}>{err}</div>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 380, overflowY: "auto" }}>{list.map(f => <li key={f.kind} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 16px", borderBottom: `1px solid ${G.pale}` }}>
        <div style={{ minWidth: 0, flex: "1 1 300px" }}>
          <b style={{ fontSize: 13 }}>{titleOf(f)}</b>
          <div style={{ fontSize: 12 }}>{f.businesses.slice(0, 3).join(", ")}{f.businesses.length > 3 && ` and ${f.businesses.length - 3} more`}<span style={{ color: G.muted }}> · {times(f.times)}, last {when(f.last_at)}</span></div>
          <div style={{ fontSize: 11, color: G.muted, overflowWrap: "anywhere" }}>{f.error}</div>
        </div>
        <Btn sm v="secondary" onClick={() => copy(f)}><span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>{copied === f.kind ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy details</>}</span></Btn>
        <Btn sm v="ghost" onClick={() => clear(f)}>Done</Btn>
      </li>)}</ul>
    </Card>
  );
}
