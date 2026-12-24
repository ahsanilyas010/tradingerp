// Quick entry on a phone: recording with and without a connection, next to a computer that has the workspace open.
import { devices } from "@playwright/test";
import { test, expect, createAccount, newEmail, signIn, addCustomer, expectSaved } from "./helpers.js";

const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices["Pixel 7"];
test.use({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });
const status = page => page.locator(".qk-status");
const start = async (page, edition = "manufacturing") => {
  const email = newEmail("quick"); const account = await createAccount({ email, company: "Quick Co", edition, books: "PKR" });
  await signIn(page, email); await expectSaved(page); await page.goto("/app/quick"); await expect(status(page)).toHaveText("All saved");
  return { email, ...account };
};
const db = async a => (await a.api.from("tenant_data").select("snapshot").single()).data.snapshot.db;
async function invoice(page, { customer, item, qty = "2", price = "150" }) {
  await page.getByRole("button", { name: /^Invoice/ }).click();
  await page.getByLabel("Customer").fill(customer); await page.locator(".qk-list button").first().click();
  await page.getByLabel("Item", { exact: true }).fill(item); await page.locator(".qk-list button").first().click();
  await page.getByLabel("Quantity").fill(qty); await page.getByLabel("Price of one").fill(price);
  await page.getByRole("button", { name: "Save invoice" }).click();
}

test("given a new workspace, an invoice for a new customer is recorded from the phone and shows on the full screens", async ({ page }) => {
  const a = await start(page);
  await invoice(page, { customer: "Bismillah Store", item: "Steel bracket" });
  await expect(page.locator(".qk-entry.saved")).toContainText("INV-1000"); await expect(page.locator(".qk-entry")).toContainText("PKR 300");
  const saved = await db(a); expect(saved.invoices[0]).toMatchObject({ id: "INV-1000", total: 300, cust_name: "Bismillah Store" }); expect(saved.customers).toHaveLength(1);
  await page.getByRole("link", { name: "Open full workspace" }).click(); await expectSaved(page);
  await page.goto("/app/invoices"); await expect(page.getByText("INV-1000").first()).toBeVisible();
});

test("given no connection, the app still opens, keeps entries, and sends each one once when the connection returns", async ({ page, context }) => {
  const a = await start(page, "exporter");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; }); await page.reload(); await expect(status(page)).toHaveText("All saved");
  await context.setOffline(true); await page.reload();
  await expect(page.getByRole("heading", { name: "What do you want to record?" })).toBeVisible();
  await page.getByRole("button", { name: /^Expense/ }).click();
  await page.getByLabel("What was it for?").selectOption({ index: 1 }); await page.getByLabel(/^Amount/).fill("450"); await page.getByRole("button", { name: "Save expense" }).click();
  await expect(status(page)).toHaveText("1 waiting to send"); await page.reload(); await expect(page.locator(".qk-entry.waiting")).toHaveCount(1);
  await context.setOffline(false); await expect(status(page)).toHaveText("All saved"); await page.reload(); await expect(status(page)).toHaveText("All saved");
  expect((await db(a)).expenses.map(e => e.amount)).toEqual([450]);
});

test("given a computer with the workspace open, a phone entry appears there and neither person has to repeat work", async ({ page, otherPage }) => {
  test.setTimeout(90_000);
  const a = await start(page);
  await otherPage.setViewportSize({ width: 1280, height: 900 }); await signIn(otherPage, a.email); await expectSaved(otherPage); await otherPage.goto("/app/customers"); await expectSaved(otherPage);
  await otherPage.getByRole("button", { name: "Add customer" }).first().click(); await otherPage.getByPlaceholder("Business name").fill("Half typed");
  await invoice(page, { customer: "Phone Customer", item: "Bolt" }); await expect(status(page)).toHaveText("All saved");
  await otherPage.waitForTimeout(22_000); await expect(otherPage.getByPlaceholder("Business name")).toHaveValue("Half typed");   // what they were typing stays
  await otherPage.getByRole("button", { name: "Cancel" }).click(); await expect(otherPage.getByText("Phone Customer").first()).toBeAttached({ timeout: 40_000 });
  await addCustomer(otherPage, "Computer Customer"); await expectSaved(otherPage);
  await expect(otherPage.getByText("Phone Customer").first()).toBeVisible(); await expect(otherPage.getByRole("alertdialog")).toHaveCount(0);
  const saved = await db(a); expect(saved.customers.map(c => c.name).sort()).toEqual(["Computer Customer", "Phone Customer"]); expect(saved.invoices).toHaveLength(1);
});

test("given a quotation from the phone, the office turns it into an invoice", async ({ page }) => {
  const a = await start(page);
  await page.getByRole("button", { name: /^Quotation/ }).click();
  await page.getByRole("button", { name: "Save quotation" }).click(); await expect(page.getByRole("alert")).toHaveText("Choose the customer");
  await page.getByLabel("Customer").fill("Quote Buyer"); await page.locator(".qk-new").click();
  await page.goBack(); await page.getByRole("button", { name: /^Quotation Continue/ }).click(); await expect(page.getByText("Quote Buyer")).toBeVisible();   // Back keeps the draft
  await page.getByLabel("Item", { exact: true }).fill("Gate"); await page.locator(".qk-new").click(); await page.getByLabel("Price of one").fill("9000");
  await page.getByRole("button", { name: "Save quotation" }).click(); await expect(page.locator(".qk-entry.saved")).toContainText("QT-");
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto("/app/quotes");
  await page.getByRole("button", { name: "View" }).click(); await page.getByRole("button", { name: /Accept → Invoice/ }).click();
  await expect(page).toHaveURL("/app/invoices"); await expectSaved(page);
  await expect.poll(async () => { const s = await db(a); return [s.quotes[0].status, s.invoices[0]?.total]; }).toEqual(["Accepted", 9000]);
});

test("given an unsaved change in the workspace, opening quick entry saves it first", async ({ page }) => {
  const a = await start(page); await page.setViewportSize({ width: 1280, height: 900 }); await page.goto("/app/customers"); await expectSaved(page);
  await page.getByRole("button", { name: "Add customer" }).first().click(); await page.getByPlaceholder("Business name").fill("Just Typed"); await page.getByRole("button", { name: /💾 Add customer/i }).click();
  await page.getByRole("link", { name: "Quick Entry" }).click(); await expect(status(page)).toHaveText("All saved");
  expect((await db(a)).customers.map(c => c.name)).toEqual(["Just Typed"]);
});

test("given the office changed currency while an expense waited on the phone, the person is asked to correct it", async ({ page, context }) => {
  const a = await start(page);
  await context.setOffline(true); const record = async amount => { await page.getByLabel(/^Amount/).fill(amount); await page.getByRole("button", { name: "Save expense" }).click(); };
  await page.getByRole("button", { name: /^Expense/ }).click(); await expect(page.getByLabel("Amount (PKR)")).toBeVisible();
  await page.getByLabel("What was it for?").selectOption({ index: 1 }); await record("500"); await expect(status(page)).toHaveText("1 waiting to send");
  const { data: t } = await a.api.from("tenant_data").select("tenant_id, version, snapshot").single();
  const { error } = await a.api.rpc("save_snapshot", { p_tenant: t.tenant_id, p_snapshot: { ...t.snapshot, config: { ...t.snapshot.config, currency: "USD" } }, p_expected: t.version }); expect(error).toBeNull();
  await context.setOffline(false); await expect(page.locator(".qk-entry.problem")).toContainText("your books are now in USD"); await expect(page.locator(".qk-entry.problem")).toContainText("PKR 500");
  await page.getByRole("button", { name: "Correct it" }).click(); await expect(page.getByLabel("Amount (USD)")).toHaveValue("500"); await record("1.80");
  await expect(page.locator(".qk-entry.saved")).toContainText("USD 1.80"); expect((await db(a)).expenses.map(e => e.amount)).toEqual([1.8]);
});

test("given the client's own taxes, the phone shows them before saving, also with no connection, and the invoice carries them", async ({ page, context, otherPage }) => {
  test.setTimeout(90_000);
  const a = await start(page);
  await otherPage.setViewportSize({ width: 1280, height: 900 }); await signIn(otherPage, a.email); await expectSaved(otherPage); await otherPage.goto("/app/settings");
  await otherPage.getByRole("button", { name: "Set up my taxes" }).click(); await otherPage.getByLabel("Name of tax 1").fill("VAT"); await otherPage.getByLabel("Rate of tax 1").fill("10");
  await otherPage.getByRole("button", { name: "Save Settings" }).first().click(); await expect.poll(async () => (await a.api.from("tenant_data").select("snapshot").single()).data.snapshot.config.settings?.taxes?.length).toBe(1);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; }); await page.reload(); await expect(status(page)).toHaveText("All saved");
  await context.setOffline(true); await page.reload();
  await page.getByRole("button", { name: /^Invoice/ }).click();
  await page.getByLabel("Customer").fill("Taxed Shop"); await page.locator(".qk-list button").first().click();
  await page.getByLabel("Item", { exact: true }).fill("Bracket"); await page.locator(".qk-list button").first().click(); await page.getByLabel("Price of one").fill("200");
  await expect(page.locator("footer")).toContainText("VAT 10%PKR 20"); await expect(page.locator("footer")).toContainText("TotalPKR 220");
  await page.getByRole("button", { name: "Save invoice" }).click(); await expect(page.locator(".qk-entry.waiting")).toContainText("PKR 220");
  await context.setOffline(false); await expect(page.locator(".qk-entry.saved")).toContainText("PKR 220");
  expect((await db(a)).invoices[0]).toMatchObject({ total: 220, tax_total: 20, net_total: 200 });
});

test("given a buyer abroad, the phone bills them and takes their payment in dollars, also with no connection", async ({ page, context }) => {
  test.setTimeout(60_000);
  const a = await start(page, "exporter"), shot = name => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null);
  await page.getByRole("button", { name: /^Invoice/ }).click();
  await page.getByLabel("Buyer").fill("Dubai Foods"); await page.locator(".qk-new").click();
  await page.getByLabel("Item", { exact: true }).fill("Mangoes"); await page.locator(".qk-new").click(); await page.getByLabel("Quantity").fill("100"); await page.getByLabel("Price of one").fill("10.50");
  await page.getByLabel("Currency", { exact: true }).selectOption("USD"); await expect(page.getByLabel("Price of one")).toHaveValue("");   // no rate yet
  await page.getByLabel("Price of one").fill("10.50"); await page.getByRole("button", { name: "Save invoice" }).click(); await expect(page.getByRole("alert")).toHaveText("Enter the exchange rate for USD");
  await page.getByLabel("Exchange rate").fill("280");
  await expect(page.locator("footer")).toContainText("USD 1,050.00"); await expect(page.locator("footer")).toContainText("PKR 294,000"); await shot("phone-invoice");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.locator(".qk-entry.saved")).toContainText("USD 1,050.00"); await expect(page.locator(".qk-entry.saved")).toContainText("PKR 294,000 at USD 1 = PKR 280.00"); await shot("phone-list");
  expect((await db(a)).invoices[0]).toMatchObject({ currency: "USD", fx_rate: 280, total_fc: 1050, total: 294000 });

  await context.setOffline(true);
  await page.getByRole("button", { name: /^Payment/ }).click(); await page.getByLabel("Buyer").fill("Dubai"); await page.locator(".qk-list button").first().click();
  await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("USD"); await expect(page.getByLabel("Exchange rate")).toHaveValue("280.00");
  // The wrong buyer by mistake: neither their currency nor the amount stays for the next one.
  await page.getByLabel("Amount (USD)").fill("5000"); await page.getByRole("button", { name: /^Buyer: Dubai/ }).click(); await page.getByLabel("Buyer").fill("Local Shop"); await page.locator(".qk-new").click();
  await expect(page.getByLabel("Amount (PKR)")).toHaveValue(""); await page.getByRole("button", { name: /^Buyer: Local/ }).click(); await page.getByLabel("Buyer").fill("Dubai"); await page.locator(".qk-list button").first().click();
  await expect(page.getByLabel("Exchange rate")).toHaveValue("280.00");
  await page.getByLabel("Exchange rate").fill("28"); await expect(page.getByText("Very different from the last rate")).toBeVisible();
  await page.getByLabel("Exchange rate").fill("285"); await page.getByLabel("Amount (USD)").fill("1050"); await shot("phone-payment");
  await page.getByRole("button", { name: "Save payment" }).click(); await expect(status(page)).toHaveText("1 waiting to send");
  await context.setOffline(false); await expect(status(page)).toHaveText("All saved");
  const s = await db(a); expect(s.payments[0]).toMatchObject({ currency: "USD", amount_fc: 1050, fx_rate: 285 }); expect(s.invoices[0].status).toBe("Paid");
});

test("given a dollar quotation from the phone, the office sees dollars and invoices in dollars", async ({ page }) => {
  const a = await start(page);
  await page.getByRole("button", { name: /^Quotation/ }).click(); await page.getByLabel("Customer").fill("Dubai Foods"); await page.locator(".qk-new").click();
  await page.getByLabel("Currency", { exact: true }).selectOption("USD"); await page.getByLabel("Exchange rate").fill("280");
  await page.getByLabel("Item", { exact: true }).fill("Gate"); await page.locator(".qk-new").click(); await page.getByLabel("Quantity").fill("3"); await page.getByLabel("Price of one").fill("10.55");
  await page.getByRole("button", { name: "Save quotation" }).click(); await expect(page.locator(".qk-entry.saved")).toContainText("USD 31.65"); await expect(page.locator(".qk-entry.saved")).toContainText("PKR 8,862");
  expect((await db(a)).quotes[0]).toMatchObject({ currency: "USD", fx_rate: 280, total_fc: 31.65, total: 8862 });
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto("/app/quotes"); await expect(page.getByText("USD 31.65").first()).toBeVisible();
  await page.getByRole("button", { name: "View" }).click(); await page.getByRole("button", { name: /Accept → Invoice/ }).click();
  await expect(page).toHaveURL("/app/invoices"); await expectSaved(page);
  await expect.poll(async () => (await db(a)).invoices[0]).toMatchObject({ currency: "USD", total_fc: 31.65, total: 8862, status: "Unpaid" });
});
