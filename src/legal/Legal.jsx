// Terms of service (/terms) and privacy policy (/privacy). The text is in lib/siteText.js until the founder changes it
// under Site settings.
import { ArrowLeft } from "lucide-react";
import { useSite } from "../lib/site.js";
import { sections } from "../lib/siteText.js";
import { wrap, card, link } from "../auth/AuthPage.jsx";

export const LEGAL = { terms: "Terms of service", privacy: "Privacy policy" };
const longDate = d => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export const LegalText = ({ page, site }) => <>
  <h1 style={{ fontSize: 30, margin: 0, letterSpacing: "-0.02em" }}>{LEGAL[page]}</h1>
  <p style={{ opacity: 0.65, fontSize: 13, margin: "4px 0 0" }}>TradeDesk ERP · Last updated {longDate(site[`${page}Date`])}</p>
  {sections(site[page], site).map(([h, items], i) => <section key={i}>{h && <h2 style={{ fontSize: 18, margin: "26px 0 6px" }}>{h}</h2>}{items.map((t, j) => <p key={j} style={{ margin: "0 0 8px", opacity: 0.88 }}>{t}</p>)}</section>)}
</>;

export default function Legal({ page, onPick }) {
  const site = useSite(), other = page === "terms" ? "privacy" : "terms";
  return (
    <div style={wrap}>
      <div style={{ width: "100%", maxWidth: 760, marginBottom: 18 }}><button onClick={() => onPick("")} style={{ ...link, color: "#fff", opacity: 0.8, display: "inline-flex", alignItems: "center", gap: 6 }}><ArrowLeft size={15} /> TradeDesk home</button></div>
      <main style={{ ...card, maxWidth: 760, boxSizing: "border-box", padding: "30px clamp(20px,5vw,40px)", lineHeight: 1.65, fontSize: 15 }}>
        <LegalText page={page} site={site} />
        <h2 style={{ fontSize: 18, margin: "26px 0 6px" }}>Contact</h2>
        <p style={{ margin: 0, opacity: 0.88 }}>Write to <a href={`mailto:${site.email}`} style={{ color: "#67E8F9" }}>{site.email}</a>.</p>
        <div style={{ marginTop: 26 }}><button style={link} onClick={() => onPick(other)}>Read the {LEGAL[other].toLowerCase()}</button></div>
      </main>
    </div>
  );
}
