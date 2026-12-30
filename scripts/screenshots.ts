// Takes the pictures of the readme: node scripts/screenshots.ts
// They show the real window of Forma.app with made-up chats. It stays behind the other
// windows, with data of its own. Neither Claude nor Codex is started.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import type { Message, SessionView, Step } from "../src/shared/types.ts";
import { ownServer } from "../tests/browser/own-server.ts";

const exec = promisify(execFile);
const root = join(import.meta.dirname, ".."),
  out = join(root, "docs", "screenshots"),
  work = mkdtempSync(join(tmpdir(), "forma-pictures-")),
  id = "local.forma.pictures",
  size = { width: 1440, height: 920 };
type Language = "en" | "ru";
interface Sample {
  agent: "Claude" | "Codex";
  project: string;
  title: string;
  view?: Partial<SessionView>;
  messages?: Message[];
}
const uuid = (n: number) => String(n).padStart(8, "0") + "-0000-4000-8000-000000000000";

function samples(language: Language): Sample[] {
  const t = (en: string, ru: string) => (language === "en" ? en : ru);
  const user = (text: string): Message => ({ role: "user", id: "u", text });
  const reply = (text: string, seconds: number, steps: Step[]): Message => ({
    role: "assistant",
    id: "a",
    turnId: "t",
    text,
    work: { steps, durationMs: seconds * 1000 },
  });
  const command = (description: string, count = 1): Step => ({
    kind: "command",
    text: t("Run a command", "Запуск команды"),
    description,
    count,
  });
  const claude = { model: "claude-opus-5-6", effort: "high", canSend: true };
  const codex = { model: "gpt-5.4", effort: "medium", canSend: true };
  return [
    {
      agent: "Claude",
      project: "trailbook",
      title: t("Flaky date test", "Плавающий тест дат"),
      view: claude,
      messages: [
        user(
          t(
            "The date test fails on CI every evening. Find out why.",
            "Тест дат каждый вечер падает на CI. Разберись почему.",
          ),
        ),
        reply(
          t(
            'The test compares a **local** date with a UTC one. After 19:00 in New York they are different days.\n\n```ts\nexport const dayOf = (at: Date, zone: string) =>\n  new Intl.DateTimeFormat("en-CA", { timeZone: zone })\n    .format(at);\n```\n\nThe zone is now passed in explicitly. I ran the suite in four time zones, and all 212 tests pass.',
            'Тест сравнивает **местную** дату с датой в UTC. После 19:00 в Нью-Йорке это уже разные дни.\n\n```ts\nexport const dayOf = (at: Date, zone: string) =>\n  new Intl.DateTimeFormat("en-CA", { timeZone: zone })\n    .format(at);\n```\n\nТеперь пояс передаётся явно. Прогнал тесты в четырёх часовых поясах, все 212 проходят.',
          ),
          94,
          [command(t("Run the date tests", "Запустить тесты дат"), 3)],
        ),
      ],
    },
    {
      agent: "Codex",
      project: "trailbook",
      title: t("Faster route search", "Ускорить поиск маршрутов"),
      view: {
        ...codex,
        writer: true,
        busy: true,
        activity: t("Run the benchmark", "Запустить замер"),
      },
      messages: [
        user(
          t(
            "Route search takes 800 ms on a big map. Make it faster.",
            "Поиск маршрута на большой карте занимает 800 мс. Ускорь его.",
          ),
        ),
        {
          role: "assistant",
          id: "a",
          turnId: "t",
          progress: true,
          text: t(
            "Most of the time goes into sorting the queue on every step. I am replacing the array with a binary heap.",
            "Почти всё время уходит на сортировку очереди на каждом шаге. Меняю массив на двоичную кучу.",
          ),
          work: {
            steps: [
              {
                kind: "plan",
                text: t("Plan", "План"),
                plan: [
                  { text: t("Measure the search", "Замерить поиск"), status: "completed" },
                  {
                    text: t("Move the queue to a heap", "Перевести очередь на кучу"),
                    status: "completed",
                  },
                  { text: t("Compare the results", "Сравнить результаты"), status: "inProgress" },
                  { text: t("Update the notes", "Обновить заметки"), status: "pending" },
                ],
              },
              command(t("Run the benchmark", "Запустить замер")),
            ],
          },
        },
      ],
    },
    {
      agent: "Claude",
      project: "website",
      title: t("Choose a map library", "Выбрать библиотеку карт"),
      view: claude,
      messages: [
        user(
          t(
            "Which map library fits our website? Compare the size and offline work.",
            "Какая библиотека карт подойдёт сайту? Сравни размер и работу без сети.",
          ),
        ),
        reply(
          t(
            "For a few static routes **Leaflet** is enough: it is the smallest, and tiles can be cached.\n\n| Library | Tiles | Rotation | Offline |\n| --- | --- | --- | --- |\n| Leaflet | images | no | with a cache |\n| MapLibre | vector | yes | with a cache |\n| OpenLayers | both | yes | with a cache |\n\nIf you need rotation or 3D terrain later, move to MapLibre.",
            "Для нескольких готовых маршрутов хватит **Leaflet**: он самый маленький, а плитки можно хранить в кеше.\n\n| Библиотека | Плитки | Поворот | Без сети |\n| --- | --- | --- | --- |\n| Leaflet | картинки | нет | с кешем |\n| MapLibre | векторные | да | с кешем |\n| OpenLayers | любые | да | с кешем |\n\nЕсли позже понадобится поворот или рельеф, переходи на MapLibre.",
          ),
          41,
          [{ kind: "web", text: t("Web search", "Поиск в интернете"), count: 4 }],
        ),
      ],
    },
    {
      agent: "Codex",
      project: "sync-server",
      title: t("How sync works", "Как работает синхронизация"),
      view: codex,
      messages: [
        user(
          t(
            "Draw how a route gets to another phone.",
            "Нарисуй, как маршрут попадает на другой телефон.",
          ),
        ),
        reply(
          t(
            "```mermaid\nflowchart LR\n  A[Phone] -->|changes| B[Server]\n  B --> C[(Journal)]\n  B -->|since last sync| D[Other phone]\n```\n\nThe server keeps a journal of changes, so a phone that was offline asks only for what it has missed.",
            "```mermaid\nflowchart LR\n  A[Телефон] -->|правки| B[Сервер]\n  B --> C[(Журнал)]\n  B -->|новое| D[Другой телефон]\n```\n\nСервер ведёт журнал правок. Телефон, который был без сети, запрашивает только то, что пропустил.",
          ),
          27,
          [{ kind: "read", text: t("Read a file", "Чтение файла"), count: 5 }],
        ),
      ],
    },
    { agent: "Claude", project: "trailbook", title: t("Dark map style", "Тёмный стиль карты") },
    { agent: "Codex", project: "trailbook", title: t("Export to GPX", "Экспорт в GPX") },
    { agent: "Claude", project: "website", title: t("Landing page text", "Тексты для главной") },
    { agent: "Codex", project: "sync-server", title: t("Rate limits", "Ограничение запросов") },
  ];
}

type Chats = (Sample & { id: string })[];
// What the server of Forma would say about these chats.
function answer(chats: Chats, d: Record<string, string>): unknown {
  if (d.status) return { connected: true, sessions: true };
  if (d.action === "credentials")
    return {
      claude: true,
      claudePicker: true,
      codex: true,
      models: [
        { id: "gpt-5.4", name: "GPT-5.4", efforts: ["medium"], effort: "medium", default: true },
      ],
    };
  if (d.action === "claude-models")
    return {
      models: [{ id: "claude-opus-5-6", name: "Opus 5.6", efforts: ["high"], default: true }],
    };
  if (d.action === "usage")
    return {
      limits: [
        { minutes: 300, used: d.agent === "Claude" ? 32 : 18 },
        { minutes: 10080, used: d.agent === "Claude" ? 47 : 26 },
      ],
    };
  if (d.action === "list")
    return {
      ready: { Claude: true, Codex: true },
      sessions: chats.map(({ id, agent, project, title }, i) => ({
        id,
        agent,
        title,
        project,
        projectKey: project,
        updated: Date.now() - i * 5400000,
      })),
    };
  if (d.action === "read") {
    const chat = chats.find((c) => c.id === (d.id ?? d.session));
    return {
      rev: "1",
      ...chat?.view,
      ...(chat?.view?.busy ? { meter: { start: Date.now() - 73000, output: 3100 } } : {}),
      ...(d.rev === "1" ? {} : { messages: chat?.messages ?? [] }),
    };
  }
  return { items: [], models: [] };
}

// The page of Forma with these chats. `start` runs before the page does.
async function serve(page: string, chats: Chats) {
  let start = "";
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    if (req.url!.startsWith("/__forma/"))
      return res.end(JSON.stringify(answer(chats, JSON.parse(body || "{}"))) + "\n");
    const file = await fetch(page + req.url, { headers: { accept: req.headers.accept ?? "*/*" } });
    const type = file.headers.get("content-type") ?? "";
    res.writeHead(file.status, { "Content-Type": type });
    if (type.startsWith("text/html"))
      res.end((await file.text()).replace("<head>", () => "<head><script>" + start + "</script>"));
    else res.end(Buffer.from(await file.arrayBuffer()));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    run(script: string) {
      start = script;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

// The window code of the app. It only stays in the background, keeps nothing and
// saves its picture when the page is ready.
async function buildWindow() {
  let code = readFileSync(join(root, "src/mac/Forma.swift"), "utf8");
  const change = (from: string, to: string) => {
    if (!code.includes(from)) throw Error("Forma.swift has changed, not found: " + from);
    code = code.replace(from, () => to);
  };
  change('    window.setFrameAutosaveName("Forma")\n', "");
  change("    window.makeKeyAndOrderFront(nil)\n    window.makeFirstResponder(web)", "    shoot()");
  change("width: 1320, height: 860", `width: ${size.width}, height: ${size.height}`);
  change("    NSApp.activate()\n", "");
  change("setActivationPolicy(.regular)", "setActivationPolicy(.accessory)");
  change(
    "    configuration.preferences.isElementFullscreenEnabled = true\n",
    "    configuration.websiteDataStore = .nonPersistent()\n",
  );
  change(
    "  // MARK: Menu\n",
    `  // The window looks like the active one without taking the keyboard from anybody.
  private func shoot() {
    for name in ["hasKeyAppearance", "_hasActiveAppearance", "_hasActiveControls", "_hasKeyAppearance"] {
      guard let method = class_getInstanceMethod(NSWindow.self, NSSelectorFromString(name)) else { continue }
      method_setImplementation(method, imp_implementationWithBlock({ _ in true } as @convention(block) (AnyObject) -> Bool))
    }
    let watched = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    typealias Watch = @convention(c) (AnyObject, Selector, Bool) -> Void
    unsafeBitCast(web.method(for: watched), to: Watch.self)(web, watched, false)
    window.orderBack(nil)
    Task {
      while (try? await web.evaluateJavaScript("window.ready === true")) as? Bool != true {
        try? await Task.sleep(for: .milliseconds(100))
      }
      typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
      let capture = unsafeBitCast(
        dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"), to: Capture.self)
      let image = capture(.null, 8, UInt32(window.windowNumber), 0)!.takeRetainedValue()
      try! NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
        .write(to: URL(filePath: environment["FORMA_PICTURE"]!))
      exit(0)
    }
  }

  // MARK: Menu
`,
  );
  const contents = join(work, "Forma.app", "Contents"),
    source = join(work, "Forma.swift"),
    app = join(contents, "MacOS", "Forma");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(source, code);
  writeFileSync(
    join(contents, "Info.plist"),
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleExecutable</key><string>Forma</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  await exec("/usr/bin/swiftc", [
    ...["-swift-version", "5", "-target", "arm64-apple-macosx15.0", source, "-o", app],
  ]);
  return app;
}

const page = await ownServer();
const browser = await chromium.launch({ channel: "chrome", headless: true });
const app = await buildWindow();
async function picture(language: Language, name: string, dark: boolean, settings = false) {
  const chats = samples(language).map((chat, i) => ({
    ...chat,
    id: chat.agent.toLowerCase() + "-" + uuid(i + 1),
  }));
  const server = await serve(page.url, chats);
  const keep = (state: string) =>
    Object.entries({
      "forma.language": language,
      "forma.appearance.v2": JSON.stringify({
        palette: "graphite",
        mode: dark ? "dark" : "light",
      }),
      "forma.demo.v1": state,
    })
      .map((pair) => "localStorage.setItem(" + pair.map((x) => JSON.stringify(x)) + ");")
      .join("");
  // A new Forma opens the chats "brand" and "visits" side by side. Here they are
  // the first two of ours instead of the built-in samples.
  const first = chats.slice(0, 2).map(({ id, agent, project, title }, i) => ({
    id: ["brand", "visits"][i],
    session: id,
    model: agent,
    discovered: true,
    title,
    project,
    projectKey: project,
  }));
  server.run(keep(JSON.stringify({ chats: first, closed: {}, pin: [], light: true, linen: true })));
  // Chrome only arranges the chats: two more go from the sidebar under the open ones.
  const p = await browser.newPage({ viewport: size });
  p.setDefaultTimeout(8000);
  await p.goto("http://127.0.0.1:" + server.port);
  await p.locator("#chat-brand .answer").first().waitFor();
  for (const [chat, open] of [
    [chats[2], "brand"],
    [chats[3], "visits"],
  ] as const) {
    const pane = p.locator("#chat-" + open);
    const box = (await pane.boundingBox())!;
    await p
      .locator('nav [data-id="' + chat.id + '"]')
      .dragTo(pane, { targetPosition: { x: box.width / 2, y: box.height * 0.95 } });
    await p.locator("#chat-" + chat.id).waitFor();
  }
  await p.waitForTimeout(500);
  const state = await p.evaluate(() => localStorage.getItem("forma.demo.v1")!);
  await p.close();

  server.run(
    keep(state) +
      `const wait = setInterval(() => {
        if (document.querySelectorAll(".chat .answer").length < 3 || !document.querySelector(".md-diagram img")) return;
        clearInterval(wait);
        if (${settings}) document.querySelector(".settings-button").click();
        setTimeout(() => (window.ready = true), 1500);
      }, 100);`,
  );
  mkdirSync(out, { recursive: true });
  const file = join(out, name + "." + language + ".png");
  await exec(app, [], {
    timeout: 30000,
    env: {
      ...process.env,
      FORMA_PORT: String(server.port),
      FORMA_RELEASES: "http://127.0.0.1:9/",
      FORMA_LOG: join(work, "log"),
      FORMA_PICTURE: file,
    },
  });
  // The picture has the colors of this display. Everybody else needs the common ones.
  await exec("/usr/bin/sips", [
    ...["--matchTo", "/System/Library/ColorSync/Profiles/sRGB Profile.icc", file],
  ]);
  server.close();
}
try {
  for (const language of ["en", "ru"] as const) {
    await picture(language, "chats", false);
    await picture(language, "settings", true, true);
  }
} finally {
  await browser.close();
  await page.close();
  await exec("/usr/bin/defaults", ["delete", id]).catch(() => {});
  for (const folder of ["Caches/" + id, "Preferences/" + id + ".plist"])
    rmSync(join(homedir(), "Library", folder), { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
}
process.exit();
