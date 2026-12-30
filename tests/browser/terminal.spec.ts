import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import project from "./fixtures/project.ts";
import { createServer } from "node:http";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

// The project of the check has no real folder, and a command must not run in another one.
// Give the same handler a folder of its own instead of adding it to the user's list.
export default async (p: Page) => {
  const { terminalCommand } = await import("../../src/server/terminal-server.ts");
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "forma-terminal-")));
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    let body = "";
    for await (const part of req) body += part;
    await terminalCommand(JSON.parse(body), res, async () => folder);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await check(p, "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/", folder);
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(folder, { recursive: true, force: true });
  }
};
async function check(p: Page, place: string, folder: string) {
  let sends = 0;
  // Sent there from the page itself: WebKit loses the body of a redirected request.
  await p.addInitScript(() => {
    const send = window.fetch;
    window.fetch = (url, init) => {
      const place = document.documentElement.dataset.terminal;
      if (!place || !String(init?.body).includes('"action":"terminal"')) return send(url, init);
      return send(place, { method: "POST", body: init!.body, signal: init!.signal });
    };
  });
  await p.route("**/__forma/**", (r) => {
    const data = r.request().postDataJSON();
    if (data.action === "terminal") return r.continue();
    if (data.text) sends++;
    return r.fulfill({ json: data.status ? { connected: true } : {} });
  });
  await project(p);
  await p.goto(new URL("/", p.url()).href);
  await p.locator("footer .connected").waitFor();
  await p.locator(".shortcuts button").first().click();
  const chat = p.locator(".chat:has(.welcome)").first();
  const q = chat.locator(".form textarea"),
    result = chat.locator(".command-output");
  await q.fill("раз два три");
  await q.press("Control+w");
  assert.equal(await q.inputValue(), "раз два ");
  await q.press("Control+y");
  assert.equal(await q.inputValue(), "раз два три");
  if (process.platform === "darwin") await q.press("Control+a");
  else await q.press("Home");
  await q.press("Control+k");
  assert.equal(await q.inputValue(), "");
  await q.pressSequentially("!pwd");
  await q.press("Enter");
  await chat.getByText("Папка проекта недоступна").waitFor();
  await p.evaluate((place) => (document.documentElement.dataset.terminal = place), place);
  await q.fill("");
  await q.pressSequentially("!pwd");
  await q.press("Enter");
  await result.getByText(folder).waitFor();
  await q.pressSequentially("!printf 'forma-test'");
  await q.press("Enter");
  await result.getByText("forma-test").waitFor();
  assert.equal(await q.inputValue(), "");
  await q.fill("!exit 7");
  await q.press("Enter");
  assert.equal(await q.inputValue(), "!exit 7");
  await chat.locator(".send").click();
  await chat.getByText("Код 7").waitFor();
  await q.pressSequentially("!printf start; sleep 10");
  await q.press("Enter");
  await result.getByText("start").waitFor();
  await q.press("Control+c");
  await chat.getByText("Остановлено").waitFor();
  await q.fill("Слово!");
  await q.press("Control+u");
  assert.equal(await q.inputValue(), "");
  assert.equal(sends, 0);
}
