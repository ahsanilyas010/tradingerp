// Two people of one business working at the same time in the full screens.
import { test, expect, createAccount, newEmail, register, signIn, expectSaved, addCustomer, sql } from "./helpers.js";

const db = async a => (await a.api.from("tenant_data").select("snapshot").eq("tenant_id", a.tenant.id).single()).data.snapshot.db;
const notes = page => page.getByRole("status", { name: "Changes by a colleague" });
async function twoPeople(page, otherPage) {
  const email = newEmail("together"), a = await createAccount({ email, company: "Together Co" });
  for (const p of [page, otherPage]) { await signIn(p, email); await expectSaved(p); }
  return { ...a, email };
}
// Holds a page's saves back, so both people have changed something before either is told about the other.
async function holdSaves(page) { let go; const wait = new Promise(r => { go = r; }); await page.route("**/rpc/save_snapshot", async r => { await wait; await r.continue(); }); return () => go(); }
async function editCustomer(page, name, fill) {
  await page.locator("main, body").last().getByText(name).last().click(); await page.getByRole("dialog").getByRole("button", { name: /Edit Customer/i }).click();
  const form = page.getByRole("dialog"); await fill(form); await form.getByRole("button", { name: /💾/ }).click(); await expect(form).toHaveCount(0);
}

test("given two people adding records at once, both are kept and nobody has to reload", async ({ page, otherPage }) => {
  const a = await twoPeople(page, otherPage);
  for (const p of [page, otherPage]) await p.goto("/app/customers");
  for (const p of [page, otherPage]) await expectSaved(p);
  await addCustomer(page, "First Person Shop"); await expectSaved(page);
  const release = await holdSaves(otherPage);
  await otherPage.getByRole("button", { name: "Add customer" }).first().click(); await otherPage.getByPlaceholder("Business name").fill("Second Person Shop"); await otherPage.getByRole("button", { name: /💾 Add customer/i }).click();
  release(); await expectSaved(otherPage);
  await expect.poll(async () => (await db(a)).customers.map(c => c.name).sort()).toEqual(["First Person Shop", "Second Person Shop"]);
  await expect(otherPage.getByText("First Person Shop").first()).toBeAttached(); await expect(otherPage.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByText("Second Person Shop").first()).toBeAttached({ timeout: 40_000 });
});

test("given two people changing the same phone number, the second is asked which one to keep", async ({ page, otherPage }) => {
  const a = await twoPeople(page, otherPage);
  await page.goto("/app/customers"); await addCustomer(page, "Shared Shop"); await expectSaved(page);
  await otherPage.goto("/app/customers"); await expect(otherPage.getByText("Shared Shop").first()).toBeAttached(); await expectSaved(otherPage);
  const phone = form => form.getByPlaceholder("With country code");
  const release = await holdSaves(otherPage);
  await editCustomer(otherPage, "Shared Shop", f => phone(f).fill("03222222222"));
  await editCustomer(page, "Shared Shop", f => phone(f).fill("03111111111")); await expectSaved(page);
  await expect.poll(async () => (await db(a)).customers[0].mobile).toBe("03111111111");
  release(); await expect(notes(otherPage)).toContainText("Shared Shop"); await expect(notes(otherPage)).toContainText("03111111111"); await expect(notes(otherPage)).toContainText("03222222222");
  expect((await db(a)).customers[0].mobile).toBe("03111111111");
  await notes(otherPage).getByRole("button", { name: "Use mine" }).click(); await expect(notes(otherPage)).toHaveCount(0);
  await expect.poll(async () => (await db(a)).customers[0].mobile).toBe("03222222222");
});

test("given a form that is open while a colleague saves the same customer, both changes are kept", async ({ page, otherPage }) => {
  test.setTimeout(90_000);
  const a = await twoPeople(page, otherPage);
  await page.goto("/app/customers"); await addCustomer(page, "Open Form Shop"); await expectSaved(page);
  await otherPage.goto("/app/customers"); await otherPage.getByText("Open Form Shop").last().click(); await otherPage.getByRole("dialog").getByRole("button", { name: /Edit Customer/i }).click();
  await otherPage.getByRole("dialog").getByPlaceholder("City").fill("Multan");
  await editCustomer(page, "Open Form Shop", f => f.getByPlaceholder("With country code").fill("03111111111")); await expectSaved(page);
  await addCustomer(page, "Arrives Later"); await expectSaved(page);
  await expect(otherPage.getByRole("dialog").getByPlaceholder("City")).toHaveValue("Multan");
  await otherPage.getByRole("dialog").getByRole("button", { name: /💾/ }).click();
  await expect.poll(async () => { const c = (await db(a)).customers.find(x => x.name === "Open Form Shop"); return [c.city, c.mobile]; }).toEqual(["Multan", "03111111111"]);
  await expect(otherPage.getByText("Arrives Later").first()).toBeAttached({ timeout: 40_000 });
});

test("given settings being filled in while a colleague saves other settings, both are kept and the page shows them", async ({ page, otherPage }) => {
  test.setTimeout(90_000);
  const a = await twoPeople(page, otherPage), saved = async () => (await a.api.from("tenant_data").select("snapshot").eq("tenant_id", a.tenant.id).single()).data.snapshot;
  for (const p of [page, otherPage]) await p.goto("/app/settings");
  for (const p of [page, otherPage]) await expectSaved(p);
  await otherPage.locator("label:text-is('Phone') + input, label:has-text('Phone') input").first().fill("0421234567");
  await page.locator("label:text-is('Address') + input, label:has-text('Address') input").first().fill("Lahore"); await page.getByRole("button", { name: /Save/ }).last().click(); await expectSaved(page);
  await expect.poll(async () => (await saved()).company.address).toBe("Lahore");
  await otherPage.getByRole("button", { name: /Save/ }).last().click();
  await expect.poll(async () => { const c = (await saved()).company; return [c.address, c.phone]; }, { timeout: 20_000 }).toEqual(["Lahore", "0421234567"]);
  await expect(otherPage.locator("label:text-is('Address') + input, label:has-text('Address') input").first()).toHaveValue("Lahore");
});

test("given a clash just before quick entry opens, the note is read first and its choice is saved", async ({ page, otherPage }) => {
  const a = await twoPeople(page, otherPage);
  await page.goto("/app/customers"); await addCustomer(page, "Quick Shop"); await expectSaved(page);
  await otherPage.goto("/app/customers"); await expect(otherPage.getByText("Quick Shop").first()).toBeAttached(); await expectSaved(otherPage);
  const phone = form => form.getByPlaceholder("With country code"), release = await holdSaves(otherPage);
  await editCustomer(otherPage, "Quick Shop", f => phone(f).fill("03222222222"));
  await editCustomer(page, "Quick Shop", f => phone(f).fill("03111111111")); await expectSaved(page);
  await expect.poll(async () => (await db(a)).customers[0].mobile).toBe("03111111111");
  await otherPage.evaluate(() => { history.pushState(null, "", "/app/quick"); dispatchEvent(new PopStateEvent("popstate")); }); release();
  await expect(notes(otherPage)).toContainText("03222222222"); await expect(otherPage.getByText("Please read this first")).toBeVisible();
  await notes(otherPage).getByRole("button", { name: "Use mine" }).click(); await expect(otherPage.getByText("Please read this first")).toHaveCount(0);
  await expect.poll(async () => (await db(a)).customers[0].mobile).toBe("03222222222");
});

test("given something is left out while signing out, the person stays signed in and reads why", async ({ page, otherPage }) => {
  const a = await twoPeople(page, otherPage), phone = form => form.getByPlaceholder("With country code");
  await page.goto("/app/customers"); await addCustomer(page, "Shared Shop"); await expectSaved(page);
  await otherPage.goto("/app/customers"); await expect(otherPage.getByText("Shared Shop").first()).toBeAttached(); await expectSaved(otherPage);
  const release = await holdSaves(otherPage);
  await editCustomer(otherPage, "Shared Shop", f => phone(f).fill("03222222222"));
  await editCustomer(page, "Shared Shop", f => phone(f).fill("03111111111")); await expectSaved(page);
  await expect.poll(async () => (await db(a)).customers[0].mobile).toBe("03111111111");
  await otherPage.getByRole("button", { name: "Sign out" }).click(); release();
  await expect(notes(otherPage)).toContainText("You are still signed in"); await expect(notes(otherPage)).toContainText("03222222222");
  await otherPage.getByRole("button", { name: "Sign out" }).click(); await expect(otherPage).toHaveURL("/");
});

test("given the owner clears the sample data while a colleague has them open, they do not come back", async ({ page, otherPage }) => {
  const email = newEmail("samples"), names = () => sql(`select string_agg(c->>'name', ',') from public.tenant_data d join public.tenant_members m using (tenant_id), jsonb_array_elements(d.snapshot->'db'->'customers') c where m.email = '${email}'`);
  await register(page, { email, company: "Two Screens Co", edition: "manufacturing", start: "Sample data" }); await expectSaved(page);
  await signIn(otherPage, email); await otherPage.goto("/app/customers"); await expectSaved(otherPage);
  await page.goto("/app/settings");
  await page.getByRole("button", { name: "Clear sample data" }).click(); await page.getByLabel("Type CLEAR to confirm").fill("CLEAR");
  await page.getByRole("button", { name: "Delete the sample data" }).click(); await expect(page).toHaveURL("/app/dashboard");
  await addCustomer(otherPage, "Added With Samples Open"); await expectSaved(otherPage);
  await expect.poll(names).toBe("Added With Samples Open");
});
