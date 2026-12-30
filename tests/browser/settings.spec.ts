import type { Page } from "playwright-core";
import assert from "node:assert/strict";

// The language is called "Русский" in any interface.
const russian = (p: Page) =>
  p.evaluate(() => {
    const found: string[] = [];
    for (const n of document.body.querySelectorAll("*")) {
      const texts = [...n.childNodes]
        .filter((c) => c.nodeType === Node.TEXT_NODE)
        .map((c) => c.textContent!);
      for (const name of ["aria-label", "data-tip", "placeholder", "title", "aria-description"])
        texts.push(n.getAttribute(name) ?? "");
      found.push(...texts.filter((x) => /[а-яё]/i.test(x) && x !== "Русский"));
    }
    return found;
  });

export default async (p: Page) => {
  const box = p.locator("#qbrand");
  const dialog = p.locator("dialog.settings");
  await box.fill("Не потеряй черновик");
  // The dialog opens by keyboard and gives the focus back.
  await p.getByRole("button", { name: "Настройки", exact: true }).press("Enter");
  await dialog.getByRole("heading", { name: "Настройки" }).waitFor();
  assert.deepEqual(await dialog.locator(".setting strong").allTextContents(), [
    "Тема",
    "Режим",
    "Язык",
    "Подсказки следующего сообщения",
  ]);
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await p.evaluate(() => document.activeElement!.ariaLabel), "Настройки");

  const choose = async (name: string) => {
    await p.locator(".settings-button").click();
    await Promise.all([p.waitForEvent("load"), dialog.getByRole("radio", { name }).click()]);
    await box.waitFor();
  };
  await choose("English");
  assert.equal(await p.evaluate(() => document.documentElement.lang), "en");
  assert.equal(await box.inputValue(), "Не потеряй черновик");
  await p.locator(".settings-button").click();
  assert.ok(await dialog.getByRole("radio", { name: "English" }).isChecked());
  await p.keyboard.press("Escape");
  await choose("Русский");
  await p.getByRole("button", { name: "Настройки", exact: true }).waitFor();
  assert.equal(await box.inputValue(), "Не потеряй черновик");

  // A new Forma follows the browser. Nothing on its screens is left in Russian.
  const other = await p.context().browser()!.newPage({ locale: "en-US" });
  try {
    other.setDefaultTimeout(4000);
    await other.goto(new URL("/?demo=1", p.url()).href);
    await other.locator("#qbrand").waitFor();
    assert.deepEqual(await russian(other), []);
    await other.getByRole("button", { name: "Settings", exact: true }).click();
    assert.deepEqual(await russian(other), []);
    await other.keyboard.press("Escape");
    await other.keyboard.press("Alt+KeyN");
    await other.locator(".welcome").first().waitFor();
    assert.deepEqual(await russian(other), []);
    await other.keyboard.press("Meta+KeyK");
    await other.locator("dialog.search").waitFor();
    assert.deepEqual(await russian(other), []);
  } finally {
    await other.close();
  }
};
