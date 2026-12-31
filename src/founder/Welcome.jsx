// The welcome email for one customer: shows who gets it and the exact words, and sends it only when the founder presses
// Send. The words are written on the server (supabase/functions/tradedesk-welcome).
import { useState, useEffect } from "react";
import { G, Btn, Modal } from "../apt/AptCrm.jsx";

export default function Welcome({ t, backend, onClose }) {
  const [mail, setMail] = useState(null); const [err, setErr] = useState(""); const [state, setState] = useState("");
  useEffect(() => { let gone = false; backend.founderWelcome("preview", t.id).then(m => { if (!gone) setMail(m); }, e => { if (!gone) setErr(e.message); }); return () => { gone = true; }; }, [backend, t.id]);
  const send = async () => { setState("sending"); setErr(""); try { await backend.founderWelcome("send", t.id, mail.to); setState("sent"); } catch (e) { setErr(e.message); setState(""); } };
  const row = (k, v) => <div style={{ display: "flex", gap: 10, fontSize: 12, padding: "3px 0" }}><span style={{ color: G.muted, width: 66, flexShrink: 0 }}>{k}</span><b style={{ overflowWrap: "anywhere" }}>{v}</b></div>;
  return (
    <Modal title={`Welcome email for ${t.name}`} onClose={onClose} wide>
      {!mail && !err && <div style={{ padding: 20, textAlign: "center", color: G.muted, fontSize: 13 }}>Writing the email…</div>}
      {mail && <>
        {row("From", mail.from)}{row("To", mail.to)}{mail.reply_to && row("Replies to", mail.reply_to)}{row("Subject", mail.subject)}
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: G.bg, border: `1.5px solid ${G.border}`, borderRadius: 8, padding: 14, margin: "10px 0", fontSize: 13, lineHeight: 1.6 }}>{mail.text}</div>
        {mail.sent_at && state !== "sent" && <div style={{ fontSize: 12, color: G.amber, fontWeight: 700, marginBottom: 8 }}>This customer was already sent a welcome email on {new Date(mail.sent_at).toLocaleString()}.</div>}
      </>}
      {err && <div role="alert" style={{ fontSize: 12, color: G.red, fontWeight: 700, marginBottom: 8 }}>{err}</div>}
      {state === "sent" && <div role="status" style={{ fontSize: 12, color: G.mid, fontWeight: 700, marginBottom: 8 }}>Sent to {mail.to}.</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Close</Btn>{mail && state !== "sent" && <Btn disabled={state === "sending"} onClick={send}>{state === "sending" ? "Sending…" : "Send email"}</Btn>}</div>
    </Modal>
  );
}
