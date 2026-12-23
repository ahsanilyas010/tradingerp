// One client never sees or changes another's data, whatever they send. Checked against the database itself.
import { test, expect, newEmail, createAccount, sql, SITE } from "./helpers.js";
import { createClient } from "@supabase/supabase-js";
import { ANON_KEY } from "./stack/env.mjs";

const REFUSED = "42501";       // "not authorized", so a misspelled call cannot pass for a refusal

const save = (who, tenant, snapshot, version = 0) => who.rpc("save_snapshot", { p_tenant: tenant, p_snapshot: snapshot, p_expected: version });

test("given two clients, neither can read, change or delete the other's data", async () => {
  const a = await createAccount({ email: newEmail("a"), company: "A Co" }), b = await createAccount({ email: newEmail("b"), company: "B Co", edition: "exporter" });
  expect((await save(a.api, a.tenant.id, { db: { secret: "A" } })).error).toBeNull();
  expect((await save(b.api, b.tenant.id, { db: { secret: "B" } })).error).toBeNull();

  expect((await b.api.from("tenants").select("name")).data).toEqual([{ name: "B Co" }]);
  expect((await b.api.from("tenant_members").select("email")).data).toHaveLength(1);
  expect((await b.api.from("tenant_data").select("snapshot")).data).toEqual([{ snapshot: { db: { secret: "B" } } }]);
  expect((await b.api.from("tenant_data").select("*").eq("tenant_id", a.tenant.id)).data).toEqual([]);

  expect((await save(b.api, a.tenant.id, { db: { secret: "stolen" } }, 1)).error.code).toBe(REFUSED);
  await b.api.from("tenant_data").update({ snapshot: {} }).eq("tenant_id", a.tenant.id);
  await b.api.from("tenant_data").delete().eq("tenant_id", a.tenant.id);
  await b.api.from("tenant_members").update({ tenant_id: a.tenant.id }).eq("user_id", b.userId);
  expect(sql(`select snapshot->'db'->>'secret' from public.tenant_data where tenant_id = '${a.tenant.id}'`)).toBe("A");
  expect(sql(`select tenant_id from public.tenant_members where user_id = '${b.userId}'`)).toBe(b.tenant.id);
});

test("given nobody signed in, no TradeDesk table can be read", async () => {
  await createAccount({ email: newEmail("x"), company: "X Co" });
  const anyone = createClient(SITE, ANON_KEY, { auth: { persistSession: false } });
  for (const table of ["tenants", "tenant_members", "tenant_data", "tenant_invites", "tenant_data_copies", "platform_admins", "auth_mail"]) expect((await anyone.from(table).select("*")).data ?? [], table).toEqual([]);
});

test("given two people saving at once, the second is told instead of overwriting the first", async () => {
  const { api, tenant } = await createAccount({ email: newEmail("race"), company: "Race Co" });
  expect((await save(api, tenant.id, { db: { n: 1 } })).error).toBeNull();
  expect((await save(api, tenant.id, { db: { n: 2 } }, 1)).error).toBeNull();
  expect((await save(api, tenant.id, { db: { n: 3 } }, 1)).error.message).toContain("conflict");
});

test("given a viewer, the database refuses their changes", async () => {
  const { api, tenant, userId } = await createAccount({ email: newEmail("viewer"), company: "Viewer Co" });
  expect((await save(api, tenant.id, { db: {} })).error).toBeNull();
  sql(`update public.tenant_members set role = 'viewer' where user_id = '${userId}'`);
  expect((await save(api, tenant.id, { db: { changed: true } }, 1)).error.code).toBe(REFUSED);
});

test("given the other app in the same database, TradeDesk clients stay out of it and its own sign-up still works", async () => {
  const client = await createAccount({ email: newEmail("client"), company: "Client Co" });
  expect((await client.api.from("products").select("*")).data).toEqual([]);
  expect((await client.api.from("profiles").select("*")).data).toEqual([]);
  expect((await client.api.rpc("submit_order")).error.code).toBe(REFUSED);
  expect(sql(`select count(*) from public.user_roles where user_id = '${client.userId}'`)).toBe("0");

  const rider = await createAccount({ email: newEmail("rider") });
  expect(sql(`select role from public.user_roles where user_id = '${rider.userId}'`)).toBe("rider");
  expect((await rider.api.from("products").select("name")).data).toEqual([{ name: "Other app product" }]);
  expect((await rider.api.rpc("submit_order")).error).toBeNull();
  expect((await rider.api.rpc("my_workspace")).data.tenant).toBeNull();
  expect((await rider.api.rpc("save_my_profile", { p_name: "Rider", p_settings: {} })).error.code).toBe(REFUSED);
});
