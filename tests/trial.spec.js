// The trial locks the workspace when it ends, and the founder can open it again.
import { test, expect, newEmail, signIn, createAccount, sql } from "./helpers.js";

test("given an ended trial, the client is locked out with their data kept, until the founder adds days", async ({ page, otherPage }) => {
  const email = newEmail("trial"), boss = newEmail("boss"), company = `Trial ${email.slice(6, 14)}`;
  const client = await createAccount({ email, company }), founder = await createAccount({ email: boss, company: "Founder Co" });
  sql(`insert into public.platform_admins (user_id) values ('${founder.userId}')`);
  const id = client.tenant.id;
  expect((await client.api.rpc("save_snapshot", { p_tenant: id, p_snapshot: { db: { customers: [{ id: "C-1", name: "Kept" }] } }, p_expected: 0 })).error).toBeNull();
  sql(`update public.tenants set trial_ends_at = now() - interval '1 day' where id = '${id}'`);

  await signIn(page, email);
  for (const address of ["/app/dashboard", "/app/expenses"]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { name: "Your 14-day free trial has ended." })).toBeVisible();
  }
  expect((await client.api.from("tenant_data").select("*")).data, "the database refuses too, not only the screen").toEqual([]);
  expect((await client.api.rpc("save_snapshot", { p_tenant: id, p_snapshot: {}, p_expected: 1 })).error.code).toBe("42501");

  await signIn(otherPage, boss);
  await otherPage.goto("/founder");
  await otherPage.getByPlaceholder("Search company, owner, email, phone…").fill(company);
  await otherPage.getByRole("button", { name: "Manage" }).click();
  await otherPage.getByRole("button", { name: "+14 days" }).click();
  await otherPage.getByRole("button", { name: "Save changes" }).click();
  await expect(otherPage.getByText("Saved.")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Expenses" })).toBeVisible();
  expect((await client.api.from("tenant_data").select("snapshot")).data[0].snapshot.db.customers[0].name).toBe("Kept");
});

test("given a client, they cannot extend their own trial", async () => {
  const { api, tenant } = await createAccount({ email: newEmail("cheat"), company: "Cheat Co" });
  const later = new Date(Date.now() + 9e10).toISOString();
  expect((await api.rpc("founder_set_tenant", { p_tenant: tenant.id, p_status: "active", p_plan: null, p_trial_ends: later, p_notes: null })).error.code).toBe("42501");
  await api.from("tenants").update({ status: "active", trial_ends_at: later }).eq("id", tenant.id);
  expect(sql(`select status from public.tenants where id = '${tenant.id}'`)).toBe("trial");
  expect((await api.rpc("founder_overview")).error.code).toBe("42501");
});
