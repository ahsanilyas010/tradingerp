// Taxes: each client sets up their own, and a saved document keeps the taxes it was issued with.
import { test, expect, newEmail, signIn, createAccount, addCustomer, expectSaved } from "./helpers.js";

test("given a client's own taxes, documents charge them, the report adds them up, and a new rate leaves saved ones alone", async ({ page }) => {
  test.setTimeout(60_000); page.setDefaultTimeout(10_000);
  const email = newEmail("tax"), { api } = await createAccount({ email, company: "Own Tax Co", edition: "wholesale", books: "PKR" });
  const saved = async () => (await api.from("tenant_data").select("snapshot")).data[0]?.snapshot || {};
  const open = name => page.getByRole("link", { name, exact: true }).click();
  const saveSettings = () => page.getByRole("button", { name: "Save Settings" }).first().click();
  await signIn(page, email); await expectSaved(page);

  await open("Company Settings");
  await page.getByRole("button", { name: "Set up my taxes" }).click();
  await page.getByLabel("Name of tax 1").fill("VAT"); await page.getByLabel("Rate of tax 1").fill("15");
  await page.getByRole("button", { name: "+ Add a tax" }).click();
  await page.getByLabel("Name of tax 2").fill("City levy"); await page.getByLabel("Rate of tax 2").fill("2");
  await page.getByLabel("Also charged on the taxes above it").check();
  await saveSettings();
  await expect.poll(async () => (await saved()).config?.settings?.taxes?.map(t => [t.name, t.rate, t.compound])).toEqual([["VAT", 15, false], ["City levy", 2, true]]);

  await open("Products");
  await page.getByRole("button", { name: /Add Product/ }).first().click();
  const field = label => page.getByRole("dialog").locator("div", { has: page.locator(`> label:text-is("${label}")`) }).locator("> input").last();
  await field("Product name").fill("Rice bag"); page.once("dialog", d => d.accept("Grains")); await page.getByRole("dialog").locator("select").first().selectOption("+"); await field("Selling price").fill("1000"); await field("Opening stock").fill("50");
  await page.getByRole("dialog").getByRole("button", { name: /Save|Add/ }).last().click();
  await open("Buyers"); await addCustomer(page, "Tax Buyer", "buyer");

  await open("Quotations");
  await page.getByRole("button", { name: "+ New Quotation" }).click();
  const form = page.getByRole("dialog");
  await form.locator("select").nth(0).selectOption({ index: 1 }); await form.locator("select").filter({ hasText: "— Product —" }).selectOption({ index: 1 });
  await expect(form.getByText("City levy 2%").last()).toBeVisible(); await expect(form).toContainText("PKR 11,730");
  await page.getByRole("button", { name: /Save Quotation/ }).click();
  await expect.poll(async () => (await saved()).db?.quotes?.[0]).toMatchObject({ total: 11730, tax_total: 1730, net_total: 10000 });

  // The rate goes up between the quotation and the invoice: the buyer still pays what was quoted.
  await open("Company Settings"); await page.getByLabel("Rate of tax 1").fill("20"); await saveSettings();
  await expect.poll(async () => (await saved()).config?.settings?.taxes?.[0].rate).toBe(20);
  await open("Quotations"); await page.getByRole("button", { name: "View" }).first().click();
  await page.getByRole("button", { name: /Accept/ }).click();
  await open("Sales Orders");
  for (const next of ["Picking", "Dispatched", "Delivered", "Invoiced"]) await page.getByRole("button", { name: `→ ${next}` }).click();
  await expect.poll(async () => (await saved()).db?.invoices?.[0]).toMatchObject({ total: 11730, tax_total: 1730, taxes: [{ name: "VAT", rate: 15, amount: 1500 }, { name: "City levy", rate: 2, amount: 230 }] });

  await open("Taxes");
  await expect(page.getByRole("row").filter({ hasText: "VAT 15%" })).toContainText("PKR 1,500");
  await expect(page.getByRole("row").filter({ hasText: "City levy 2%" })).toContainText("PKR 230");
  await expect(page.getByText(/estimated/)).toHaveCount(0);
});
