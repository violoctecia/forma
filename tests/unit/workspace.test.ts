import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectKey } from "../../src/server/sessions/folders.ts";
import { browse, workspace } from "../../src/server/workspace.ts";
import { russian, says } from "./russian.ts";

async function place(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "forma-places-")));
  const store = workspace(join(root, "data"));
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, store };
}

test("the archive is kept by the server and survives a restart", async (t) => {
  const { root, store } = await place(t);
  assert.ok(store.archive({ chats: ["claude-1", "codex-2"], projects: ["key"] }, true));
  assert.ok(store.archive({ chats: ["claude-1"] }, true), "Archiving twice is fine");
  store.close();
  const again = workspace(join(root, "data"));
  assert.deepEqual(again.list(), {
    chats: ["claude-1", "codex-2"],
    projects: ["key"],
    folders: [],
  });
  assert.ok(again.archive({ projects: ["key"] }, false));
  assert.deepEqual(again.list().projects, []);
  assert.deepEqual(
    again.list().chats,
    ["claude-1", "codex-2"],
    "Chats put away one by one stay away",
  );
  for (const wrong of [{ chats: "claude-1" }, { chats: [1] }, { projects: [""] }])
    assert.equal(again.archive(wrong, true), false);
  assert.equal(again.archive({ chats: ["x"] }, "yes"), false);
  again.close();
});

test("a folder becomes a project under the key its chats will have", async (t) => {
  const { root, store } = await place(t);
  await mkdir(join(root, "мой сайт"));
  await symlink(join(root, "мой сайт"), join(root, "ссылка"));
  const first = await store.add(join(root, "мой сайт"));
  assert.deepEqual(first, { projectKey: projectKey(join(root, "мой сайт")), project: "мой сайт" });
  assert.deepEqual(await store.add(join(root, "ссылка")), first, "The agents record the real path");
  assert.equal(store.list().folders.length, 1);
  assert.equal(store.folder(first.projectKey), join(root, "мой сайт"));
  assert.equal(store.folder("unknown"), undefined);

  store.archive({ projects: [first.projectKey] }, true);
  await store.add(join(root, "мой сайт"));
  assert.deepEqual(store.list().projects, [], "Opening the folder again brings the project back");

  const made = await store.add(root, " новый ");
  assert.equal(store.folder(made.projectKey), join(root, "новый"));
  await assert.rejects(store.add(root, "новый"), says(/уже есть/));
  for (const name of ["../x", "a/b", "", ".git", ".."])
    await assert.rejects(store.add(root, name), says(/имя/));
  await writeFile(join(root, "файл"), "");
  await assert.rejects(store.add(join(root, "файл")), says(/не папка/));
  await assert.rejects(store.add("Desktop"), says(/полный путь/));
  await rm(join(root, "новый"), { recursive: true });
  assert.equal(
    store.folder(made.projectKey),
    undefined,
    "A deleted folder is not a place to work in",
  );
  assert.deepEqual(
    store.list().folders.map((f) => f.project),
    ["мой сайт"],
  );
});

test("browsing shows folders only and the way up", async (t) => {
  const { root } = await place(t);
  for (const name of ["b10", "b9", ".secret", "Программа.app"]) await mkdir(join(root, name));
  await writeFile(join(root, "заметка.txt"), "");
  await symlink(join(root, "b9"), join(root, "a-link"));
  await symlink(join(root, "нет"), join(root, "broken"));
  const seen = await browse(root);
  assert.deepEqual(seen.names, ["a-link", "b9", "b10"]);
  assert.equal(russian(seen.up[0].name), "Компьютер");
  assert.deepEqual(seen.up.at(-1)!.path, root);
  assert.equal((await browse("~")).up.length, 1);
  await assert.rejects(browse(join(root, "нет")), says(/Такой папки нет/));
});
