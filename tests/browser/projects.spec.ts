import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Wire, Workspace } from "../../src/shared/types.ts";

// Folders and the archive live on the server. The page only shows them.
export default async (p: Page) => {
  const id = (n: number) => "claude-00000000-0000-4000-8000-0000000000" + n;
  const chat = (n: number, title: string, project: string, updated: number) => ({
    id: id(n),
    agent: "Claude",
    title,
    project,
    projectKey: "key-" + project,
    updated,
  });
  const sessions = [
    chat(10, "Альфа один", "alpha", 50),
    chat(11, "Альфа два", "alpha", 40),
    chat(12, "Бета", "beta", 30),
  ];
  const kept: Workspace = { chats: [], projects: [], folders: [] };
  const disk: Record<string, string[]> = {
    "/home": ["alpha", "beta", "docs"],
    "/home/docs": [],
    "/home/alpha": [],
  };
  const sent: Wire[] = [],
    prepared: Wire[] = [],
    asked: Wire[] = [];
  let down = true;
  await p.route("**/__forma/**", (r) => {
    const d = r.request().postDataJSON() || {},
      ok = (json: unknown) => r.fulfill({ json });
    if (/\/(claude|codex)$/.test(r.request().url()) && d.text) {
      sent.push(d);
      return ok({ accepted: true });
    }
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "credentials") return ok({ claude: true, models: [] });
    if (d.action === "list")
      return ok({ sessions, ready: { Claude: true, Codex: true }, workspace: kept });
    if (d.action === "read")
      return ok({
        rev: "1",
        canSend: true,
        projectKey: sessions.find((s) => s.id === d.id)?.projectKey,
        messages: d.rev
          ? undefined
          : [
              { role: "user", id: "u", text: "вопрос", turnId: "u" },
              { role: "assistant", id: "a", text: "ответ", turnId: "u" },
            ],
      });
    if (d.action === "prepare") {
      prepared.push(d);
      return ok({ ok: true });
    }
    if (d.action === "archive") {
      if (down) return r.abort();
      for (const kind of ["chats", "projects"] as const) {
        const list = d[kind] || [];
        kept[kind] = [...kept[kind].filter((x) => !list.includes(x)), ...(d.on ? list : [])];
      }
      return ok({ ok: true });
    }
    if (d.action === "folders") {
      asked.push(d);
      const path: string = d.path || "/home";
      if (!disk[path]) return ok({ error: "Такой папки нет" });
      const up = path
        .split("/")
        .slice(1)
        .map((name, i, all) => ({ name, path: "/" + all.slice(0, i + 1).join("/") }));
      return ok({ path, up, names: disk[path] });
    }
    if (d.action === "add-folder") {
      const path: string = d.name ? d.path + "/" + d.name : d.path,
        project = path.split("/").at(-1)!;
      if (d.name === "занято") return ok({ error: "Такая папка уже есть" });
      const folder = { projectKey: "key-" + project, project };
      if (!kept.folders.some((f) => f.projectKey === folder.projectKey))
        kept.folders.push({ ...folder, added: Date.now() });
      kept.projects = kept.projects.filter((x) => x !== folder.projectKey);
      return ok(folder);
    }
    return ok({});
  });
  const url = new URL(p.url());
  // This browser still holds an archive of its own from before.
  await p.evaluate(
    (old) =>
      localStorage.setItem(
        "forma.demo.v1",
        JSON.stringify({
          ...JSON.parse(localStorage.getItem("forma.samples.v1")!),
          archived: [old],
        }),
      ),
    id(11),
  );
  await p.goto(url.origin + "/#chat=" + id(12));
  const row = (n: number) => p.locator('nav [data-id="' + id(n) + '"]');
  const header = (name: string) => p.locator('nav .project[data-project="' + name + '"]');
  const names = () =>
    p
      .locator("nav .project")
      .evaluateAll((e) =>
        e
          .map((x) => x.dataset.project)
          .filter((x) => !["Оригами", "Orbit", "Инфраструктура"].includes(x!)),
      );
  const put = async (n: number) => {
    await row(n).hover();
    await row(n).locator("..").getByLabel("В архив").click();
  };
  async function send(text: string) {
    await p.locator(".chat:visible textarea").first().fill(text);
    await p.keyboard.press("Enter");
    for (let i = 0; i < 40 && sent.at(-1)?.text !== text; i++) await p.waitForTimeout(25);
    return sent.at(-1);
  }
  await row(10).waitFor();
  assert.equal(await row(11).count(), 0, "Still away while the server cannot take the old archive");
  down = false;
  await p.reload();
  await row(10).waitFor();
  await p.waitForTimeout(150);
  assert.equal(await row(11).count(), 0);
  assert.deepEqual(kept.chats, [id(11)], "The old archive moves to the server");

  // Every chat of the project is away, yet a new one still works in its folder.
  await put(10);
  assert.deepEqual(kept.chats, [id(11), id(10)]);
  assert.deepEqual(await names(), ["alpha", "beta"]);
  await header("alpha").hover();
  await header("alpha").getByLabel("Новый чат · alpha").click();
  assert.equal((await send("в пустом проекте")).projectKey, "key-alpha");

  // Another window, or another browser, sees the same archive.
  const other = await p.context().browser()!.newPage({ locale: "ru-RU" });
  await other.route("**/__forma/**", (r) => {
    const d = r.request().postDataJSON() || {};
    return r.fulfill({
      json:
        d.action === "list"
          ? { sessions, ready: { Claude: true, Codex: true }, workspace: kept }
          : d.status
            ? { connected: true, sessions: true }
            : {},
    });
  });
  await other.goto(url.origin + "/#chat=" + id(12));
  await other.locator('nav [data-id="' + id(12) + '"]').waitFor();
  assert.equal(await other.locator('nav [data-id="' + id(10) + '"]').count(), 0);
  await other.close();

  // A project leaves with its chats and comes back as it was.
  await header("alpha").hover();
  await header("alpha").getByLabel("Проект в архив").click();
  assert.deepEqual(await names(), ["beta"]);
  assert.deepEqual(kept.projects, ["key-alpha"]);
  await p.locator("#toast").getByText("Отменить").click();
  assert.deepEqual(await names(), ["alpha", "beta"]);
  assert.deepEqual(kept.projects, []);
  await header("alpha").hover();
  await header("alpha").getByLabel("Проект в архив").click();
  await p.reload();
  await header("beta").waitFor();
  await p.waitForTimeout(200);
  assert.deepEqual(await names(), ["beta"]);

  // Search does not offer what is away. The archive shows the project first.
  await p.keyboard.press("Meta+k");
  const results = p.locator(".results button");
  await p.locator(".search-field input").fill("альфа");
  assert.equal(await results.count(), 0);
  await p.locator(".archive-toggle").click();
  assert.equal(await results.count(), 2);
  await p.locator(".search-field input").fill("");
  assert.match(await results.first().innerText(), /alpha\s+Проект/);
  await results.first().click();
  assert.deepEqual(await names(), ["alpha", "beta"]);
  assert.equal(await row(10).count(), 0, "Chats put away one by one stay away");
  // A single chat still returns and opens.
  await p.keyboard.press("Meta+k");
  await p.locator(".archive-toggle").click();
  await results.getByText("Альфа два").click();
  await row(11).waitFor();
  assert.deepEqual(kept.chats, [id(10)]);

  // Nothing is lost silently when the server does not answer.
  down = true;
  await put(12);
  await p.locator("#toast").getByText("Не удалось сохранить архив").waitFor();
  assert.equal(await row(12).count(), 1);
  down = false;

  // Open a folder that has no chats yet.
  await p.locator("nav .label .add").click();
  const dialog = p.locator("dialog.folders");
  const input = dialog.locator("input");
  await dialog.getByText("docs").waitFor();
  assert.ok(asked[0].projectKey, "Starts next to the current project");
  await input.fill("DO");
  assert.deepEqual(await results.allInnerTexts(), ["docs", "Создать папку «DO»"]);
  await input.press("Enter");
  await dialog.getByText("Внутри нет других папок").waitFor();
  await dialog.getByLabel("Открыть «docs»").click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await names(), ["docs", "alpha", "beta"]);
  assert.equal(await p.locator(".chat:visible .welcome").count(), 1);
  assert.equal((await send("в новой папке")).projectKey, "key-docs");
  assert.ok(prepared.every((d) => d.session || d.projectKey));

  // Create one, with a mistake on the way.
  await p.locator("nav .label .add").click();
  await dialog.getByText("beta").waitFor();
  await input.fill("занято");
  await input.press("Enter");
  await dialog.getByText("Такая папка уже есть").waitFor();
  await input.fill("/nowhere");
  await input.press("Enter");
  await dialog.getByText("Такой папки нет").waitFor();
  await input.fill("новая");
  await input.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await send("в созданной папке")).projectKey, "key-новая");
  await p.reload();
  await header("новая").waitFor();

  // An archived project comes back when its folder is opened again.
  await header("beta").hover();
  await header("beta").getByLabel("Проект в архив").click();
  await p.locator("nav .label .add").click();
  await dialog.getByText("beta").click();
  disk["/home/beta"] ??= [];
  await dialog.getByText("Такой папки нет").waitFor();
  await dialog.getByText("beta").click();
  await dialog.getByLabel("Открыть «beta»").click();
  await header("beta").waitFor();
  assert.equal(await row(12).count(), 1);

  // The rail has room for both actions too.
  await p.locator("#hide").click();
  await p.waitForTimeout(380);
  assert.ok(await p.locator("nav .label .add").isVisible());
  await header("beta").locator(".action").click();
  await p.locator(".project-menu").getByText("Проект в архив").click();
  assert.equal(await header("beta").count(), 0);
  console.log("OK — projects open, leave and come back");
};
