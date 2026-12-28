// Shared steps. Each test makes its own accounts, so tests can run in any order and at the same time.
import { test as base, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { SITE, ANON_KEY, sql } from "./stack/env.mjs";

export { expect, sql, SITE };
export const PASSWORD = "first-password-1";
export const newEmail = who => `${who}-${randomUUID().slice(0, 8)}@example.com`;

export const test = base.extend({
  // Nothing leaves this computer, and a page error fails the test, also one that only showed an error screen (src/ui/Failure.jsx).
  page: async ({ page, context }, use) => {
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.text().startsWith("TradeDesk failure")) errors.push(m.text()); });
    await context.route(u => u.hostname !== "localhost", r => r.abort());
    await use(page);
    expect(errors, "errors on the page").toEqual([]);
  },
  // Opens the site as somebody else: a separate browser with its own login.
  otherPage: async ({ browser }, use) => {
    const context = await browser.newContext();
    await context.route(u => u.hostname !== "localhost", r => r.abort());
    await use(await context.newPage());
    await context.close();
  },
});

/** Fills in the public sign-up form, as a new client would. */
export async function register(page, { email, company, edition, start = "Start empty", password = PASSWORD }) {
  await page.goto("/register");
  const form = page.locator("form");
  await form.locator("input").nth(0).fill("Test Owner");
  await form.locator("input").nth(1).fill(company);
  await form.locator("input[type=email]").fill(email);
  await form.locator("input[type=password]").fill(password);
  await form.locator("select").selectOption(edition);
  await form.getByText(start).click();
  await form.locator("input[type=checkbox]").check();
  await form.locator("button[type=submit]").click();
}
export async function signIn(page, email, password = PASSWORD) {
  await page.goto("/login");
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill(password);
  await page.locator("form button[type=submit]").click();
  await expect(page).not.toHaveURL(/\/login/);
}
export async function signOut(page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
}
export const expectSaved = page => expect(page.getByText("All changes saved")).toBeVisible();

/** Adds a customer through the workspace and waits until it is stored. The exporter edition calls them buyers. */
export async function addCustomer(page, name, word = "customer") {
  const saved = page.waitForResponse(r => r.url().includes("/rpc/save_snapshot") && r.ok());
  await page.getByRole("button", { name: `Add ${word}` }).first().click();
  await page.getByPlaceholder("Business name").fill(name);
  await page.getByRole("button", { name: new RegExp(`💾 Add ${word}`, "i") }).click();
  await saved;
}

/** The newest email the site sent to this address. */
export async function lastEmail(to, subject) {
  let mail;
  await expect.poll(async () => { const all = await (await fetch(`${SITE}/__outbox?to=${encodeURIComponent(to)}`)).json(); mail = all.filter(m => m.subject.includes(subject)).at(-1); return !!mail; }, { message: `an email "${subject}" to ${to}` }).toBe(true);
  return { ...mail, link: mail.text.match(/https?:\/\/\S+/)[0] };
}

/** A signed-in connection to the database API without the site: what someone with a login could do by hand. */
export async function apiAs(email, password = PASSWORD) {
  const api = createClient(SITE, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await api.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return api;
}
/**
 * Creates an account straight through the sign-up service. Without a company it is a sign-up from another app.
 * With `books` it is a client from before December 2026, who already has a saved workspace in that currency.
 * `start` is "blank" or "sample", the choice on the sign-up form.
 */
export async function createAccount({ email, company, edition = "manufacturing", books, start = "blank" }) {
  const api = createClient(SITE, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await api.auth.signUp({ email, password: PASSWORD, options: { data: company ? { app: "tradedesk", full_name: "Test Owner", company, edition, seed_mode: start } : { full_name: "Other App Person" } } });
  if (error) throw error;
  const tenant = company ? (await api.rpc("my_workspace")).data.tenant : null;
  if (books) { const { error: refused } = await api.rpc("save_snapshot", { p_tenant: tenant.id, p_snapshot: { v: 1, db: {}, company: { name: company }, config: { currency: books, taxRate: 18, settings: { lists: {} } } }, p_expected: 0 }); if (refused) throw refused; }
  return { api, userId: data.user.id, tenant };
}
