// Addresses and keys of the test copy. The secret is a made-up value that only the local containers know.
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Ports below 32768: Linux hands out the higher ones to outgoing connections, so a test run could find them taken.
export const SITE = "http://localhost:24390", AUTH = "http://127.0.0.1:24391", REST = "http://127.0.0.1:24392";
const SECRET = "local-tests-only-not-a-real-secret-0123456789";
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const key = role => {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role, iss: "tradedesk-tests", iat: 1700000000, exp: 4000000000 })}`;
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};
export const ANON_KEY = key("anon"), SERVICE_KEY = key("service_role");

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const compose = ["compose", "-f", `${ROOT}tests/docker-compose.yml`];
export const docker = (args, opts = {}) => execFileSync("docker", [...compose, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], ...opts });
/** Runs SQL as the database owner and returns the plain output. */
export const sql = (text, db = "postgres") => docker(["exec", "-T", "db", "psql", "-U", "postgres", "-d", db, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], { input: text }).trim();
