// One client never sees or changes another's data, whatever they send. Checked against the database itself.
import { readFileSync } from "node:fs";
import { test, expect, newEmail, createAccount, sql, SITE } from "./helpers.js";
import { createClient } from "@supabase/supabase-js";
import { ANON_KEY, ROOT } from "./stack/env.mjs";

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
  for (const table of ["tenants", "tenant_members", "tenant_data", "tenant_invites", "tenant_data_copies", "platform_admins", "auth_mail", "tenant_welcome_emails"]) expect((await anyone.from(table).select("*")).data ?? [], table).toEqual([]);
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

// Looks at every table and function there is, so a new one that was left open fails here without a test of its own.
// `asks` holds the ways to look at who is asking: auth.uid(), or a function that uses it.
const LEFT_OPEN = `
  with t as (select oid, relname as name, relkind in ('v', 'm') as is_view, relrowsecurity, reloptions::text as options from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm')),
       f as (select oid, proname as name, prosrc, prosecdef, prorettype = 'trigger'::regtype as is_trigger, proconfig::text as config from pg_proc where pronamespace = 'public'::regnamespace and not exists (select from pg_depend where objid = pg_proc.oid and deptype = 'e')),
       asks as (select concat('auth\\.uid|\\m(', string_agg(name, '|'), ')\\M') as who from f where prosrc ~ 'auth\\.uid')
  select name || ': row security is off' from t where not is_view and not relrowsecurity
  union all select name || ': a view that skips row security' from t where is_view and coalesce(options, '') !~ 'security_invoker=(true|on)'
  union all select name || ': open without signing in' from t where has_any_column_privilege('anon', oid, 'select, insert, update') or has_table_privilege('anon', oid, 'delete, truncate')
  union all select name || ': can be written to directly' from t where has_any_column_privilege('authenticated', oid, 'insert, update') or has_table_privilege('authenticated', oid, 'delete, truncate')
  union all select distinct tablename || ': a policy that does not look at who is asking' from pg_policies, asks, unnest(array[qual, with_check]) as rule where schemaname = 'public' and rule !~ who
  union all select name || ': full rights without a fixed search_path' from f where prosecdef and coalesce(config, '') !~ 'search_path='
  union all select name || ': runs without signing in' from f where not is_trigger and has_function_privilege('anon', oid, 'execute')
  union all select name || ': does not look at who is asking' from f, asks where not is_trigger and has_function_privilege('authenticated', oid, 'execute') and prosrc !~ who`;
// On purpose: a one-use token is the key to the first two, the third is the text of the public pages, the last says only yes or no.
const ON_PURPOSE = { confirm_email: ["runs without signing in", "does not look at who is asking"], invite_info: ["runs without signing in", "does not look at who is asking"], site_settings: ["runs without signing in", "does not look at who is asking"], tenant_is_open: ["does not look at who is asking"] };

test("given any table or function of TradeDesk, the database lets in only the people it should", () => {
  const otherApp = [...readFileSync(`${ROOT}tests/stack/other-app.sql`, "utf8").matchAll(/create (?:table|function) public\.(\w+)/g)].map(m => m[1]);
  for (const [db, skip] of [["postgres", otherApp], ["own_project", []]]) {
    const open = sql(LEFT_OPEN, db).split("\n").filter(line => !skip.includes(line.split(":")[0]));
    expect(open.sort(), db).toEqual(Object.entries(ON_PURPOSE).flatMap(([name, why]) => why.map(w => `${name}: ${w}`)).sort());
  }
});
