// My settings: personal, saved to the person's login, and never able to change more than their own preferences.
import { test, expect, expectSaved, newEmail, signIn, signOut, createAccount, apiAs, sql, PASSWORD } from "./helpers.js";

const link = (page, name) => page.getByRole("link", { name, exact: true });

test("given a client's own choices, they are kept after signing in again and a colleague does not get them", async ({ page, otherPage }) => {
  const email = newEmail("prefs"), mate = newEmail("mate");
  const { tenant } = await createAccount({ email, company: "Prefs Co" }); const other = await createAccount({ email: mate, company: "Temp Co" });
  sql(`update public.tenant_members set tenant_id = '${tenant.id}', role = 'member' where user_id = '${other.userId}'`);
  await signIn(page, email);
  await page.getByTitle("My settings").click();
  await expect(page).toHaveURL("/app/my-settings");
  await page.getByLabel("Your name").fill("Renamed Owner");
  await page.getByRole("radio", { name: /Exporter/ }).click();
  await page.getByLabel("Text size").selectOption("large");
  await page.getByLabel("Page to open when you sign in").selectOption({ label: "Expenses" });
  await page.getByRole("checkbox", { name: "Audit Log" }).uncheck();
  await page.getByRole("button", { name: "Save my settings" }).click();
  await expect(page.getByText("Your settings are saved")).toBeVisible();
  await expect(link(page, "Audit Log")).toHaveCount(0);

  await signOut(page); await signIn(page, email);
  await expect(page).toHaveURL("/app/expenses");
  await expect(link(page, "Expenses")).toBeVisible();
  await expect(link(page, "Audit Log")).toHaveCount(0);
  expect(await page.locator(".crm-root").evaluate(e => getComputedStyle(e).zoom)).toBe("1.12");
  await page.goto("/app/audit");                                        // hidden from the menu, not taken away
  await expect(page.getByRole("heading", { level: 1, name: "Audit Log" })).toBeVisible();
  await page.goto("/app/my-settings");
  await expect(page.getByLabel("Your name")).toHaveValue("Renamed Owner");

  await signIn(otherPage, mate);
  await expect(otherPage).toHaveURL("/app/dashboard");
  await expect(link(otherPage, "My Settings")).toBeVisible();
  expect(await otherPage.locator(".crm-root").evaluate(e => getComputedStyle(e).zoom)).toBe("1");
});

test("given the right current password, a client can change it, and the old one stops working", async ({ page }) => {
  const email = newEmail("pw"); await createAccount({ email, company: "Password Co" }); await signIn(page, email);
  await page.goto("/app/my-settings");
  const change = async (now, next) => { await page.getByLabel("Current password").fill(now); await page.getByLabel("New password").fill(next); await page.getByRole("button", { name: "Change password" }).click(); };
  await change("not-my-password", "second-password-2");
  await expect(page.getByText("Your current password is not correct.")).toBeVisible();
  await change(PASSWORD, "second-password-2");
  await expect(page.getByText("Your password is changed")).toBeVisible();
  await expect(apiAs(email, PASSWORD)).rejects.toThrow();
  await apiAs(email, "second-password-2");
});

test("given a direct call, saving settings cannot change a role, another person or store junk", async () => {
  const a = await createAccount({ email: newEmail("a"), company: "A Co" }), b = await createAccount({ email: newEmail("b"), company: "B Co" });
  expect((await a.api.rpc("save_my_profile", { p_name: "Someone", p_settings: { role: "founder" } })).error).toBeNull();
  const row = id => JSON.parse(sql(`select row_to_json(m) from public.tenant_members m where user_id = '${id}'`));
  expect(row(a.userId)).toMatchObject({ full_name: "Someone", role: "owner", tenant_id: a.tenant.id });
  expect(row(b.userId)).toMatchObject({ full_name: "Test Owner", settings: {} });
  for (const args of [{ p_name: "x", p_settings: {} }, { p_name: "Someone", p_settings: [] }, { p_name: "Someone", p_settings: { junk: "x".repeat(9000) } }]) expect((await a.api.rpc("save_my_profile", args)).error.code).toBe("P0001");
  await a.api.from("tenant_members").update({ role: "viewer" }).eq("user_id", b.userId);
  expect(row(b.userId).role).toBe("owner");
});

test("given a client's own lists and invoice prefix, they are kept with the workspace and used in the forms", async ({ page }) => {
  const email = newEmail("lists"); await createAccount({ email, company: "Lists Co" }); await signIn(page, email);
  await page.goto("/app/settings");
  await page.getByLabel("Expense categories").fill("Diesel\nTea");
  await page.getByLabel("Invoice Prefix").fill("ab/27");
  const saved = page.waitForResponse(r => r.url().includes("/rpc/save_snapshot") && r.ok());
  await page.getByRole("button", { name: "Save Settings" }).last().click(); await saved;

  await page.goto("/app/expenses");                                     // a full load, so this comes from the database
  await page.getByRole("button", { name: "+ Add Expense" }).click();
  await expect(page.getByRole("dialog").locator("option", { hasText: "Diesel" })).toHaveCount(1);
  await expect(page.getByRole("dialog").locator("option", { hasText: "Salaries" })).toHaveCount(0);
  await page.goto("/app/settings");
  await expect(page.getByText("AB-27-1000")).toBeVisible();
});

test("given a manufacturer's own steps and stock costing, production follows them and they are kept", async ({ page }) => {
  const email = newEmail("steps"), a = await createAccount({ email, company: "Own Steps Co" });
  await signIn(page, email); await expectSaved(page); await page.goto("/app/settings");
  await page.getByText("First in, first out (FIFO)").click();
  await page.getByLabel("Name of step 2").fill("Stitching"); await page.getByRole("button", { name: "Remove QC" }).click();
  await page.getByRole("button", { name: "+ Add step" }).click(); await page.getByRole("button", { name: "Save Settings" }).first().click(); await expect(page.getByText(/Check the steps/)).toBeVisible();
  await page.getByLabel("Name of step 4").fill("Packed"); await page.getByRole("button", { name: "Save Settings" }).first().click();
  await expect.poll(async () => { const s = (await a.api.from("tenant_data").select("snapshot").eq("tenant_id", a.tenant.id).single()).data.snapshot.config.settings; return [s.costing, s.flows?.production?.map(x => x.name || x.id)]; }).toEqual(["fifo", ["Planned", "Stitching", "Completed", "Packed"]]);
  await page.reload(); await expect(page.getByLabel("First in, first out (FIFO)")).toBeChecked(); await expect(page.getByLabel("Name of step 2")).toHaveValue("Stitching");
  await page.goto("/app/production"); for (const s of ["Planned", "Stitching", "Completed", "Packed"]) await expect(page.getByRole("button", { name: s, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "QC", exact: true })).toHaveCount(0);
});

test("given an importer's and an exporter's own steps, goods follow them and come into stock once", async ({ page, otherPage }) => {
  const product = { id: "P1", name: "Lamp", unit: "Pcs", current_stock: 0 };
  const goods = async (who, edition, table, row, open, last) => {
    const email = newEmail(edition), a = await createAccount({ email, company: `${edition} steps`, edition }), stored = field => sql(`select ${field} from public.tenant_data where tenant_id = '${a.tenant.id}'`);
    await signIn(who, email); await expectSaved(who); await who.goto("/app/settings");
    await who.getByRole("button", { name: "+ Add step" }).click();
    const names = who.getByLabel(/^Name of step/); await names.last().fill("Papers filed"); await names.nth(await names.count() - 2).fill("At our store");
    await who.getByRole("button", { name: "Save Settings" }).first().click(); await expect.poll(() => stored("snapshot->'config'->'settings'->'flows'")).toContain("At our store"); await expectSaved(who);
    await who.goto("about:blank");
    sql(`update public.tenant_data set snapshot = jsonb_set(jsonb_set(snapshot, '{db,products}', '${JSON.stringify([product])}'), '{db,${table}}', '${JSON.stringify([row])}') where tenant_id = '${a.tenant.id}'`);
    await who.goto(open); who.on("dialog", d => d.accept("GD-1"));
    for (const step of last) { await who.getByRole("button", { name: `→ ${step}` }).first().click(); await expect(who.getByRole("button", { name: `→ ${step}` })).toHaveCount(0); }
    await expect.poll(() => stored(`concat(snapshot->'db'->'products'->0->>'current_stock', ' ', snapshot->'db'->'${table}'->0->>'did', ' ', snapshot->'db'->'${table}'->0->>'step_name')`)).toBe('6 ["stock_in"] Papers filed');
    return stored;
  };
  const shipment = await goods(page, "importer", "shipments", { id: "SHP-1", ref: "A/1", vendor_name: "Far Co", stage: "Customs", currency: "USD", fx_rate: 280, fob_value: 60, eta: "2026-01-01", total_qty: 6, items: [{ product_id: "P1", product_name: "Lamp", qty: 6, unit_price_fc: 10 }] }, "/app/shipments", ["Cleared", "At our store", "Papers filed"]);
  expect(shipment("snapshot->'db'->'shipments'->0->>'gd_no'")).toBe("GD-1");
  await goods(otherPage, "exporter", "consignments", { id: "CSG-1", ref: "B/1", mode: "Air", origin: "Jakarta", arrival_city: "Karachi", status: "Local Delivery", booked_on: "2026-01-01", eta: "2026-01-06", currency: "USD", fx_rate: 280, charges: [], lines: [{ product_id: "P1", product_name: "Lamp", qty: 6, unit_weight_kg: 1, per_carton: 6, unit_price_fc: 10, carrier_id: "x", deliver_to: "Karachi" }] }, "/app/consignments", ["At our store", "Papers filed"]);
});

test("given a distributor's own rider steps and commission, orders follow them and riders earn the new amounts", async ({ page }) => {
  const email = newEmail("riders"), a = await createAccount({ email, company: "Rider Co", edition: "distribution", books: "PKR" }), stored = field => sql(`select ${field} from public.tenant_data where tenant_id = '${a.tenant.id}'`);
  await signIn(page, email); await expectSaved(page); await page.goto("/app/settings");
  await page.getByRole("button", { name: "Remove Packed" }).click(); await page.getByRole("button", { name: "+ Add step" }).click(); await page.getByLabel(/^Name of step/).last().fill("Cash collected");
  await page.getByLabel("A store's first order", { exact: true }).fill("70");
  await page.getByRole("button", { name: "Save Settings" }).first().click(); await expect.poll(() => stored("snapshot->'config'->'settings'->'riderRates'->0->>'first'")).toBe("70"); await expectSaved(page);
  await page.goto("about:blank");
  const order = { id: "11111111-aaaa", order_no: 1, store_id: "S1", rider_id: "R1", status: "Approved", total_value: 500, created_at: new Date().toISOString() };
  sql(`update public.tenant_data set snapshot = jsonb_set(jsonb_set(jsonb_set(snapshot, '{db,orders}', '${JSON.stringify([order])}'), '{db,stores}', '[{"id":"S1","name":"Corner Shop"}]'), '{db,profiles}', '[{"id":"R1","full_name":"Rider One","role":"rider"}]') where tenant_id = '${a.tenant.id}'`);
  await page.goto("/app/rider-orders"); page.on("dialog", d => d.accept());
  for (const step of ["Dispatched", "Delivered", "Cash collected"]) { await page.getByRole("button", { name: `→ ${step}` }).first().click(); await expect(page.getByRole("button", { name: `→ ${step}` })).toHaveCount(0); }
  await expect.poll(() => stored("concat(snapshot->'db'->'orders'->0->>'did', ' ', snapshot->'db'->'orders'->0->>'step_name')")).toBe('["approve", "deliver"] Cash collected');
  await page.goto("/app/rider-commission"); await expect(page.getByText("Rider One")).toBeVisible(); await expect(page.getByText("PKR 70").first()).toBeVisible();
});
