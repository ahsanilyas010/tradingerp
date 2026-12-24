// A customer abroad: billed in dollars, paying in dollars, while the books stay in rupees.
import { test, expect, newEmail, signIn, createAccount, addCustomer, expectSaved } from "./helpers.js";

const screen = page => {
  const form = page.getByRole("dialog");
  return {
    form, open: name => page.getByRole("link", { name: new RegExp(`^${name}( ?\\d+)?$`) }).click(),   // a menu entry can carry a count, as in "Invoices 1"
    field: label => form.locator("div", { has: page.locator(`> label:text-is("${label}")`) }).locator("> input, > select").last(),
  };
};

test("given a buyer abroad, they are billed and pay in dollars, and the books stay in rupees", async ({ page }) => {
  test.setTimeout(60_000); page.setDefaultTimeout(10_000);
  const email = newEmail("dollar"), { api } = await createAccount({ email, company: "Dollar Exports", edition: "exporter", books: "PKR" });
  const saved = async () => (await api.from("tenant_data").select("snapshot")).data[0]?.snapshot || {};
  const { open, form, field } = screen(page);
  const shot = name => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
  await signIn(page, email); await expectSaved(page);

  await open("Bank & Cash");
  await page.getByRole("button", { name: "+ Add Account" }).click();
  await field("Account Name").fill("Dollar account"); await form.getByLabel("Account currency").selectOption("USD");
  await form.getByRole("button", { name: /Save/ }).click();
  await open("Products");
  await page.getByRole("button", { name: /Add Product/ }).first().click();
  await field("Product name").fill("Mangoes"); await form.locator("select").first().selectOption({ index: 1 }); await field("Selling price").fill("2800"); await field("Opening stock").fill("500"); await field("Weight per piece (kg)").fill("1");
  await form.getByRole("button", { name: /Save|Add/ }).last().click();
  await open("Buyers"); await addCustomer(page, "Dubai Foods", "buyer");

  await open("Invoices"); await page.getByRole("button", { name: "+ New Invoice" }).click();
  await field("Customer").selectOption({ index: 1 });
  await form.getByLabel("Currency").selectOption("USD");
  await form.getByLabel("Rate", { exact: true }).fill("280");
  await form.locator("select").filter({ hasText: "— Product —" }).selectOption({ label: "Mangoes" });
  await expect(form.getByPlaceholder("Rate", { exact: true })).toHaveValue("10");
  await form.getByPlaceholder("Qty").fill("100"); await form.getByPlaceholder("Rate", { exact: true }).fill("10.50");
  await expect(form).toContainText("USD 1,050.00"); await expect(form).toContainText("PKR 294,000"); await shot("invoice-form");
  const popup = page.waitForEvent("popup");
  await form.getByRole("button", { name: /Save \+ Open PDF/ }).click();
  const paper = await popup; await expect(paper.locator("body")).toContainText("USD 1,050.00"); await expect(paper.locator("body")).not.toContainText("PKR");
  if (process.env.SHOTS) await paper.screenshot({ path: `${process.env.SHOTS}/printed.png` });
  await expect.poll(async () => (await saved()).db?.invoices?.[0]).toMatchObject({ currency: "USD", total_fc: 1050, fx_rate: 280, total: 294000, status: "Unpaid" });
  const row = page.getByRole("row").filter({ hasText: "Dubai Foods" });
  await expect(row).toContainText("USD 1,050.00"); await shot("invoices");

  await row.getByRole("button", { name: "✓ Paid" }).click();
  await expect(field("Amount (USD)")).toHaveValue("1050"); await expect(form.getByLabel("Currency")).toBeDisabled();
  await field("Amount (USD)").fill("1000"); await form.getByLabel("Rate received").fill("285");
  await expect(field("Received into").locator("option:checked")).toHaveText("Dollar account (USD)"); await shot("payment");
  await form.getByRole("button", { name: /Save Payment/ }).click();
  await expect(row).toContainText("USD 50.00"); await expect(row).toContainText("Partial");
  await expect.poll(async () => (await saved()).db?.payments?.[0]).toMatchObject({ currency: "USD", amount_fc: 1000, fx_rate: 285, amount: 280000 });

  await open("AR / AP"); await expect(page.getByText("USD 50.00 open")).toBeVisible(); await shot("ar");
  await open("Bank & Cash"); await expect(page.getByText("USD 1,000.00").first()).toBeVisible(); await expect(page.getByText("PKR 280,000 at today's rate")).toBeVisible(); await shot("bank");
  await page.getByRole("button", { name: "+ Add Account" }).click(); await field("Account Name").fill("Rupee account"); await form.getByRole("button", { name: /Save/ }).click();
  await page.getByRole("button", { name: "⇄ Transfer" }).click();
  await field("From").selectOption({ label: "Dollar account" }); await field("To").selectOption({ label: "Rupee account" });
  await field("Amount sent (USD)").fill("400"); await field("Amount received (PKR)").fill("113200"); await form.getByRole("button", { name: /Post Transfer/ }).click();
  await expect(page.getByText("USD 600.00").first()).toBeVisible(); await expect(page.getByText("PKR 113,200").first()).toBeVisible(); await expect(page.getByText("PKR 281,200")).toBeVisible();   // 600 at 280, and the rupees
  await open("General Ledger"); await page.getByRole("button", { name: "Balance Sheet" }).click(); await expect(page.getByText("PKR 281,200")).toBeVisible(); await expect(page.getByText("PKR 295,200")).toHaveCount(3); await shot("ledger");

  // Editing keeps the currency and the prices the buyer saw.
  await open("Invoices"); await row.getByRole("button", { name: "View" }).click(); await expect(form).toContainText("USD 10.50"); await shot("view");
  await form.getByRole("button", { name: /Edit/ }).click();
  await expect(form.getByPlaceholder("Rate", { exact: true })).toHaveValue("10.5"); await expect(form.getByLabel("Currency")).toBeDisabled(); await expect(form.getByLabel("Rate", { exact: true })).toHaveValue("280.00");
});

test("given any edition, a dollar account follows the rate the client enters", async ({ page }) => {
  page.setDefaultTimeout(10_000);
  const email = newEmail("rates"); await createAccount({ email, company: "Rate Traders", edition: "distribution", books: "PKR" });
  const { open, form, field } = screen(page);
  await signIn(page, email); await expectSaved(page);
  await open("Bank & Cash"); await page.getByRole("button", { name: "+ Add Account" }).click();
  await field("Account Name").fill("Dollar account"); await form.getByLabel("Account currency").selectOption("USD"); await form.getByRole("button", { name: /Save/ }).click();
  const deposit = async () => { await page.getByRole("button", { name: "+ Deposit / Withdrawal" }).click(); await field("Account").selectOption({ label: "Dollar account" }); };
  await deposit(); await field("Amount (USD)").fill("1000"); await form.getByLabel("Rate", { exact: true }).fill("285"); await form.getByRole("button", { name: /Save/ }).click();
  await expect(page.getByText("PKR 285,000 at today's rate")).toBeVisible();

  await page.getByRole("button", { name: /Exchange Rates/ }).click();
  await form.getByLabel("New USD rate").fill("290"); await form.getByRole("row").filter({ hasText: "US Dollar" }).getByRole("button", { name: "Set" }).click();
  await expect(form.getByText("290.00").first()).toBeVisible(); await form.getByRole("button", { name: "✕" }).first().click();
  await expect(page.getByText("PKR 290,000 at today's rate")).toBeVisible();
  await deposit(); await expect(form.getByLabel("Rate", { exact: true })).toHaveValue("290.00");
});

for (const { edition, orders } of [{ edition: "exporter" }, { edition: "wholesale", orders: true }]) test(`given a quotation in dollars (${edition}), its invoice is in dollars too`, async ({ page }) => {
  test.setTimeout(60_000); page.setDefaultTimeout(10_000);
  const email = newEmail("quote"), { api } = await createAccount({ email, company: "Quote Traders", edition, books: "PKR" });
  const { open, form, field } = screen(page), db = async () => (await api.from("tenant_data").select("snapshot")).data[0]?.snapshot?.db || {};
  await signIn(page, email); await expectSaved(page);
  await open("Products"); await page.getByRole("button", { name: /Add Product/ }).first().click();
  await field("Product name").fill("Mangoes"); await form.locator("select").first().selectOption({ index: 1 }); await field("Selling price").fill("2800"); await field("Opening stock").fill("500"); if (!orders) await field("Weight per piece (kg)").fill("1");
  await form.getByRole("button", { name: /Save|Add/ }).last().click();
  await open("Buyers"); await addCustomer(page, "Dubai Foods", "buyer");
  await open("Quotations"); await page.getByRole("button", { name: "+ New Quotation" }).click();
  await field("Buyer").selectOption({ label: "Dubai Foods" }); await form.locator("select").filter({ hasText: "— Product —" }).selectOption({ label: "Mangoes" });
  await form.getByLabel("Currency").selectOption("USD"); await expect(form.getByPlaceholder("Rate", { exact: true })).toHaveValue("0");
  await form.getByLabel("Rate", { exact: true }).fill("280"); await form.getByPlaceholder("Qty").fill("100"); await form.getByPlaceholder("Rate", { exact: true }).fill("10.50");
  await expect(form).toContainText("USD 1,050.00"); await expect(form).toContainText("PKR 294,000"); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/quote-${edition}.png` });
  await form.getByRole("button", { name: /Save Quotation/ }).click();
  const row = page.getByRole("row").filter({ hasText: "Dubai Foods" }).first(); await expect(row).toContainText("USD 1,050.00");
  // The next form starts empty and knows the rate that was just entered.
  const startsClean = async button => { await page.getByRole("button", { name: button }).click(); await expect(field("Buyer")).toHaveValue(""); await expect(form.getByPlaceholder("Rate", { exact: true })).toHaveValue("0"); await expect(form.getByLabel("Currency")).toHaveValue("PKR"); await form.getByLabel("Currency").selectOption("USD"); await expect(form.getByLabel("Rate", { exact: true })).toHaveValue("280.00"); await form.getByRole("button", { name: "Cancel" }).click(); };
  await startsClean("+ New Quotation");
  await row.getByRole("button", { name: "View" }).click(); await expect(form).toContainText("USD 10.50");
  const popup = page.waitForEvent("popup"); await form.getByRole("button", { name: /Print/ }).click(); const paper = await popup; await expect(paper.locator("body")).toContainText("USD 1,050.00"); await expect(paper.locator("body")).not.toContainText("PKR"); await paper.close();
  await form.getByRole("button", { name: /Accept/ }).click();
  if (orders) {   // an order typed in by itself, first
    await page.getByRole("button", { name: "+ New Order" }).click(); await field("Buyer").selectOption({ label: "Dubai Foods" }); await form.locator("select").filter({ hasText: "— Product —" }).selectOption({ label: "Mangoes" }); await expect(form.getByPlaceholder("Rate", { exact: true })).toHaveValue("2800");
    await form.getByLabel("Currency").selectOption("USD"); await expect(form.getByPlaceholder("Rate", { exact: true })).toHaveValue("10"); await form.getByRole("button", { name: /Confirm Order/ }).click();
    await expect(page.getByRole("row").filter({ hasText: "USD 100.00" })).toBeVisible(); await startsClean("+ New Order");
  }
  if (orders) { const row = page.getByRole("row").filter({ hasText: "USD 1,050.00" }); await expect(row).toBeVisible(); for (const step of ["Picking", "Dispatched", "Delivered", "Invoiced"]) await row.getByRole("button", { name: `→ ${step}` }).click(); }
  await expect.poll(async () => (await db()).invoices?.[0]).toMatchObject({ currency: "USD", total_fc: 1050, fx_rate: 280, total: 294000, status: "Unpaid" });
});
