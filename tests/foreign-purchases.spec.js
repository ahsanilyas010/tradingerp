// A supplier abroad: bought, paid, and expenses and cheques in dollars, while the books stay in rupees.
import { test, expect, newEmail, signIn, createAccount, addCustomer, expectSaved } from "./helpers.js";

test("given a supplier abroad, purchases, payments, expenses and cheques can be in dollars", async ({ page }) => {
  test.setTimeout(90_000); page.setDefaultTimeout(10_000);
  const email = newEmail("import"), { api } = await createAccount({ email, company: "Dollar Imports", edition: "manufacturing", books: "PKR" });
  const db = async () => (await api.from("tenant_data").select("snapshot")).data[0]?.snapshot?.db || {};
  const form = page.getByRole("dialog"), open = name => page.getByRole("link", { name: new RegExp(`^${name}( ?\\d+)?$`) }).click();
  const field = label => form.locator("div", { has: page.locator(`> label:text-is("${label}")`) }).locator("> input, > select").last();
  const shot = name => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
  await signIn(page, email); await expectSaved(page);

  await open("Bank & Cash"); await page.getByRole("button", { name: "+ Add Account" }).click();
  await field("Account Name").fill("Dollar account"); await form.getByLabel("Account currency").selectOption("USD"); await form.getByRole("button", { name: /Save/ }).click();
  await open("Customers"); await addCustomer(page, "Dubai Foods");
  await open("Vendors"); await page.getByRole("button", { name: /Add Vendor/ }).first().click();
  await field("Vendor Name").fill("Shenzhen Tools"); await form.getByRole("button", { name: /Save|Add/ }).last().click();

  await open("Purchases"); await page.getByRole("button", { name: /New Purchase/ }).first().click();
  await field("Vendor").selectOption({ label: "Shenzhen Tools" });
  await form.getByLabel("Currency").selectOption("USD"); await form.getByLabel("Rate", { exact: true }).fill("280");
  await form.locator("select").filter({ hasText: "— Product —" }).selectOption("other"); await form.getByPlaceholder("What was it?").fill("Drill bits");
  await form.getByPlaceholder("Qty").fill("10"); await form.getByPlaceholder("Cost each").fill("12.50");
  await expect(form).toContainText("USD 125.00"); await expect(form).toContainText("PKR 35,000"); await shot("purchase-form");
  await form.getByRole("button", { name: /Save Purchase/ }).click();
  await expect.poll(async () => (await db()).vendors_purchases?.[0]).toMatchObject({ currency: "USD", total_fc: 125, fx_rate: 280, total: 35000 });
  const row = page.getByRole("row").filter({ hasText: "Shenzhen Tools" });
  await expect(row).toContainText("USD 125.00"); await shot("purchases");

  await open("AR / AP"); await expect(page.getByText("USD 125.00 open")).toBeVisible();
  await row.getByRole("button", { name: "Pay" }).click();
  await expect(field("Amount (USD)")).toHaveValue("125"); await field("Amount (USD)").fill("100"); await form.getByLabel("Rate paid").fill("285");
  await expect(field("Paid from").locator("option:checked")).toHaveText("Dollar account (USD)"); await shot("vendor-payment");
  await form.getByRole("button", { name: /Save Payment/ }).click();
  await expect(page.getByText("USD 25.00 open")).toBeVisible();
  await expect.poll(async () => (await db()).payments?.[0]).toMatchObject({ type: "Made", currency: "USD", amount_fc: 100, fx_rate: 285, amount: 28000 });

  // An edit shows what was typed, in its own currency.
  await open("Purchases"); await row.getByRole("button", { name: "✏️" }).click();
  await expect(form.getByPlaceholder("Cost each")).toHaveValue("12.5"); await expect(form.getByLabel("Currency")).toBeDisabled(); await expect(form.getByLabel("Rate", { exact: true })).toHaveValue("280.00");
  await form.getByRole("button", { name: "Cancel" }).click();

  await open("Expenses"); await page.getByRole("button", { name: "+ Add Expense" }).click();
  await form.getByLabel("Currency").selectOption("USD"); await expect(form.getByLabel("Rate", { exact: true })).toHaveValue("280.00");
  await field("Amount (USD)").fill("20"); await shot("expense"); await form.getByRole("button", { name: /Save Expense/ }).click();
  await expect(page.getByRole("cell", { name: /USD 20.00/ })).toContainText("PKR 5,600");
  const accountId = (await db()).bank_accounts[0].id;
  await expect.poll(async () => (await db()).expenses?.[0]).toMatchObject({ currency: "USD", amount_fc: 20, amount: 5600, account_id: accountId });

  await open("Cheques"); await page.getByRole("button", { name: "+ Add Cheque" }).click();
  await field("Customer").selectOption({ label: "Dubai Foods" }); await field("Cheque Number").fill("778899"); await form.getByLabel("Currency").selectOption("USD"); await field("Amount (USD)").fill("300");
  await form.getByRole("button", { name: /Save/ }).click();
  const cheque = page.getByRole("row").filter({ hasText: "778899" }); await expect(cheque).toContainText("USD 300.00");
  await cheque.getByRole("button", { name: "Deposit" }).click(); await cheque.getByRole("button", { name: "Cleared" }).click();
  await expect(form).toContainText("PKR 84,000"); await form.getByLabel("Rate that day").fill("290"); await expect(form).toContainText("PKR 87,000"); await shot("cheque");
  await form.getByRole("button", { name: /Record payment/ }).click(); await expect(cheque).toContainText("Cleared");
  await expect.poll(async () => (await db()).payments?.find(p => p.method === "Cheque")).toMatchObject({ type: "Received", currency: "USD", amount_fc: 300, fx_rate: 290, account_id: accountId });

  await open("Bank & Cash"); await expect(page.getByText("USD 180.00").first()).toBeVisible();   // 300 in, 100 and 20 out
  await open("General Ledger"); await page.getByRole("button", { name: "Balance Sheet" }).click(); await shot("ledger");
});

test("given a currency without a rate, a cost is not saved as nothing, and the first rate entered stays", async ({ page }) => {
  test.setTimeout(60_000); page.setDefaultTimeout(10_000);
  const email = newEmail("first-rate"), { api } = await createAccount({ email, company: "First Rate", edition: "manufacturing", books: "PKR" });
  const db = async () => (await api.from("tenant_data").select("snapshot")).data[0]?.snapshot?.db || {};
  const form = page.getByRole("dialog"), open = name => page.getByRole("link", { name: new RegExp(`^${name}( ?\\d+)?$`) }).click();
  const field = label => form.locator("div", { has: page.locator(`> label:text-is("${label}")`) }).locator("> input, > select").last();
  await signIn(page, email); await expectSaved(page);
  await open("Customers"); await addCustomer(page, "Dubai Foods");
  await open("Vendors"); await page.getByRole("button", { name: /Add Vendor/ }).first().click();
  await field("Vendor Name").fill("Shenzhen Tools"); await form.getByRole("button", { name: /Save|Add/ }).last().click();

  await open("Purchases"); await page.getByRole("button", { name: /New Purchase/ }).first().click();
  await field("Vendor").selectOption({ label: "Shenzhen Tools" });
  await form.locator("select").filter({ hasText: "— Product —" }).selectOption("other"); await form.getByPlaceholder("What was it?").fill("Drill bits"); await form.getByPlaceholder("Cost each").fill("2800");
  await form.getByLabel("Currency").selectOption("USD"); await expect(form.getByPlaceholder("Cost each")).toHaveValue("");
  await form.getByLabel("Rate", { exact: true }).fill("280"); await form.getByRole("button", { name: /Save Purchase/ }).click();
  await expect(page.getByText("Enter a quantity and a cost on every line")).toBeVisible();
  await form.getByLabel("Currency").selectOption("PKR"); await expect(form.getByPlaceholder("Cost each")).toHaveValue("2800");
  await form.getByRole("button", { name: "Cancel" }).click();

  await open("Cheques");
  for (const [number, amount] of [["1001", "100"], ["1002", "150"]]) {
    await page.getByRole("button", { name: "+ Add Cheque" }).click(); await field("Customer").selectOption({ label: "Dubai Foods" }); await field("Cheque Number").fill(number);
    await form.getByLabel("Currency").selectOption("USD"); await field("Amount (USD)").fill(amount); await form.getByRole("button", { name: /Save/ }).click();
    await page.getByRole("row").filter({ hasText: number }).getByRole("button", { name: "Deposit" }).click();
  }
  const clear = async (number, rate) => { const row = page.getByRole("row").filter({ hasText: number }); await row.getByRole("button", { name: "Cleared" }).click(); if (rate === "290") await expect(form.getByLabel("Rate that day")).toHaveValue("280.00"); await form.getByLabel("Rate that day").fill(rate); await form.getByRole("button", { name: /Record payment/ }).click(); await expect(row.getByRole("button")).toHaveCount(0); };
  await clear("1001", "280"); await clear("1002", "290");
  await expect.poll(async () => (await db()).payments?.length).toBe(2);
  expect((await db()).fx_rates.find(r => r.code === "USD").rate).toBe(280);
});
