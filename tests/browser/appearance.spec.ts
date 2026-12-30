import type { Page } from "playwright-core";
import assert from "node:assert/strict";
export default async (p: Page) => {
  const button = p.getByRole("button", { name: "Настройки", exact: true });
  const panel = p.locator("dialog.settings");
  const choose = (name: string) => p.getByRole("radio", { name, exact: true }).click();
  const colors = () =>
    p.evaluate(() =>
      ["body", "#sidebar", ".user", ".form"].map((sel, i) => {
        const style = getComputedStyle(document.querySelector(sel)!);
        return i === 3 ? style.getPropertyValue("--glass").trim() : style.backgroundColor;
      }),
    );
  const palette = () =>
    p.evaluate(() => [document.body.dataset.palette, document.body.classList.contains("light")]);
  const original = await colors();
  async function typography() {
    return p
      .locator(".feed")
      .first()
      .evaluate(async (feed) => {
        const { markdown } = await import("/src/web/markdown/markdown.ts");
        const node = document.createElement("div");
        node.className = "text";
        feed.append(node);
        markdown(
          node,
          "### Заголовок\n\nСтрока **ответа** и [ссылка](https://example.org)\n\n- Один\n- Два",
          {},
        );
        const style = (s: string) => getComputedStyle(node.querySelector(s)!);
        const result = [
          style("p").fontSize,
          style("p").lineHeight,
          style("p").letterSpacing,
          style("strong").fontWeight,
          style("h3").fontSize,
          style("h3").fontWeight,
          style("li+li").marginTop,
          style("a").textDecorationLine,
        ];
        node.remove();
        return result;
      });
  }
  const expected = ["14px", "22.75px", "normal", "700", "16px", "600", "4px", "underline"];
  assert.deepEqual(await typography(), expected);
  assert.deepEqual(await palette(), ["graphite", true]);
  const draft = p.locator("#qbrand");
  await draft.fill("Не потеряй черновик");
  await p.emulateMedia({ colorScheme: "dark" });
  await button.click();
  await choose("Ocean");
  assert.deepEqual(await palette(), ["ocean", true]);
  await choose("Система");
  const ocean = await colors();
  assert.deepEqual(await typography(), expected);
  assert.deepEqual(await palette(), ["ocean", false]);
  assert.ok(ocean[0].includes("0.242641") && ocean[2].includes("0.445224"));
  await p.emulateMedia({ colorScheme: "light" });
  await p.waitForFunction(() => document.body.classList.contains("light"));
  await choose("Тёмная");
  assert.deepEqual(await colors(), ocean);
  await p.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await p.reload();
  await button.waitFor();
  assert.deepEqual(await colors(), ocean);
  assert.equal(await draft.inputValue(), "Не потеряй черновик");
  const project = p.locator(".project .action").first();
  const look = () =>
    project.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  const old = await look();
  await project.hover();
  await p.waitForTimeout(220);
  assert.deepEqual(await look(), old);
  assert.equal(
    await p
      .locator(".project-symbol")
      .evaluateAll((ns) => new Set(ns.map((n) => n.innerHTML)).size),
    1,
  );
  assert.equal(
    await p
      .locator(".ui-icon")
      .evaluateAll(
        (ns) =>
          ns.length > 5 &&
          ns.every(
            (n) =>
              /^0 0 (16 16|20 20)$/.test(n.getAttribute("viewBox")!) &&
              [...n.children].every((d) => getComputedStyle(d).strokeWidth === "1px"),
          ),
      ),
    true,
    "Every icon is drawn in one style",
  );
  // An open project shows an open folder.
  const folder = () =>
    p
      .locator(".project-symbol")
      .first()
      .evaluate((n) => [...n.children].map((x) => getComputedStyle(x).display !== "none"));
  assert.deepEqual(await folder(), [true, false]);
  await project.click();
  assert.deepEqual(await folder(), [false, true]);
  await project.click();
  await p.setViewportSize({ width: 600, height: 460 });
  // One change to the final chat width, regardless of how many chat panes are visible.
  const widths = await p.evaluate(async () => {
    const main = document.querySelector("main"),
      sizes = new Set([main!.offsetWidth]);
    const obs = new ResizeObserver(() => sizes.add(main!.offsetWidth));
    obs.observe(main!);
    document.querySelector<HTMLElement>("#hide")!.click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    obs.disconnect();
    return [...sizes];
  });
  assert.equal(widths.length, 2);
  assert.equal(widths.at(-1), 550);
  assert.deepEqual(await typography(), expected);
  await button.focus();
  await button.press("Enter");
  await panel.waitFor();
  const r = await panel.boundingBox();
  assert.ok(r!.x >= 0 && r!.y >= 0 && r!.x + r!.width <= 600 && r!.y + r!.height <= 460);
  await choose("Графит");
  await choose("Светлая");
  assert.deepEqual(await colors(), original);
  await p.mouse.click(590, 20);
  assert.equal(await panel.isVisible(), false);
  await p.waitForTimeout(150);
  await p.evaluate(() => {
    localStorage.setItem("forma.appearance.v2", "{");
    const s = JSON.parse(localStorage.getItem("forma.samples.v1")!);
    s.light = false;
    localStorage.setItem("forma.samples.v1", JSON.stringify(s));
  });
  await p.reload();
  await button.waitFor();
  assert.deepEqual(await palette(), ["graphite", false]);
  // The new colors replace an old choice once, but not its light mode.
  await p.evaluate(() => {
    localStorage.removeItem("forma.appearance.v2");
    localStorage.setItem("forma.appearance.v1", '{"palette":"ocean","mode":"light"}');
  });
  await p.reload();
  await button.waitFor();
  assert.deepEqual(await palette(), ["graphite", true]);
  console.log(
    "OK — palettes, OS appearance, reload, legacy fallback, one resize per toggle, uniform icons",
  );
};
