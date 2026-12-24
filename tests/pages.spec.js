// Page addresses: every screen has its own, they survive a refresh, and only the right people can open them.
import { test, expect, SITE, newEmail, register, signIn, signOut, createAccount, sql } from "./helpers.js";
import { parseRoute, screenPath, fromOldAddress, safeNext } from "../src/lib/router.js";

const heading = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });

test("given a signed-in client, each screen has its own address that survives refresh, Back and Forward", async ({ page }) => {
  const email = newEmail("pages"); await createAccount({ email, company: "Pages Co" }); await signIn(page, email);
  await expect(page).toHaveURL("/app/dashboard");
  await page.getByRole("link", { name: "Expenses", exact: true }).click();
  await expect(page).toHaveURL("/app/expenses");
  await expect(heading(page, "Expenses")).toBeVisible();
  await expect(page).toHaveTitle("Expenses · TradeDesk ERP");
  await page.reload();
  await expect(heading(page, "Expenses")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Dashboard")).toBeVisible();
  await page.goForward();
  await expect(heading(page, "Expenses")).toBeVisible();
  expect(page.url()).not.toContain("#");
});

test("given a signed-out visitor, a workspace page asks for a sign-in and then opens the page they wanted", async ({ page }) => {
  const email = newEmail("deep"); await createAccount({ email, company: "Deep Link Co" });
  await page.goto("/app/expenses");
  await expect(page).toHaveURL("/login?next=/app/expenses");
  await page.locator("input[type=email]").fill(email); await page.locator("input[type=password]").fill("first-password-1");
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL("/app/expenses");
  await expect(heading(page, "Expenses")).toBeVisible();
});

test("given a client who signs out, Back does not show their workspace again", async ({ page }) => {
  const email = newEmail("out"); await createAccount({ email, company: "Sign Out Co" }); await signIn(page, email);
  await page.getByRole("link", { name: "Expenses", exact: true }).click();
  await signOut(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("given a client who is not the founder, the founder dashboard stays closed", async ({ page }) => {
  const email = newEmail("nofounder"); const { userId } = await createAccount({ email, company: "Curious Co" });
  await page.goto("/founder");
  await expect(heading(page, "Founder sign in")).toBeVisible();
  await signIn(page, email);
  await page.goto("/founder");
  await expect(heading(page, "You cannot open this page")).toBeVisible();
  sql(`insert into public.platform_admins (user_id) values ('${userId}')`);
  await page.reload();
  await expect(page.getByPlaceholder("Search company, owner, email, phone…")).toBeVisible();
});

test("given a salesperson, screens outside their role stay closed even by address", async ({ page }) => {
  const email = newEmail("sales"); const { userId } = await createAccount({ email, company: "Role Co" });
  sql(`update public.tenant_members set role = 'sales' where user_id = '${userId}'`);
  await signIn(page, email);
  await expect(page.getByRole("link", { name: "Company Settings" })).toHaveCount(0);
  for (const screen of ["settings", "users", "expenses"]) {
    await page.goto(`/app/${screen}`);
    await expect(page.getByText("Your role cannot open this screen")).toBeVisible();
  }
  await page.goto("/app/my-settings");
  await expect(page.getByLabel("Your name")).toBeVisible();
});

test("given an address that does not exist, the site says so", async ({ page }) => {
  await page.goto("/no/such/page");
  await expect(heading(page, "We could not find this page")).toBeVisible();
  const email = newEmail("missing"); await createAccount({ email, company: "Missing Co" }); await signIn(page, email);
  await expect(page).toHaveURL("/app/dashboard");
  await page.goto("/app/no-such-screen");
  await expect(page.getByText("We could not find this page")).toBeVisible();
});

test("given an old # link, the matching new page opens", async ({ page }) => {
  for (const [old, now] of [["/#register", "/register"], ["/#login", "/login"], ["/#terms", "/terms"], ["/#manufacturing", "/demo/manufacturing"]]) {
    await page.goto(old);
    await expect(page).toHaveURL(now);
    await page.goto("about:blank");
  }
});

test("given the public demo, its screens have addresses too", async ({ page }) => {
  await page.goto("/demo/exporter/expenses");
  await expect(heading(page, "Expenses")).toBeVisible();
});

test("addresses are read strictly", () => {
  expect(parseRoute("/app/ledger")).toEqual({ page: "app", screen: "ledger" });
  expect(screenPath("/app", "idr-pkr")).toBe("/app/exchange-rates");
  expect(parseRoute("/app/exchange-rates").screen).toBe("idr-pkr");
  expect(parseRoute("/demo/exporter/idr-pkr").screen).toBe("idr-pkr");     // the old address, in people's bookmarks
  expect(parseRoute("/reset", "", "#abc_-1")).toEqual({ page: "reset", token: "abc_-1" });
  expect(parseRoute("/login/extra").page).toBe("missing");
  expect(fromOldAddress("/", "#reset=tok")).toBe("/reset#tok");
  expect(fromOldAddress("/", "#join=tok")).toBe("/join#tok");
  expect(fromOldAddress("/", "#access_token=x&type=recovery")).toBeNull();     // belongs to Supabase
  for (const bad of ["https://evil.example", "//evil.example", "/app/../x", "/app/x?y=//z", "javascript:alert(1)", "/login", ""]) expect(safeNext(bad), bad).toBe("");
  expect(safeNext("/app/ledger")).toBe("/app/ledger");
});

const LOCAL = /pakistan|\bPKR\b|jazzcash|easypaisa|karachi|lahore|islamabad|\bNTN\b|\bSTRN\b|godown|🇵🇰/i;
test("given a visitor from any country, the public pages and every demo name none as the default", async ({ page }) => {
  test.setTimeout(120_000);
  // Everything a visitor reads, what is filled in included. The choices of a closed list are left out: the currency and
  // country lists name every one there is, and only the chosen one is a default.
  const text = () => page.evaluate(() => {
    const read = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const at = walk.currentNode.parentElement; if (!at.closest("script, style, option") || at.closest("option")?.selected) read.push(walk.currentNode.data); }
    document.querySelectorAll("input, textarea").forEach(e => read.push(e.value, e.placeholder));
    return read.join("\n");
  });
  for (const address of ["/", "/terms", "/privacy", "/register"]) { await page.goto(address); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); expect(await text(), address).not.toMatch(LOCAL); }
  await page.goto("/terms"); await expect(page.getByText("TradeDesk ERP is run by Assorted Business LLC")).toBeVisible();
  for (const edition of ["distribution", "importer", "retail", "wholesale", "services", "manufacturing", "automotive", "exporter"]) for (const screen of ["dashboard", "invoices", "bank", "settings"]) {
    await page.goto(`/demo/${edition}/${screen}`); await expect(page.getByText("USD").first()).toBeAttached();
    expect(await text(), `${edition} ${screen}`).not.toMatch(LOCAL);
  }
});

test("given a client from before December 2026, their workspace keeps its rupees, lists and tax labels", async ({ page }) => {
  const email = newEmail("older"), { api } = await createAccount({ email, company: "Older Co", books: "PKR" });
  await signIn(page, email); await page.goto("/app/settings");
  await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("PKR"); await expect(page.getByLabel("Payment methods", { exact: true })).toHaveValue(/JazzCash/);
  const saved = page.waitForResponse(r => r.url().includes("/rpc/save_snapshot") && r.ok());
  await page.getByLabel("Invoice Prefix").fill("OLD"); await page.getByRole("button", { name: "Save Settings" }).first().click(); await saved;
  const { config } = (await api.from("tenant_data").select("snapshot").single()).data.snapshot;
  expect([config.currency, config.taxRate, config.settings]).toEqual(["PKR", 18, { lists: {}, fiscalMonth: 7, invoicePrefix: "OLD" }]);
});
