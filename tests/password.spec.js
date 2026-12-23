// Forgotten password, from the request to signing in with the new one.
import { test, expect, newEmail, signIn, createAccount, apiAs, lastEmail, SITE, PASSWORD } from "./helpers.js";

test("given a forgotten password, the emailed link sets a new one, once", async ({ page, otherPage }) => {
  const email = newEmail("forgot"); await createAccount({ email, company: "Forgot Co" });
  await page.goto("/login");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL("/forgot");
  await page.locator("input[type=email]").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  const { link } = await lastEmail(email, "password");

  await page.goto("about:blank"); await page.goto(link);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await page.locator("input[type=password]").fill("brand-new-pass-1");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL("/app/dashboard");
  await expect(apiAs(email, PASSWORD)).rejects.toThrow();
  await apiAs(email, "brand-new-pass-1");

  await otherPage.goto(link);
  await otherPage.locator("input[type=password]").fill("someone-elses-pass");
  await otherPage.getByRole("button", { name: "Save password" }).click();
  await expect(otherPage.getByRole("button", { name: "Send me a new link" })).toBeVisible();
  await expect(otherPage).not.toHaveURL(/\/app/);
  await apiAs(email, "brand-new-pass-1");
});

test("given an address without a login, the answer is the same and nothing is sent", async () => {
  const email = newEmail("nobody");
  const r = await fetch(`${SITE}/functions/v1/tradedesk-mail`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reset", email }) });
  expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
  expect(await (await fetch(`${SITE}/__outbox?to=${email}`)).json()).toEqual([]);
});
