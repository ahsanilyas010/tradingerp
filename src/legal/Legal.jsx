// Terms of service (#terms) and privacy policy (#privacy). Plain statements of how the service works today: when the
// service changes (hosting, email provider, trial length, what the founder can see), change these too.
import { ArrowLeft } from "lucide-react";
import { CONTACT } from "../Landing.jsx";
import { wrap, card, link } from "../auth/AuthPage.jsx";

const UPDATED = "23 December 2026";
const PAGES = {
  terms: ["Terms of service", [
    ["Who we are", ["TradeDesk ERP is run by Assorted Group. In these terms, \"we\" means Assorted Group and \"you\" means the business that opens an account and the people it invites."]],
    ["Your account", ["Give accurate details when you register, and use an email address that belongs to you.", "Keep your password private. You are responsible for what is done with your logins, including those of people you invite.", "The person who registers is the owner of the workspace. The owner decides who can join it and what they can open."]],
    ["Free trial and plans", ["Every new workspace starts with a 14-day free trial. No card is needed.", "When the trial ends, the workspace is locked until you agree a plan with us. Your data is not deleted because a trial ended.", "Prices and payment terms are agreed with you before you pay anything."]],
    ["Your data", ["The business records you enter belong to you. We use them only to run the service and to help you when you ask.", "You can ask us for a copy of your data, or ask us to delete it, at any time.", "Keep your own copy of any record you are required by law to keep."]],
    ["Fair use", ["Do not use TradeDesk for anything unlawful, try to reach another business's workspace, or try to disrupt the service. We may suspend an account that does."]],
    ["What we do not promise", ["We work to keep TradeDesk available and correct, but it is provided as it is, and there can be interruptions and mistakes.", "Tax, currency, cost and profit figures are worked out from what you enter. Check them before you file a return, pay someone or make a decision that depends on them."]],
    ["Changes", ["We may update these terms. The date at the top shows the latest version, and we will tell account owners by email about important changes."]],
  ]],
  privacy: ["Privacy policy", [
    ["What we collect", ["Your account: name, email address, company name, business type and, if you give it, phone number. Your password is stored only in scrambled form, so we cannot read it.", "Your business records: whatever you and your team enter, such as customers, suppliers, invoices, stock and payments.", "Activity: when your account was created and when each person last used it."]],
    ["What we use it for", ["To run your workspace, keep it secure, send you account emails such as password resets, and help you when you contact us.", "We do not sell your data, and we do not use it for advertising."]],
    ["Who can see it", ["The people you invite to your workspace. Other customers cannot open it.", "The people who run TradeDesk. Our dashboard shows your business name, contact details, team list, last activity, and how many invoices and customers you have. We can also reach the database itself, and we open your records only to support you or to fix a problem."]],
    ["Companies that help us run TradeDesk", ["Supabase stores the accounts and the database, in Singapore.", "Vercel hosts the website.", "Resend delivers our emails.", "Google Fonts supplies the typeface, so your browser contacts Google when a page loads."]],
    ["Your browser", ["We use your browser's storage to keep you signed in. We do not use advertising or tracking cookies."]],
    ["How long we keep it", ["We keep your data while you have an account, including after a trial ends, until you ask us to delete it.", "We may keep copies of a workspace for up to 30 days so that mistakes can be undone. Copies of a deleted workspace go after that time."]],
    ["Your choices", ["Ask us to see, correct, copy or delete your data. If you are part of a team, ask the owner of your workspace first."]],
    ["Records about other people", ["If you enter details of your own customers, suppliers or staff, you are responsible for having the right to keep them."]],
  ]],
};

export default function Legal({ page, onPick }) {
  const [title, sections] = PAGES[page], other = page === "terms" ? "privacy" : "terms";
  return (
    <div style={wrap}>
      <div style={{ width: "100%", maxWidth: 760, marginBottom: 18 }}><button onClick={() => onPick("")} style={{ ...link, color: "#fff", opacity: 0.8, display: "inline-flex", alignItems: "center", gap: 6 }}><ArrowLeft size={15} /> TradeDesk home</button></div>
      <main style={{ ...card, maxWidth: 760, boxSizing: "border-box", padding: "30px clamp(20px,5vw,40px)", lineHeight: 1.65, fontSize: 15 }}>
        <h1 style={{ fontSize: 30, margin: 0, letterSpacing: "-0.02em" }}>{title}</h1>
        <p style={{ opacity: 0.65, fontSize: 13, margin: "4px 0 0" }}>TradeDesk ERP · Last updated {UPDATED}</p>
        {sections.map(([h, items]) => <section key={h}><h2 style={{ fontSize: 18, margin: "26px 0 6px" }}>{h}</h2>{items.map(t => <p key={t} style={{ margin: "0 0 8px", opacity: 0.88 }}>{t}</p>)}</section>)}
        <h2 style={{ fontSize: 18, margin: "26px 0 6px" }}>Contact</h2>
        <p style={{ margin: 0, opacity: 0.88 }}>Write to <a href={`mailto:${CONTACT.email}`} style={{ color: "#67E8F9" }}>{CONTACT.email}</a>.</p>
        <div style={{ marginTop: 26 }}><button style={link} onClick={() => onPick(other)}>Read the {PAGES[other][0].toLowerCase()}</button></div>
      </main>
    </div>
  );
}
