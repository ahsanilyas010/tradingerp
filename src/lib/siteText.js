// The text the site starts with. The founder can change all of it under Founder dashboard > Site settings; what is saved
// there wins over this file. A line that starts with "# " is a heading (or a question), every other line is a paragraph.
// {trialDays}, {teamLimit} and {email} are filled in from the site settings.
// The terms and the privacy policy are plain statements of how the service works today: when the service changes
// (hosting, email provider, what the founder can see), change these too.
export const TEXTS = {
  terms: `# Who we are
TradeDesk ERP is run by Assorted Group. In these terms, "we" means Assorted Group and "you" means the business that opens an account and the people it invites.

# Your account
Give accurate details when you register, and use an email address that belongs to you.
Keep your password private. You are responsible for what is done with your logins, including those of people you invite.
The person who registers is the owner of the workspace. The owner decides who can join it and what they can open.

# Free trial and plans
Every new workspace starts with a {trialDays}-day free trial. No card is needed.
When the trial ends, the workspace is locked until you agree a plan with us. Your data is not deleted because a trial ended.
Prices and payment terms are agreed with you before you pay anything.

# Your data
The business records you enter belong to you. We use them only to run the service and to help you when you ask.
You can ask us for a copy of your data, or ask us to delete it, at any time.
Keep your own copy of any record you are required by law to keep.

# Fair use
Do not use TradeDesk for anything unlawful, try to reach another business's workspace, or try to disrupt the service. We may suspend an account that does.

# What we do not promise
We work to keep TradeDesk available and correct, but it is provided as it is, and there can be interruptions and mistakes.
Tax, currency, cost and profit figures are worked out from what you enter. Check them before you file a return, pay someone or make a decision that depends on them.

# Changes
We may update these terms. The date at the top shows the latest version, and we will tell account owners by email about important changes.`,

  privacy: `# What we collect
Your account: name, email address, company name, business type and, if you give it, phone number. Your password is stored only in scrambled form, so we cannot read it.
Your business records: whatever you and your team enter, such as customers, suppliers, invoices, stock and payments.
Activity: when your account was created and when each person last used it.

# What we use it for
To run your workspace, keep it secure, send you account emails such as password resets, and help you when you contact us.
We do not sell your data, and we do not use it for advertising.

# Who can see it
The people you invite to your workspace. Other customers cannot open it.
The people who run TradeDesk. Our dashboard shows your business name, contact details, team list, last activity, and how many invoices and customers you have. We can also reach the database itself, and we open your records only to support you or to fix a problem.

# Companies that help us run TradeDesk
Supabase stores the accounts and the database, in Singapore.
Vercel hosts the website.
Resend delivers our emails.
Google Fonts supplies the typeface, so your browser contacts Google when a page loads.

# Your browser
We use your browser's storage to keep you signed in. We do not use advertising or tracking cookies.

# How long we keep it
We keep your data while you have an account, including after a trial ends, until you ask us to delete it.
We may keep copies of a workspace for up to 30 days so that mistakes can be undone. Copies of a deleted workspace go after that time.

# Your choices
Ask us to see, correct, copy or delete your data. If you are part of a team, ask the owner of your workspace first.

# Records about other people
If you enter details of your own customers, suppliers or staff, you are responsible for having the right to keep them.`,

  faq: `# Is my data safe?
Every business gets its own private workspace that no other customer can open, with role-based access and an audit log of who changed what. This demo runs entirely in your browser with fictional data.

# Can my team use it on phones?
Yes. The whole system is responsive, and riders or salesmen get a dedicated mobile app for orders, deliveries and collections.

# Do I have to migrate from my current system?
We import your customers, products, opening balances and open invoices from Excel or your existing software. Most businesses are live within a week.

# Does it handle Pakistani tax and payments?
Sales tax (18%), withholding, NTN/STRN on invoices, cheques and post-dated cheques, JazzCash, EasyPaisa and bank transfers are all first-class.

# What if I run more than one kind of business?
Editions share one finance core, so a distributor that also imports can run both modules on the same customers, stock and ledger.`,
};
export const TEXTS_DATE = "2026-12-23";     // when the terms and the privacy policy above were last changed

/** Splits a text into [heading, paragraphs] pairs. Text before the first heading gets an empty heading. */
export function sections(text, values = {}) {
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    const line = raw.trim().replace(/\{(\w+)\}/g, (all, k) => values[k] ?? all);
    if (!line) continue;
    if (line.startsWith("# ")) out.push([line.slice(2).trim(), []]);
    else { if (!out.length) out.push(["", []]); out.at(-1)[1].push(line); }
  }
  return out;
}
