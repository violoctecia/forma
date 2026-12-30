import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Folder } from "../../src/shared/types.ts";

// A new person sees an empty window that says what to do, and no invented chats.
export default async (p: Page) => {
  const folders: Folder[] = [];
  let warming = true,
    signedIn = false;
  await p.route("**/__forma/**", (r) => {
    const d = r.request().postDataJSON() || {},
      ok = (json: unknown) => r.fulfill({ json });
    if (d.status) return ok({ connected: signedIn, sessions: true });
    if (d.action === "credentials") return ok({ claude: signedIn, codex: signedIn });
    if (d.action === "list")
      return ok({
        sessions: [],
        warming,
        ready: { Claude: true, Codex: true },
        workspace: { chats: [], projects: [], folders },
      });
    if (d.action === "folders")
      return ok({
        path: d.path || "/home",
        up: [{ name: "home", path: "/home" }, ...(d.path ? [{ name: "shop", path: d.path }] : [])],
        names: d.path ? [] : ["shop"],
      });
    if (d.action === "add-folder") {
      const folder = { project: "shop", projectKey: "key-shop" };
      folders.push({ ...folder, added: 1 });
      return ok(folder);
    }
    return ok({});
  });
  const live = new URL("/", p.url()).href,
    start = p.locator("#empty");
  const title = (text: string) => start.getByRole("heading", { name: text }).waitFor();

  await p.goto(live);
  await start.waitFor({ state: "attached" });
  await p.waitForTimeout(400);
  assert.equal(await start.innerText(), "", "Nothing is promised before the chats are read");
  warming = false;
  await title("Начни с проекта");
  await start.getByText("Сначала войди хотя бы в один").waitFor();
  assert.equal(await p.locator("nav .project, .chat").count(), 0);

  signedIn = true;
  await p.reload();
  await title("Начни с проекта");
  await p.waitForTimeout(200);
  assert.equal(await start.getByText("Сначала войди").count(), 0);

  // From an empty window to the first message.
  await start.getByRole("button", { name: "Выбрать папку" }).click();
  await p.locator("dialog.folders").getByText("shop").click();
  await p.locator("dialog.folders").getByLabel("Открыть «shop»").click();
  await p.locator(".chat textarea").first().waitFor();
  assert.equal(await p.locator('nav .project[data-project="shop"]').count(), 1);

  await p.waitForTimeout(200);
  // Chats from the terminal are in the sidebar already. None is open yet.
  await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem("forma.demo.v1")!);
    delete st.layout;
    localStorage.setItem("forma.demo.v1", JSON.stringify(st));
  });
  await p.goto("about:blank");
  await p.goto(live);
  await title("Какой чат открыть?");
  await start.getByRole("button", { name: "Открыть новый чат" }).click();
  await p.locator(".chat textarea").first().waitFor();

  await p.waitForTimeout(200);
  // The samples of an earlier version leave. One that became a real chat stays.
  await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem("forma.samples.v1")!);
    const kept = st.chats.find((c: { id: string }) => c.id === "order");
    Object.assign(kept, { draft: "Мой черновик", project: "shop", projectKey: "key-shop" });
    delete st.layout;
    localStorage.setItem("forma.demo.v1", JSON.stringify(st));
  });
  await p.goto("about:blank");
  await p.goto(live);
  await p.locator('nav [data-id="order"]').waitFor();
  for (const id of ["brand", "visits", "paper", "ui", "db"])
    assert.equal(await p.locator('nav [data-id="' + id + '"]').count(), 0, id);

  // The app offers a version it has already downloaded.
  assert.equal(await p.locator(".update").count(), 0);
  await p.evaluate(() => {
    window.formaUpdate = "9.0.0";
    dispatchEvent(new Event("forma-update"));
    dispatchEvent(new Event("forma-update"));
  });
  assert.deepEqual(await p.locator(".update").allInnerTexts(), ["Обновить до 9.0.0"]);
  console.log("OK — empty start, first project, old samples leave, update offer");
};
