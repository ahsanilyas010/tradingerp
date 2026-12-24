// One person changes the currency of the books while a colleague records the first entry: no amount ends up in the wrong currency.
import { test, expect, createAccount, newEmail, signIn, expectSaved } from "./helpers.js";

const snapshot = async a => (await a.api.from("tenant_data").select("snapshot").eq("tenant_id", a.tenant.id).single()).data.snapshot;
async function twoPeople(pages, screens) {
  const email = newEmail("clash"), a = await createAccount({ email, company: "Clash Co", books: "PKR" });
  for (const p of pages) { await signIn(p, email); await expectSaved(p); }
  for (const [i, p] of pages.entries()) { await p.goto(screens[i]); await expectSaved(p); }
  return a;
}
// Holds a page's saves back, so both people have changed something before either is told about the other.
async function holdSaves(page) { let go; const wait = new Promise(r => { go = r; }); await page.route("**/rpc/save_snapshot", async r => { await wait; await r.continue(); }); return () => go(); }
async function addExpense(page, amount) {
  await page.getByRole("button", { name: "+ Add Expense" }).click();
  const form = page.getByRole("dialog"); await form.locator("input[type=number]").first().fill(amount); await form.getByRole("button", { name: /💾/ }).click(); await expect(form).toHaveCount(0);
}
async function setCurrency(page, code) { await page.getByLabel("Currency", { exact: true }).selectOption(code); await page.getByRole("button", { name: "Save Settings" }).first().click(); }
const told = (page, text) => expect(page.getByText(text).first()).toBeVisible();

test("given a colleague records the first entry while the currency is being changed, the books keep their currency", async ({ page, otherPage }) => {
  const a = await twoPeople([page, otherPage], ["/app/expenses", "/app/settings"]);
  const release = await holdSaves(otherPage);
  await setCurrency(otherPage, "USD");
  await addExpense(page, "500"); await expectSaved(page);
  await expect.poll(async () => (await snapshot(a)).db.expenses.length).toBe(1);
  release(); await told(otherPage, "A colleague recorded an entry in PKR"); await expectSaved(otherPage);
  const s = await snapshot(a); expect([s.config.currency, s.db.expenses.map(e => e.amount)]).toEqual(["PKR", [500]]);
  await expect(otherPage.getByLabel("Currency", { exact: true })).toBeDisabled();
});

test("given the currency was changed while a colleague typed the first entry, the entry is not saved in the wrong currency", async ({ page, otherPage }) => {
  const a = await twoPeople([page, otherPage], ["/app/settings", "/app/expenses"]);
  const release = await holdSaves(otherPage);
  await addExpense(otherPage, "500");
  await setCurrency(page, "USD"); await expect.poll(async () => (await snapshot(a)).config.currency).toBe("USD");
  release(); await told(otherPage, "Please enter it again in USD");
  expect((await snapshot(a)).db.expenses).toEqual([]);
  await otherPage.reload(); await expectSaved(otherPage); await addExpense(otherPage, "2.50"); await expectSaved(otherPage);
  const s = await snapshot(a); expect([s.config.currency, s.db.expenses.map(e => e.amount)]).toEqual(["USD", [2.5]]);
});
