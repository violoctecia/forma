import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cutNotice } from "../../src/server/claude/claude-tree.ts";
import { replyReader } from "../../src/server/sessions/reply-reader.ts";
import { sessionIndex } from "../../src/server/sessions/session-index.ts";
import { codexNotice, codexStep, beginWork } from "../../src/server/sessions/work-log.ts";
import { plurals } from "../../src/shared/i18n/plurals.ts";
import { chat, chatPlurals } from "../../src/shared/i18n/ru/chat.ts";
import { interfacePlurals, interfaceText } from "../../src/shared/i18n/ru/interface.ts";
import { server, serverPlurals } from "../../src/shared/i18n/ru/server.ts";
import { settings } from "../../src/shared/i18n/ru/settings.ts";
import {
  clip,
  isMsg,
  localize,
  msg,
  msgCount,
  msgValues,
  parseLocalized,
  translate,
  translateCount,
  type Plural,
  languageOf,
} from "../../src/shared/i18n/text.ts";
import { formatReply, question } from "../../src/shared/reply-format.ts";

const languages = ["en", "ru"] as const;
const both = (text: string) => languages.map((language) => localize(language, text));

test("A phrase is its own English text and takes values in both languages", () => {
  assert.equal(translate("en", "Edit {name}", { name: "a.ts" }), "Edit a.ts");
  assert.equal(translate("ru", "Edit {name}", { name: "a.ts" }), "Изменение файла a.ts");
  assert.equal(translate("ru", "Edit {name}"), "Изменение файла {name}");
  assert.deepEqual(both(msg("Answer stopped")), ["Answer stopped", "Ответ остановлен"]);
});

test("Every count takes the form its language needs", () => {
  const forms = {
    en: { 0: "other", 1: "one", 2: "other", 5: "other", 11: "other", 21: "other" },
    ru: { 0: "many", 1: "one", 2: "few", 5: "many", 11: "many", 21: "one" },
  };
  for (const word of Object.keys(plurals) as Plural[])
    for (const language of languages) {
      const texts: Record<string, string> = plurals[word][language];
      for (const [count, form] of Object.entries(forms[language]))
        assert.equal(
          translateCount(language, word, Number(count)),
          (texts[form] ?? texts.many).replaceAll("{count}", count),
        );
    }
  assert.deepEqual(both(msgCount("edits", 1)), ["Edit 1 file", "Изменение файлов · 1"]);
  assert.deepEqual(both(msgCount("edits", 21)), ["Edit 21 files", "Изменение файлов · 21"]);
});

test("Marked texts nest, sit inside foreign text and never fill a value again", () => {
  const nested = msg("Subagent · {title}", { title: msg("Allow file changes?") });
  assert.deepEqual(both(nested), [
    "Subagent · Allow file changes?",
    "Субагент · Разрешить изменение файлов?",
  ]);
  const detail = ["/work", msg("Changes"), "+ {name} $&"].join("\n");
  assert.equal(localize("ru", detail), "/work\nИзменения\n+ {name} $&");
  const braces = msg("Subagent · {title}", { title: "{title} {name} $1 «»\n\\" });
  assert.equal(localize("ru", braces), "Субагент · {title} {name} $1 «»\n\\");
  assert.deepEqual(
    parseLocalized("ru", JSON.stringify({ steps: [{ text: nested, count: 2 }], note: "Plan" })),
    { steps: [{ text: "Субагент · Разрешить изменение файлов?", count: 2 }], note: "Plan" },
  );
});

test("A time is shown the way the reader writes it", () => {
  const at = new Date(2026, 11, 30, 17, 5).getTime();
  const [en, ru] = both(msg("You've reached the Codex limit. It resets {time}.", { time: { at } }));
  assert.match(en, /It resets Dec 30, 05:05\sPM\.$/);
  assert.match(ru, /^Лимит Codex исчерпан\. Сброс 30 дек\., 17:05\.$/);
});

test("A broken marker stays as it is, and only foreign text is cut", () => {
  for (const body of ["", "[", "null", "5", "{}", "[1]", '["Plan"', '["no such count",{},2]']) {
    const broken = "a \u0001" + body + "\u0002 b";
    assert.equal(localize("ru", broken), broken);
    assert.equal(msgValues("\u0001" + body + "\u0002"), undefined);
  }
  assert.equal(localize("ru", '\u0001["Plan",null]\u0002'), "План");
  const text = msg("Not a video: {name}", { name: "a".repeat(80) });
  assert.equal(localize("ru", text.slice(0, 40)), text.slice(0, 40));
  assert.equal(clip(text, 40), text);
  assert.equal(clip("abcdef", 3), "abc");
  assert.deepEqual(msgValues(text), ["a".repeat(80)]);
  assert.equal(msgValues("plain"), undefined);
});

test("The dictionaries agree with each other and keep every value", () => {
  const seen = new Map<string, string>();
  for (const part of [settings, interfaceText, chat, server])
    for (const [key, text] of Object.entries<string>(part)) {
      assert.equal(seen.get(key) ?? text, text, "Two translations of " + key);
      seen.set(key, text);
      const holes = (s: string) => [...new Set(s.match(/\{\w+\}/g))].sort();
      assert.deepEqual(holes(text), holes(key), key);
      assert.doesNotMatch(key, /[а-яё]/i);
    }
  const words = new Map<string, unknown>();
  for (const part of [interfacePlurals, chatPlurals, serverPlurals])
    for (const [word, forms] of Object.entries(part)) {
      assert.deepEqual(words.get(word) ?? forms, forms, "Two sets of forms of " + word);
      words.set(word, forms);
    }
});

test("A quote is written in the language of the page and read back in both", () => {
  const ref = { kind: "quote", text: "one\n\ntwo", annotation: "", source: { messageId: "a1" } };
  const refs = [{ ...ref, annotation: "Why?\n\nComment: Комментарий: x" }, ref];
  const texts = languages.map((language) => formatReply(refs, "Explain\n\nthis", language));
  assert.match(texts[0], /^Quotes from your answers .*\n<reply_to [^]*\nComment: Why\?/);
  assert.doesNotMatch(texts[0].replace("Комментарий: x", ""), /[а-яё]/i);
  assert.match(texts[1], /^Цитаты из твоих ответов .*\n<reply_to [^]*\nКомментарий: Why\?/);
  for (const text of texts) {
    const read = question(text);
    assert.equal(read.text, "Explain\n\nthis");
    assert.deepEqual(
      read.refs!.map((r) => [r.text, r.annotation]),
      [
        [ref.text, refs[0].annotation],
        [ref.text, ref.annotation],
      ],
    );
  }
  assert.throws(() => formatReply([{ kind: "quote" }], "", "en"), /Could not identify the message/);
  assert.throws(() => formatReply([{ kind: "quote" }], "", "ru"), /Не удалось определить/);
});

test("Foreign words inside a server message lose their colors and stay short", () => {
  const work = beginWork();
  codexNotice(work, msg("Codex declined the action"), true);
  codexNotice(work, "\u001b[31m" + "x".repeat(3000) + "\u001b[0m");
  codexStep(work, { type: "fileChange", changes: [{ path: "a b" }, { path: "c" }] });
  assert.deepEqual(
    work.steps.map((s) => localize("ru", s.text)),
    ["Codex отклонил действие", "x".repeat(2000), "Изменение файлов · 2"],
  );
  assert.deepEqual(both(cutNotice("Лимит исчерпан").text), [
    "Answer interrupted. Лимит исчерпан",
    "Ответ прерван. Лимит исчерпан",
  ]);
});

test("A message that is only a picture is named by the page, not searched, and plain for a model", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "forma-picture-"));
  const uid = randomUUID(),
    project = join(root, "projects", root.replace(/[^a-zA-Z0-9]/g, "-"));
  await mkdir(project, { recursive: true });
  const row = (uuid: string, parentUuid: string | null, type: string, content: unknown) =>
    JSON.stringify({
      uuid,
      parentUuid,
      type,
      sessionId: uid,
      cwd: root,
      timestamp: "2026-12-29T10:00:00Z",
      message: { role: type, content, stop_reason: "end_turn" },
    }) + "\n";
  await writeFile(
    join(project, uid + ".jsonl"),
    row("q", null, "user", [{ type: "image", source: {} }]) +
      row("a", "q", "assistant", [{ type: "text", text: "A bird" }]),
  );
  const index = sessionIndex(join(root, "cache"), {
    claudeHome: root,
    codexHome: root,
    listCodex: async () => [],
  });
  t.after(async () => {
    index.close();
    await rm(root, { recursive: true, force: true });
  });
  await index.list();
  const { messages } = await index.resolve("claude-" + uid);
  assert.ok(isMsg(messages![0].text));
  const [entry] = (await index.list()).sessions;
  assert.deepEqual(both(entry.title), ["Image", "Изображение"]);
  assert.equal(index.search("bird").length, 1);
  for (const word of ["Image", "Изображение", "\u0001"]) assert.deepEqual(index.search(word), []);

  const read = replyReader(
    messages,
    formatReply([{ kind: "quote", text: "A bird", source: { messageId: "a" } }], "?"),
  );
  const answer = await read!({ message_id: "a" });
  const [content] = answer.content;
  assert.ok(content.type === "text");
  assert.deepEqual(
    JSON.parse(content.text).messages.map((m: { text: string }) => m.text),
    ["Image", "A bird"],
  );
});

test("One of the system languages is enough for Russian", () => {
  assert.equal(languageOf(["ru-RU"]), "ru");
  assert.equal(languageOf(["en-US", "uk"]), "ru");
  assert.equal(languageOf(["en-US", "de"]), "en");
  assert.equal(languageOf([]), "en");
});
