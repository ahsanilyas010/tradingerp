// Every screen of every edition opens, in a new empty workspace and in one with sample data.
import { test, expect, newEmail, createAccount, signIn } from "./helpers.js";
import { PROFILES } from "../src/data/profiles.js";

// What a sum over nothing, or a field that is not there, looks like on a screen.
const BROKEN = /\bNaN\b|\bundefined\b|\bnull\b|\bInfinity\b|\[object Object\]|Invalid Date|We could not find this page/;

for (const edition of Object.keys(PROFILES)) for (const start of ["blank", "sample"]) test(`given a new ${edition} client (${start} start), every screen in the menu opens`, async ({ page }) => {
  const email = newEmail(edition); await createAccount({ email, company: "Every Screen Co", edition, start });
  await signIn(page, email);
  const menu = page.getByRole("navigation").getByRole("link"), title = page.getByRole("heading", { level: 1 });
  await expect(menu.first()).toBeVisible();
  // Quick entry is a page of its own, without this menu (quick.spec.js).
  const screens = (await menu.evaluateAll(links => links.map(a => a.getAttribute("href")))).filter(s => s !== "/app/quick");
  expect(screens.length).toBeGreaterThan(20);
  for (const screen of screens) {
    await page.locator(`nav a[href="${screen}"]`).click();
    await expect(title, screen).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(screen);
    expect((await page.locator("body").innerText()).match(BROKEN)?.[0], screen).toBeUndefined();
  }
});
