// The text the site starts with. The founder can change all of it under Founder dashboard > Site settings; what is saved
// there wins over this file. A line that starts with "# " is a heading (or a question), every other line is a paragraph.
// {trialDays}, {teamLimit} and {email} are filled in from the site settings.
// The terms and the privacy policy are plain statements of how the service works today: when the service changes
// (hosting, email provider, what the founder can see), change these too.
export const TEXTS = {
  terms: `# Who we are
TradeDesk ERP is run by Assorted Business LLC. In these terms, "we" means Assorted Business LLC and "you" means the business that opens an account and the people it invites.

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
Failures: when a part of TradeDesk stops working, which screen it was, the kind of error, your browser, and your business and role. Never what you had entered.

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

  // Say only what TradeDesk does today: people decide on a plan from this and from the home page below.
  faq: `# Is my data safe?
Every business gets its own private workspace that no other customer can open, with role-based access and an audit log of who changed what. This demo runs entirely in your browser with fictional data.

# Can my team use it on phones?
Yes. Every screen works in the browser of a phone or tablet, with nothing to install.

# Do I have to migrate from my current system?
We import your customers, products, opening balances and open invoices from Excel or your existing software. Most businesses are live within a week.

# Does it handle my country's taxes and currency?
Yes. You add your own taxes, with your own names and rates, and your tax numbers appear on invoices. You choose the currency of your books, and can bill and get paid in other currencies. Cash, cards, bank transfers and cheques, post-dated ones too, are all recorded.

# What if I run more than one kind of business?
Editions share one finance core, so a distributor that also imports can run both modules on the same customers, stock and ledger.`,
};
// The home page. Lists have one item per line; " | " separates the parts of a line. An empty text leaves its part out.
export const HOME = {
  homeBadge: `Interactive demo · no sign-up · sample data loaded`,
  homeTitle: `Run your whole trading business from one screen, built for`,
  homeWords: `distributors
importers
retailers
wholesalers
agencies
manufacturers
auto-parts makers
exporters`,
  homeIntro: `Invoices, receivables, purchasing, stock, cash, cheques, riders and reports in one place. Stop stitching Excel, WhatsApp and a diary together: see today's real numbers in seconds.`,
  homeNumbers: `8 | business editions
40+ | modules & reports
3 days | typical go-live
100% | runs on your phone`,
  homeTicker: `Invoices & PDF
AR aging
Rider Hub
POS terminal
Landed cost
Letters of credit
Per-kg freight rates
Any currency
Cheque register
Cash-flow forecast
General ledger
Your own taxes
Quotations
Credit control
Timesheets
Bills of material
Production orders
Alerts
Users & roles
Audit log`,
  homeWhyTitle: `The problems you live with today`,
  homeWhyIntro: `Every one of these costs you money every month. TradeDesk removes them on day one.`,
  homePains: `# Invoices in Excel, payments in a diary
Nobody knows today's real receivable. Month-end means three days of reconciliation.

# Riders and salesmen call for stock
Orders are taken on WhatsApp, re-typed at the office and sometimes lost on the way.

# Cash and cheques are a mystery
Post-dated cheques sit in a drawer; bounced ones are discovered weeks later.

# Profit is a guess until the accountant visits
You find out which products and customers lose money long after the fact.`,
  homeGains: `# See real profit daily
P&L, AR/AP and cash position update the moment an invoice or payment is entered.

# Riders & sales on mobile
Orders, deliveries and collections flow in from the field, with live locations.

# Control who sees what
Roles, approvals, credit holds and a complete audit trail of every change.

# Live in days, not months
Pre-built for your trade. Import your Excel, train the team in an afternoon.`,
  homeCompareTitle: `How TradeDesk compares with what you can buy today`,
  homeCompare: `Feature | Spreadsheets & WhatsApp | Desktop accounting software | Big-brand ERP | TradeDesk ERP
Built for distributors, importers, retailers & traders | no | partial | partial | yes
Riders, routes & live locations | no | no | add-on | yes
Landed cost, LCs & multi-currency | no | no | yes | yes
Touch POS with shifts & cash drawer | no | partial | add-on | yes
Cheque register, cash-flow forecast, alerts | no | partial | yes | yes
Works on phone, tablet & desktop | partial | no | partial | yes
Setup time | — | Weeks | 6–12 months | Days
Needs an IT team | no | partial | yes | no
Cost | Free, costs you errors | Licence + yearly fee | Large project budget | Affordable monthly plan`,
  homeEditionsTitle: `Choose your business type to open the demo`,
  homeEditionsIntro: `Each edition opens with a fictional company, months of sample transactions and every module live. Nothing to install.`,
  homeFeatures_distribution: `Invoices, payments & AR aging
Rider Hub: orders, routes, live locations
Store assignment, areas & commission
Returns, inventory & P&L`,
  homeFeatures_importer: `Shipments & container tracking
Landed cost: duty, freight, clearing
Letters of credit & multi-currency
Overseas suppliers & customs docs`,
  homeFeatures_retail: `Touch POS terminal with receipts
Shifts, cash drawer & daily close
Barcode products & multi-branch stock
Loyalty members & branch reports`,
  homeFeatures_wholesale: `Quotations → sales orders → invoices
Credit limits & buyer ledgers
Price lists & bulk pricing
Warehouse stock & delivery notes`,
  homeFeatures_services: `Clients, projects & jobs
Timesheets & time billing
Retainers & recurring invoices
Staff utilisation & profitability`,
  homeFeatures_manufacturing: `Bills of material (BOM)
Production orders & work centres
Raw material planning (MRP)
Yield, scrap & unit cost`,
  homeFeatures_automotive: `Lot / batch traceability & dispatch
Incoming QC, PPM & defect Pareto
Customer complaints, rejections & 8D
Tooling & dies register, BOMs & production`,
  homeFeatures_exporter: `Vendor invoices & advances in any currency
Freight companies with per-kg rate cards
Landed cost per unit incl. local delivery
Currency converter & rate at every stage`,
  homeHowTitle: `From first call to live in three steps`,
  homeSteps: `# Walkthrough
A 30-minute call where we map how your business runs today: products, customers, riders, cheques, taxes.

# Import & configure
We load your Excel sheets and opening balances, set roles, invoice design and tax settings.

# Go live & train
Your team is trained in an afternoon. We stay on WhatsApp for the first month.`,
  homeTags: `Any currency
Your own taxes & tax numbers
Cheques & post-dated cheques
Cash · cards · bank transfers
WhatsApp invoices & reminders`,
  homeEndTitle: `Ready to see your own numbers in TradeDesk?`,
  homeEndText: `Open the demo for your business type, or book a free walkthrough and we will show it with your products and customers.`,
};
export const TEXTS_DATE = "2026-12-28";     // when the terms and the privacy policy above were last changed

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

/** One item per line, and the parts of a line that has " | " in it. */
export const lines = text => String(text || "").split("\n").map(l => l.trim()).filter(Boolean);
export const parts = line => line.split("|").map(p => p.trim());
