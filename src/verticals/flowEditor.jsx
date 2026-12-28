// Company Settings: the steps an order goes through (lib/flows.js).
import { G, Btn } from "../apt/AptCrm.jsx";
import { Card } from "./shared.jsx";
import { FLOWS, cleanSteps } from "../lib/flows.js";

const small = { border: `1px solid ${G.border}`, background: G.card, color: G.ink, borderRadius: 7, width: 30, height: 32, fontWeight: 800, cursor: "pointer" };
export const FlowEditor = ({ flow, steps, onChange }) => {
  const known = id => FLOWS[flow].steps.find(s => s.id === id), usual = FLOWS[flow].steps.map(s => ({ id: s.id, name: s.id }));
  const set = (i, patch) => onChange(steps.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const move = (i, by) => { const n = [...steps]; [n[i], n[i + by]] = [n[i + by], n[i]]; onChange(n); };
  const removed = usual.filter(u => !steps.some(s => s.id === u.id)), bad = cleanSteps(flow, steps) === null;
  return <Card title={`Steps of your ${FLOWS[flow].label.toLowerCase()}`} color={G.purple}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
    <div style={{ fontSize: 11, color: G.muted, lineHeight: 1.5 }}>Rename, move, add or remove steps. A step that moves stock or makes an invoice can be renamed and moved, but not removed. Orders on their way keep what was already done for them, and earlier figures do not change.</div>
    {steps.map((s, i) => { const k = known(s.id), name = s.name ?? s.id; return <div key={s.id} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ width: 18, fontSize: 11, fontWeight: 800, color: G.muted }}>{i + 1}</span>
      <input aria-label={`Name of step ${i + 1}`} value={name} maxLength={40} onChange={e => set(i, { name: e.target.value })} style={{ flex: "1 1 150px", maxWidth: 260, border: `1.5px solid ${name.trim() ? G.border : G.red}`, borderRadius: 8, padding: "7px 10px", fontSize: 13, color: G.ink, background: G.bg }} />
      <button type="button" aria-label={`Move ${name} up`} disabled={i < 2} onClick={() => move(i, -1)} style={{ ...small, opacity: i < 2 ? 0.35 : 1 }}>↑</button>
      <button type="button" aria-label={`Move ${name} down`} disabled={i === 0 || i === steps.length - 1} onClick={() => move(i, 1)} style={{ ...small, opacity: i === 0 || i === steps.length - 1 ? 0.35 : 1 }}>↓</button>
      {i > 0 && !k?.does ? <button type="button" aria-label={`Remove ${name}`} onClick={() => onChange(steps.filter((_, x) => x !== i))} style={{ ...small, color: G.red }}>✕</button> : <span style={{ width: 30 }} />}
      <span style={{ fontSize: 11, color: G.mid, fontWeight: 700 }}>{i === 0 ? "New orders start here" : k?.note || ""}</span>
    </div>; })}
    {bad && <div role="alert" style={{ fontSize: 12, fontWeight: 700, color: G.red }}>Every step needs its own name, and the steps that move stock must stay in their order.</div>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Btn sm v="secondary" onClick={() => onChange([...steps, { id: `step-${Date.now().toString(36)}`, name: "" }])}>+ Add step</Btn>
      {removed.map(u => <Btn key={u.id} sm v="ghost" onClick={() => onChange([...steps, u])}>+ {u.id}</Btn>)}
      {JSON.stringify(steps.map(s => [s.id, s.name ?? s.id])) !== JSON.stringify(usual.map(s => [s.id, s.name])) && <Btn sm v="ghost" onClick={() => onChange(usual)}>Use original</Btn>}
    </div>
  </div></Card>;
};
