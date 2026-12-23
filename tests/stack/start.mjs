// Starts a fresh test copy and installs TradeDesk in it the way it was installed on the live project:
// the other app first, then supabase/shared/tradedesk_shared_project.sql, then supabase/migrations.
import { readFileSync, readdirSync } from "node:fs";
import { AUTH, REST, ANON_KEY, ROOT, docker, sql } from "./env.mjs";

const waitFor = async (what, check) => {
  for (let i = 0; i < 120; i++) { try { if (await check()) return; } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 500)); }
  docker(["logs", "--tail", "40"], { stdio: "inherit" });
  throw new Error(`${what} did not start within a minute`);
};
const file = p => readFileSync(`${ROOT}${p}`, "utf8");
const files = dir => readdirSync(`${ROOT}${dir}`).filter(f => f.endsWith(".sql")).sort().map(f => file(`${dir}/${f}`));
const migrations = files("supabase/migrations");

docker(["down", "-v", "--remove-orphans"], { stdio: "ignore" });
docker(["up", "-d", "--quiet-pull"], { stdio: "inherit" });
await waitFor("The sign-in service", async () => (await fetch(`${AUTH}/health`)).ok);

// A second database for a project of its own (README, "Supabase setup"), with no other app.
sql("create database own_project");
docker(["exec", "-T", "db", "sh", "-c", "pg_dump -U postgres --schema-only -n auth postgres | psql -U postgres -d own_project -X -q -v ON_ERROR_STOP=1"], { stdio: ["ignore", "ignore", "inherit"] });
for (const m of [...files("supabase/standalone"), ...migrations]) sql(m, "own_project");

sql(file("tests/stack/other-app.sql"));
sql(file("supabase/shared/tradedesk_shared_project.sql"));
for (const m of migrations) sql(m);
sql("notify pgrst, 'reload schema'");
await waitFor("The data service", async () => (await fetch(`${REST}/rpc/invite_info`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ANON_KEY}` }, body: '{"p_token":"x"}' })).ok);
console.log("Test copy is ready.");
