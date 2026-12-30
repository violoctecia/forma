import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import project from "./fixtures/project.ts";

// Pins, the theme and the language move to a window that has nothing of its own.
export default async (p: Page) => {
  let kept: Record<string, string> | undefined,
    reads = 0;
  await p.route("**/__forma/**", (r) => {
    const data = r.request().postDataJSON();
    if (data.action !== "page") return r.fulfill({ json: {} });
    if (data.save) kept = data.save;
    else reads++;
    return r.fulfill({ json: data.save ? { ok: true } : { page: kept } });
  });
  const saved = async (look: (page: Record<string, string>) => boolean) => {
    for (let i = 0; i < 40 && !(kept && look(kept)); i++) await p.waitForTimeout(100);
    assert.ok(kept && look(kept), JSON.stringify(Object.keys(kept || {})));
  };
  const place = new URL("/", p.url()).href;
  const open = async () => {
    await p.goto(place);
    await p.locator("footer .settings-button").waitFor();
  };
  await open();
  assert.equal(reads, 1);
  await project(p);
  await p.evaluate(() => {
    localStorage.setItem("forma.appearance.v2", '{"palette":"ocean","mode":"dark"}');
    localStorage.setItem("forma.language", "en");
    localStorage.setItem("other", "1");
  });
  await open();
  await saved((page) => page["forma.language"] === "en" && !!page["forma.demo.v1"]);
  assert.ok(!("other" in kept!) && !("forma.samples.v1" in kept!));
  // The window has its own data, so the copy is not read again.
  assert.equal(reads, 1);

  await p.evaluate(() => localStorage.clear());
  await open();
  assert.equal(reads, 2);
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  assert.equal(await p.locator("body").getAttribute("data-palette"), "ocean");
};
