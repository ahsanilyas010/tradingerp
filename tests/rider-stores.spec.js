// Stores that riders add in the field, and the customers list of the office.
import { test, expect, newEmail, createAccount, signIn } from "./helpers.js";

test("given a store a rider added, its card adds it to the customers", async ({ page }) => {
  const email = newEmail("distributor"); await createAccount({ email, company: "Rider Stores Co", edition: "distribution", start: "sample" });
  await signIn(page, email);
  page.on("dialog", d => d.accept());
  await page.locator('nav a[href="/app/customers"]').click();
  await page.getByText("Station Snack Bar").first().click();
  await page.getByRole("button", { name: "Import to Customers" }).click();
  await expect(page.getByText(/1 imported, 0 linked/)).toBeVisible();
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(page.getByText("✅ Synced")).toBeVisible();
});
