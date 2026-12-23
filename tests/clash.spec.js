// Two people of one business saving at the same time in the full screens: the second save is refused and nothing is mixed.
import { test, expect, createAccount, newEmail, signIn, expectSaved, addCustomer } from "./helpers.js";

const snapshot = async a => (await a.api.from("tenant_data").select("snapshot").eq("tenant_id", a.tenant.id).single()).data.snapshot;
async function twoPeople(pages, screens) {
  const email = newEmail("clash"), a = await createAccount({ email, company: "Clash Co" });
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
const refused = page => page.getByRole("alertdialog", { name: "Your last change was not saved" });
const reload = async page => { await refused(page).getByRole("button", { name: "Reload now" }).click(); await expectSaved(page); };

test("given two people adding records at once, the second is told to repeat theirs and the first person's work stays", async ({ page, otherPage }) => {
  const a = await twoPeople([page, otherPage], ["/app/customers", "/app/customers"]), names = async () => (await snapshot(a)).db.customers.map(c => c.name).sort();
  const release = await holdSaves(otherPage);
  await otherPage.getByRole("button", { name: "Add customer" }).first().click(); await otherPage.getByPlaceholder("Business name").fill("Second Person Shop"); await otherPage.getByRole("button", { name: /💾 Add customer/i }).click();
  await addCustomer(page, "First Person Shop"); await expectSaved(page);
  release(); await expect(refused(otherPage)).toBeVisible();
  expect(await names()).toEqual(["First Person Shop"]);
  await reload(otherPage); await expect(otherPage.getByText("First Person Shop").first()).toBeAttached();
  await addCustomer(otherPage, "Second Person Shop"); await expectSaved(otherPage);
  expect(await names()).toEqual(["First Person Shop", "Second Person Shop"]);
});

test("given a colleague records the first entry while the currency is being changed, the books keep their currency", async ({ page, otherPage }) => {
  const a = await twoPeople([page, otherPage], ["/app/expenses", "/app/settings"]);
  const release = await holdSaves(otherPage);
  await setCurrency(otherPage, "USD");
  await addExpense(page, "500"); await expectSaved(page);
  await expect.poll(async () => (await snapshot(a)).db.expenses.length).toBe(1);
  release(); await expect(refused(otherPage)).toBeVisible();
  const s = await snapshot(a); expect([s.config.currency, s.db.expenses.map(e => e.amount)]).toEqual(["PKR", [500]]);
  await reload(otherPage); await expect(otherPage.getByLabel("Currency", { exact: true })).toBeDisabled();
});

test("given the currency was changed while a colleague typed the first entry, the entry is not saved in the wrong currency", async ({ page, otherPage }) => {
  const a = await twoPeople([page, otherPage], ["/app/settings", "/app/expenses"]);
  const release = await holdSaves(otherPage);
  await addExpense(otherPage, "500");
  await setCurrency(page, "USD"); await expect.poll(async () => (await snapshot(a)).config.currency).toBe("USD");
  release(); await expect(refused(otherPage)).toBeVisible();
  expect((await snapshot(a)).db.expenses).toEqual([]);
  await reload(otherPage); await addExpense(otherPage, "2.50"); await expectSaved(otherPage);
  const s = await snapshot(a); expect([s.config.currency, s.db.expenses.map(e => e.amount)]).toEqual(["USD", [2.5]]);
});
