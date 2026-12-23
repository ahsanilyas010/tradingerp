// Currencies: each client keeps books in their own currency and trades in any other, on their own route.
import { test, expect, newEmail, signIn, createAccount } from "./helpers.js";

test("given a new exporter, they keep books in dirhams, buy in euros and lira, and saved amounts stay as booked", async ({ page }) => {
  const email = newEmail("fx"), { api } = await createAccount({ email, company: "Gulf Route Co", edition: "exporter" });
  const saved = async () => (await api.from("tenant_data").select("snapshot")).data[0]?.snapshot || {};
  const open = name => page.getByRole("link", { name, exact: true }).click();
  await signIn(page, email);

  await open("Company Settings");
  await page.getByLabel("Currency", { exact: true }).selectOption("AED");
  await page.getByLabel("You buy in").selectOption("Türkiye");
  await page.getByLabel("Goods arrive in").selectOption("United Arab Emirates");
  await page.getByLabel("Add a currency you trade in").selectOption("EUR");
  await page.getByLabel("Add a currency you trade in").selectOption("TRY");
  await page.getByTitle("Make EUR the main one").click();
  for (const c of ["IDR", "USD"]) await page.getByRole("button", { name: `Remove ${c}` }).click();
  await page.getByRole("button", { name: "Save Settings" }).first().click();
  await expect(page.getByText("needs at least one entry")).toBeVisible();              // the old country's cities are gone
  for (const [list, place] of [["Where goods leave from", "Istanbul"], ["Arrival cities", "Dubai"], ["Delivery cities", "Sharjah"]]) await page.getByLabel(list, { exact: true }).fill(place);
  await page.getByRole("button", { name: "Save Settings" }).first().click();
  await expect.poll(async () => (await saved()).config?.currency).toBe("AED");

  await open("Exchange Rates");
  const setRate = async (code, text) => { const row = page.getByRole("row").filter({ hasText: `${code}` }).filter({ has: page.getByRole("button", { name: "Set" }) }); await row.getByRole("spinbutton").fill(text); await row.getByRole("button", { name: "Set" }).click(); };
  await setRate("EUR", "4.25");
  await expect(page.getByText("EUR 1 = AED 4.25").first()).toBeVisible();
  await setRate("TRY", "0.09");
  await expect(page.getByText(/no rate yet/i)).toHaveCount(0);

  await open("Vendors");
  await page.getByRole("button", { name: "+ Add Vendor" }).click();
  await page.getByPlaceholder(/vendor|supplier|name/i).first().fill("Bosphorus Textiles");
  await page.getByRole("button", { name: "💾 Add Vendor" }).click();
  await expect(page.getByText("Bosphorus Textiles").first()).toBeVisible();

  await open("Vendor Invoices");
  await page.getByRole("button", { name: "+ New Vendor Invoice" }).click();
  await page.locator("select").filter({ hasText: "Bosphorus" }).last().selectOption({ index: 1 });
  await page.getByLabel("Currency", { exact: true }).selectOption("EUR");
  await page.getByPlaceholder("Description (for items not in the product list)").fill("Cotton");
  await page.getByPlaceholder("Description (for items not in the product list)").locator("xpath=ancestor::div[.//input[@aria-label='Unit price']][1]").locator("input[type=number]").first().fill("10");
  await page.getByLabel("Unit price").fill("100");
  await page.getByRole("button", { name: "💾 Save invoice" }).click();
  await expect.poll(async () => (await saved()).db?.vendors_purchases?.length).toBe(1);
  const [bill] = (await saved()).db.vendors_purchases;
  expect([bill.currency, bill.total_fc, bill.fx_rate, bill.total]).toEqual(["EUR", 1000, 4.25, 4250]);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();

  await open("Exchange Rates");
  await setRate("EUR", "4.5");
  await expect(page.getByText("EUR 1 = AED 4.50").first()).toBeVisible();
  await expect.poll(async () => (await saved()).db.fx_rates.find(r => r.code === "EUR").rate).toBe(4.5);
  expect((await saved()).db.vendors_purchases[0].total).toBe(4250);                    // a new rate changes no saved document

  await page.reload(); await open("Company Settings");
  await expect(page.getByLabel("Currency", { exact: true })).toBeDisabled();
  await expect(page.getByText("Fixed, because entries are already recorded in AED")).toBeVisible();
});
