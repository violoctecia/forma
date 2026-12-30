// Draws the pictures of the readme: node scripts/screenshots.ts
// The chats are made up. Neither Claude nor Codex is started.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message, SessionView, Step } from "../src/shared/types.ts";
import { ownServer } from "../tests/browser/own-server.ts";

const out = join(import.meta.dirname, "..", "docs", "screenshots");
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

const server = await ownServer();
const browser = await chromium.launch({ channel: "chrome", headless: true });
async function picture(language: Language, name: string, dark: boolean, settings = false) {
  const chats = samples(language).map((chat, i) => ({
    ...chat,
    id: chat.agent.toLowerCase() + "-" + uuid(i + 1),
  }));
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: language === "en" ? "en-US" : "ru-RU",
    colorScheme: dark ? "dark" : "light",
  });
  p.setDefaultTimeout(8000);
  await p.route("**/__forma/**", (route) => {
    const d = route.request().postDataJSON() ?? {};
    const send = (value: unknown) => route.fulfill({ body: JSON.stringify(value) + "\n" });
    if (d.status) return send({ connected: true, sessions: true });
    if (d.action === "credentials")
      return send({
        claude: true,
        claudePicker: true,
        codex: true,
        models: [
          { id: "gpt-5.4", name: "GPT-5.4", efforts: ["medium"], effort: "medium", default: true },
        ],
      });
    if (d.action === "claude-models")
      return send({
        models: [{ id: "claude-opus-5-6", name: "Opus 5.6", efforts: ["high"], default: true }],
      });
    if (d.action === "usage")
      return send({
        limits: [
          { minutes: 300, used: d.agent === "Claude" ? 32 : 18 },
          { minutes: 10080, used: d.agent === "Claude" ? 47 : 26 },
        ],
      });
    if (d.action === "list")
      return send({
        ready: { Claude: true, Codex: true },
        sessions: chats.map(({ id, agent, project, title }, i) => ({
          id,
          agent,
          title,
          project,
          projectKey: project,
          updated: Date.now() - i * 5400000,
        })),
      });
    if (d.action === "read") {
      const chat = chats.find((c) => c.id === (d.id ?? d.session));
      return send({
        rev: "1",
        ...chat?.view,
        ...(chat?.view?.busy ? { meter: { start: Date.now() - 73000, output: 3100 } } : {}),
        ...(d.rev === "1" ? {} : { messages: chat?.messages ?? [] }),
      });
    }
    return send({ items: [], models: [] });
  });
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
  await p.addInitScript(
    ([language, mode, chats]) => {
      localStorage.setItem("forma.language", language as string);
      localStorage.setItem("forma.appearance.v2", JSON.stringify({ palette: "graphite", mode }));
      localStorage.setItem(
        "forma.demo.v1",
        JSON.stringify({ chats, closed: {}, pin: [], light: true, linen: true }),
      );
    },
    [language, dark ? "dark" : "light", first] as const,
  );
  await p.goto(server.url);
  await p.locator("#chat-brand .answer").first().waitFor();
  // Drag two more out of the sidebar under the open ones.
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
  if (settings) {
    await p.locator(".settings-button").click();
    await p.locator("dialog.settings").waitFor();
  }
  await p.waitForTimeout(1500);
  await p.mouse.move(720, 2);
  mkdirSync(out, { recursive: true });
  await p.screenshot({ path: join(out, name + "." + language + ".png") });
  await p.close();
}
try {
  await Promise.all(
    (["en", "ru"] as const).flatMap((language) => [
      picture(language, "chats", false),
      picture(language, "settings", true, true),
    ]),
  );
} finally {
  await browser.close();
  await server.close();
}
process.exit();
