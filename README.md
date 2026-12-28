# TradeDesk ERP — interactive demo

A complete business-management system demo for eight kinds of trading businesses, built with Vite + React 18.
Everything runs in the browser with fictional sample data: **no backend, no environment variables, no sign-in**.

## Editions

| Edition | Demo company | Edition-specific modules |
|---|---|---|
| Distribution | Northgate Distributors | Rider Hub: rider orders, stores, riders, live locations, products, store/area assignment, rider reports, config, commission |
| Importer | Crescent Global Imports | Shipments pipeline, landed-cost calculator, letters of credit, currencies & FX, overseas suppliers |
| Point of Sale | Metro Mart Supermarkets | POS terminal with receipts, sales register & refunds, shifts & cash drawer, branches, loyalty, barcodes & labels |
| Wholesale | Harborview Wholesale Traders | Quotations → sales orders → invoices, price lists, credit control |
| Services | Zenith Business Services | Projects & jobs, timesheets with time billing, retainers, staff utilisation |
| Manufacturing | Summit Precision Plastics | Bills of material, production orders, raw materials (MRP), work centres |
| Auto Parts | Meridian Auto Parts | Lot traceability, quality (PPM, defect Pareto), customer complaints, tooling & dies |
| Exporter | Java Harbor Trading | Buy abroad, ship and deliver (sample data: Indonesia → United States): vendor invoices & advances in any currency, freight companies with per-kg rate cards, consignments, local delivery rates, landed cost per unit, exchange rates and a converter |

Every edition shares the same finance core (ported from the APT CRM): customers & vendors, invoices with printable PDF,
payments, purchases, expenses, inventory, returns, P&L, AR/AP, reports, plus Treasury (bank & cash, cheques, cash-flow
forecast, general ledger with trial balance and balance sheet, taxes) and Administration (alerts, users & roles,
audit log, company settings). Everyone also has My Settings: name, password, colours, text size, start page and menu.

**Currencies**: the books are kept in one currency, and customers can be billed and pay in any other. Such an invoice is
owed in its own currency and booked at the rate of its day; receipts keep the rate they came in at, and the difference is an
exchange gain or loss. Bank accounts can hold any currency and count at the latest rate.

**Starting settings**: a new workspace starts in US dollars with worldwide lists, tax labels and a financial year from
January (`START` and `defaults: "world"` in `src/lib/settings.js`). Workspaces from before that (December 2026) keep the
Pakistani ones they started with. Everything can be changed under Company Settings, the currency until the first entry.

**Sample data**: a client chooses at sign-up whether to start with it. The owner can clear it later with "Clear
sample data" on the dashboard or in Company Settings. Records they added stay (`src/lib/samples.js` tells them apart).

**Taxes** are each client's own (Company Settings > Taxes): any names and rates, a percentage or an amount per unit,
several on one line, one charged on top of another, prices with or without tax, exempt and zero-rated products. A saved
document keeps the taxes it was issued with. Until a client sets taxes up, documents carry none and the Taxes page
shows an estimate.

## Accounts, tenants and the founder dashboard

Customers register at `/register` and each gets a private workspace (their own business type and their own data). You, the founder, get a dashboard at `/founder` listing every customer: plan, status, trial days left, users, invoices, last activity, sign-ups per week, needs-attention list, and controls to suspend, change plan, extend a trial and keep private notes.

| Mode | When | Notes |
|---|---|---|
| **Supabase** | `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set | Real multi-tenant database with row-level security. This is the one to sell. |
| **Local demo** | `npm run dev`, or a production build made with `VITE_DEMO_MODE=1` | Accounts live in this browser only and are **not secure**. Founder login is shown on the sign-in page. For trying the flow. |
| **Not set up** | a production build with neither | The landing page and public sample-data demo work; sign-in and sign-up say accounts are not available. A forgotten setting can never quietly store customers' details in their own browser. |

If you already deploy previews (for example on Vercel) without Supabase settings, their sign-in pages now show "Accounts are not available yet"; set `VITE_DEMO_MODE=1` on that environment if you want the local demo accounts there.

Set up Supabase:

1. Create a project at supabase.com. Under Authentication > Providers keep Email on; Authentication > URL configuration: set Site URL to your deployed address (needed for confirmation and reset emails).
2. In the SQL editor run the files in `supabase/standalone` (001 to 007), then those in `supabase/migrations` (008 on), in number order. This is for a project that runs nothing but TradeDesk; for one that also runs other apps, see below.
3. Copy `.env.example` to `.env.local` (and add the same two variables in Vercel) with your project URL and anon key.
4. Register in the app with your own email, then in the SQL editor make yourself the founder:
   `insert into public.platform_admins (user_id) select id from auth.users where email = 'you@example.com';`

### Sharing a Supabase project that already runs other apps

The live site uses the Supabase project of APT CRM, which also runs Kamai. **Never run `supabase/standalone` (001 to 007) there:** `001_multitenant.sql` would replace APT CRM's own `handle_new_user()` and new riders would lose their profile and role, so it stops with an error if it finds other apps. Use these instead:

- `supabase/shared/tradedesk_shared_project.sql` adds TradeDesk's tables, functions and its own sign-up trigger, `tradedesk_on_signup`, which only acts on sign-ups carrying `app = 'tradedesk'` (set in `src/backend/supabase.js`). TradeDesk logins get no APT CRM profile or role, a restrictive policy keeps them out of the APT CRM tables that any signed-in user could otherwise read, and a trigger refuses orders and returns from them.
- `supabase/migrations/008_auth_mail_and_copies.sql`, `009_my_settings.sql`, `010_site_settings.sql` and `013_failures.sql` are written to be safe there too. Run them after the shared file, in that order.
- `supabase/shared/tradedesk_shared_project_undo.sql` removes all of it, including every TradeDesk workspace.

Do not use `supabase db push`, `db pull`, `migration repair` or `migration fetch` with that project. Its migration history belongs to all of its apps, so the CLI reports versions that are missing here; that is expected. `repair` would erase the other apps' history, and `pull` and `fetch` would copy their database design into this public repository. Run each new TradeDesk file on its own instead.

From 008 on, write each migration so that it is safe in the shared project (touch only TradeDesk's own tables and functions), and add anything new to the undo file. If you add an APT CRM table that every signed-in user can read, give it the same `not for tradedesk logins` policy. Logins are shared by all apps in the project, so an email already used in APT CRM or Kamai cannot register again, and the auth settings (email templates, redirect addresses, confirmation) are shared too.

Staff: the owner and admins open **Team** (under Administration) to invite colleagues by email and role (admin or member). An invite is a one-use link that expires in 7 days and only works for the invited email; the colleague creates a login from it (or signs in with an existing one) and joins the same workspace and data. The invitation is emailed when email delivery is set up (below); otherwise, or if an email fails, the link can be copied or sent by WhatsApp. The owner can change roles and remove anyone; admins can manage members only. Roles currently control team management only, not access to individual screens.

Emailing invites (optional, but recommended): the email is sent by the `tradedesk-invite` edge function, which keeps your email-provider key on the server. It uses [Resend](https://resend.com) and the same settings as `tradedesk-mail` below:

```bash
supabase functions deploy tradedesk-invite
supabase secrets set TRADEDESK_RESEND_API_KEY=re_xxx
# optional: TRADEDESK_FROM_EMAIL, TRADEDESK_REPLY_TO, TRADEDESK_APP_URL (defaults are in the function's index.ts)
```

`TRADEDESK_APP_URL` is the address the invite link points to (https, or `http://localhost` for development); it is never taken from the browser. Without the function or the key the invite is still created and the Team screen tells you to share the link yourself. The database limits sending to 1 email per address per minute, 3 per address per day and 20 per workspace per hour (`004_invite_email.sql`). Demo mode never sends email.

Password reset and confirm-your-email messages are sent by the `tradedesk-mail` edge function, not by Supabase's own emails, because a shared project has one email template and redirect address for all its apps. It only emails TradeDesk logins and founders:

```bash
supabase functions deploy tradedesk-mail --no-verify-jwt     # people who forgot their password are signed out
supabase secrets set TRADEDESK_RESEND_API_KEY=re_xxx
# optional: TRADEDESK_FROM_EMAIL, TRADEDESK_REPLY_TO, TRADEDESK_APP_URL (defaults are in the function's index.ts)
```

A new account works straight away; until the emailed link is opened, the workspace shows a reminder and the founder dashboard says "not confirmed". Limits are in the database: one email a minute and five a day per person and kind, 40 an hour in total. Without the function or its key, "Forgot password?" says that email is not available and nothing else is affected.

When a part of TradeDesk fails, the person sees an error screen for that part and the rest goes on working (`src/ui/Failure.jsx`). The app also sends a report through `tradedesk-mail`, which needs `013_failures.sql`: which screen, the kind of error, its place in the built code, the version, the browser, the business and the person's role. **Never add anything a client typed to a report;** `src/lib/failures.js` leaves it out, also where an error quotes it. A report is made only of the words in `supabase/functions/tradedesk-mail/words.js`, and the server leaves out any others, because anyone can send one. After a change there, deploy `tradedesk-mail` again. The founder dashboard lists what failed in the last 30 days, and founders get an email about a new failure: one a day for the same one, and at most two a day about one business, five about all of them and one about visitors. Without the migration or the function, the error screen asks the person to tell you instead.

"Copy details" on the founder dashboard gives places such as `index-Ab12.js:45:1234` (file, line, column): where it failed, then what called that, and after "in" the components around it. For a `Minified React error`, look at the components. This shows the code around a place:

```bash
curl -s https://<your site>/assets/index-Ab12.js | sed -n 45p | cut -c1034-1434     # 200 characters on each side
```

If a newer version is live by now, use the address of the older deployment in Vercel; the details name its commit.

Daily copies: `copy_tenant_data()` runs every night at 20:15 UTC through `pg_cron` and stores each workspace that changed in `tenant_data_copies`, kept for 30 days. `008_auth_mail_and_copies.sql` shows how to restore one. **They sit in the same database, so they do not replace real database backups** (a paid Supabase plan).

Site settings: the founder changes the WhatsApp number, contact email, plans and prices, trial length, people per workspace, and all text of the terms, the privacy policy and the home page on the founder dashboard (`/founder/settings`), without a new version of the site. They are stored in `tradedesk_site_settings` (`010_site_settings.sql`); until something is saved, the values in `src/lib/site.js` and `src/lib/siteText.js` are used. Visitors can read everything there except the plans and prices. Update the terms and the privacy policy when hosting or the email provider changes.

Roles decide which screens a person can open (defined in `src/lib/access.js`, shown as a table on the Team screen):

| Role | Opens |
|---|---|
| Owner, Admin | everything; admins also manage the team |
| Staff | sales, purchasing, stock, reports (no finance, vendor payments or settings) |
| Accounts | sales, purchasing, finance, reports (no stock or settings) |
| Sales | customers, invoices, payments and the sales screens only |
| Store keeper | inventory, production, purchasing (no payments or amounts owed) |
| Viewer | dashboard, reports and the team list, read-only (never saves) |

Menu items, quick actions, search results, alerts and the dashboard's financial figures all follow the role, and a screen that is not categorised is closed to everyone except owner and admin. **This is screen access, not a data wall:** every login in a workspace can technically load that business's data, so only invite people you trust with it. A role change applies the next time that person signs in.

Several people can use one workspace, but the data is a single snapshot, so every save carries the version it started from. If a colleague saved first, the database refuses the late save and the app shows a blocking "Your last change was not saved" dialog with a Reload button instead of silently overwriting; an idle tab is told when a colleague has saved newer data, and an edit made after that warning raises the same dialog. Two people editing at the same moment will therefore sometimes have to reload and redo an edit. True simultaneous editing needs per-record tables, which is the next architectural step.

How isolation works: every table has row-level security, so a login can only read its own tenant's rows; plan, status and founder rights cannot be changed from the browser. Each tenant's business data is stored as one JSON snapshot (`tenant_data`) that is saved a moment after every change. Known limits: one workspace per login, concurrent edits are detected but not merged (see above), and the snapshot approach suits thousands of records per tenant, not millions.

## Run locally

```bash
npm install
npm run dev
```

Build with `npm run build`; output goes to `dist/`. Deploys to Vercel as a static Vite site (`vercel.json` rewrites all routes to `index.html`). Vercel builds `main` (the live site) and `staging`; branches that start with `claude/` get no preview, because Vercel's free plan stops all updates, the live site's too, after 100 builds a day. Use npm: Vercel and the tests install from `package-lock.json`.

## Page addresses

Every screen has its own address (`src/lib/router.js`): `/login`, `/register`, `/forgot`, `/founder`, `/founder/settings`, `/terms`, `/privacy`, `/app/<screen>` for a customer's workspace and `/demo/<edition>/<screen>` for the public demo. A signed-out visitor who opens an `/app/…` or `/founder` address signs in first and then continues to it. Screens outside a person's role stay closed (`src/lib/access.js`). Join, reset and confirm links carry their one-use token after a `#` (`/reset#TOKEN`) on purpose: browsers never send that part to a server, so it cannot end up in access logs. Addresses from before December 2026 (`/#login`, `/#reset=TOKEN`) still work.

## Quick entry on phones

`/app/quick` records a quotation, invoice, payment, stock change or expense with one short form. It can be installed from the browser on Android and iPhone (`public/manifest.webmanifest`) and opens without a connection (`src/sw.js`, written to `/sw.js` by the build).

An entry is stored on the phone first (`src/quick/store.js`). `src/quick/sync.js` then loads the newest workspace, applies what is waiting through the same actions as the full screens, and saves. If somebody saved in between, it starts again from their version. Each entry has an id and counts once. A computer that has the workspace open takes phone entries in by itself (`src/lib/persist.js`); any other change by a colleague still asks for a reload.

Anything that records for the user later, such as an assistant, can create the same entries (`src/quick/entries.js`).

## Tests

```bash
npm run check              # code mistakes (.oxlintrc.json) and the money, stock and quick-entry rules; seconds, no Docker
npm run test:rules         # the rules only
npm test                   # everything; needs Docker, and once: npx playwright install chromium
npm run test:browser       # everything but the rules; add "-- --shard=1/4" for a quarter of it
npx playwright test pages  # only tests/pages.spec.js, once the test copy is running
npm run test:stop          # removes the test copy
```

Run `npm run check` before every push. It finds a button whose code no longer exists, or a wrong balance, before anyone waits for the browser tests.

`npm test` starts a throwaway copy of the accounts service and database in Docker, installs TradeDesk in it the way it is installed live (`tests/stack/start.mjs`), builds the site against it and drives it in a browser. Nothing reaches the live site, and emails stay in memory. The tests cover what customers depend on: sign-up for a manufacturer and an exporter, finding saved work again, password reset, the trial lock, page addresses and who may open them, personal settings, the founder's site settings, and one customer never reaching another's data.

Two of them cover new work without being changed: `editions.spec.js` opens every screen in the menu of every edition, empty and with sample data, and fails when one of them shows an error screen; the last test in `isolation.spec.js` reads the database itself and fails on a table, view or function that lets in more people than it should. If something must be open to everyone, add it to `ON_PURPOSE` there and say why.

GitHub runs them on every pull request (`.github/workflows/tests.yml`): the quick checks on one machine and the browser tests on four at once. "Acceptance tests" is the one result that sums them up. Pushes to working branches and `staging` are never held up; only a merge into `main` needs it to pass. The rules for stock and profit are in `src/data/stockRules.js`. For a new feature, write the failing acceptance test first; for money rules, test the calculation first; layouts need none.

## Structure

```
src/
  App.jsx                 landing page (business-type picker) + shell
  apt/AptCrm.jsx          finance core + Rider Hub (ported from APT CRM v3.1)
  data/profiles.js        per-edition vocabulary, company profile, catalogues
  data/seed.js            deterministic dummy-data generator
  data/seedExporter.js    Exporter edition sample data (rupiah invoices, rate cards, consignments)
  backend/                Supabase backend + local demo backend (same interface)
  lib/router.js           page addresses
  ui/Failure.jsx          what people see when a part of the app fails
  lib/failures.js         tells the founder about it, without anything a client typed
  auth/AuthPage.jsx       sign in, register, reset password, confirm email
  settings/MySettings.jsx each person's own settings
  founder/SiteSettings.jsx  what the founder changes without code
  legal/Legal.jsx         terms of service and privacy policy
  founder/Founder.jsx     founder dashboard
  quick/                  quick entry for phones
  lib/workspace.js        opens a tenant's workspace in memory
  lib/persist.js          saves a tenant's workspace after each change
  data/mockApi.js         in-memory replacement for the Supabase API (same action names)
  lib/site.js             site settings and their starting values
  lib/config.js           runtime settings (company, currency)
  data/settleRules.js     what is paid and still owed, in the books and in a customer's own currency
  lib/taxes.js            the client's own taxes: how a line, a document and the tax report are worked out
  lib/invoiceDoc.js       in-browser invoice / printable documents
  lib/exportCalc.js       Exporter edition rules: FX, freight slabs, local delivery, landed cost
  verticals/shared.jsx    Treasury + Administration modules
  verticals/*.jsx         edition-specific modules
  verticals/exporter/     Exporter edition screens
```

In the public demo, all data is fictional and resets on reload. Signed-in workspaces are saved.
