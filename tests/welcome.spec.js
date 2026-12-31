// The welcome email: only a founder can send it, only on purpose, and never twice by mistake.
import { test, expect, newEmail, signIn, createAccount, apiAs, sql, SITE, PASSWORD } from "./helpers.js";

async function newFounder(who) {
  const email = newEmail(who), founder = await createAccount({ email, company: "Founder Co" });
  sql(`insert into public.platform_admins (user_id) values ('${founder.userId}')`);
  return { ...founder, email };
}
const inbox = async to => (await (await fetch(`${SITE}/__outbox?to=${encodeURIComponent(to)}`)).json()).filter(m => m.subject.startsWith("Welcome to TradeDesk"));
const call = async (api, body) => {
  const { data } = await api.auth.getSession();
  const r = await fetch(`${SITE}/functions/v1/tradedesk-welcome`, { method: "POST", headers: { "Content-Type": "application/json", ...(data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};

test("given a founder, the welcome email is shown first and goes out once, when they press Send", async ({ page }) => {
  const founder = await newFounder("boss"), email = newEmail("plant"), company = `Plant ${email.slice(6, 14)}`;
  const client = await createAccount({ email, company });
  await signIn(page, founder.email);
  await page.goto("/founder");
  await page.getByPlaceholder("Search company, owner, email, phone…").fill(company);
  await page.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("button", { name: "Welcome email" }).click();
  const box = page.getByRole("dialog", { name: `Welcome email for ${company}` });
  await expect(box.getByText(`Welcome to TradeDesk, ${company}`)).toBeVisible();
  await expect(box.getByText("Bills of Material: list what goes into each product.")).toBeVisible();
  await expect(box.getByText(email, { exact: true })).toBeVisible();
  expect(await inbox(email)).toEqual([]);

  await box.getByRole("button", { name: "Send email" }).click();
  await expect(box.getByText(`Sent to ${email}.`)).toBeVisible();
  const [mail, ...more] = await inbox(email);
  expect(more).toEqual([]);
  expect(mail).toMatchObject({ to: [email], from: "TradeDesk ERP <tradedesk@example.com>", reply_to: "hello@example.com" });
  expect(mail.text).toContain(`${SITE}/app/dashboard`);
  expect(mail.text).toContain("The last day of your free trial is ");

  expect((await call(founder.api, { action: "send", tenant: client.tenant.id, to: email })).error).toContain("in the last 24 hours");
  expect(await inbox(email)).toHaveLength(1);
});

test("given anyone who is not a founder, nothing is shown and nothing is sent", async () => {
  const email = newEmail("target"), target = await createAccount({ email, company: "Target Co" });
  const other = await createAccount({ email: newEmail("other"), company: "Other Co" });
  for (const action of ["preview", "send"]) {
    expect((await call(other.api, { action, tenant: target.tenant.id, to: email })).status).toBe(403);
    expect((await call(target.api, { action, tenant: target.tenant.id, to: email })).status).toBe(403);
  }
  for (const [fn, args] of [["founder_welcome_info", { p_tenant: target.tenant.id }], ["claim_welcome_email", { p_tenant: target.tenant.id, p_email: email }], ["release_welcome_email", { p_id: target.tenant.id }]]) expect((await other.api.rpc(fn, args)).error.code, fn).toBe("42501");
  expect(await inbox(email)).toEqual([]);
});

test("given a sign-up, no welcome email goes out by itself", async () => {
  const email = newEmail("quiet"); await createAccount({ email, company: "Quiet Co" }); await apiAs(email, PASSWORD);
  expect(await inbox(email)).toEqual([]);
  expect(sql("select count(*) from public.tenant_welcome_emails where email = '" + email + "'")).toBe("0");
});

test("given a refused message, a changed address or a locked workspace, the founder is told and can try again", async () => {
  const { api } = await newFounder("careful"), email = `refused-${newEmail("x")}`, client = await createAccount({ email, company: "Refused Co" });
  const send = to => call(api, { action: "send", tenant: client.tenant.id, to });
  expect((await send(email)).error).toContain("Nothing was sent");
  expect((await send(email)).error).toContain("Nothing was sent");                 // not held back by the 24 hours
  expect((await send("someone-else@example.com")).error).toContain("has changed");
  sql(`update public.tenants set trial_ends_at = now() - interval '1 day' where id = '${client.tenant.id}'`);
  expect((await send(email)).error).toContain("locked");
});
