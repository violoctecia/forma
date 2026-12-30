import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const src = join(import.meta.dirname, "..", "..", "src");

// A Russian text outside the dictionary would stay Russian in the English interface.
test("Russian texts live in the dictionary", () => {
  // These recognize Russian words, write for the model or name the language.
  const reading = new Set([
    join("server", "sessions", "running-tasks.ts"),
    join("shared", "reply-format.ts"),
    join("shared", "search-text.ts"),
    join("web", "chat", "message-view.ts"),
    join("web", "chat", "work-history.ts"),
    join("web", "language.ts"),
    join("web", "voice", "voice-engine.ts"),
  ]);
  const found = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|css|html)$/.test(file))
    .filter((file) => !file.startsWith(join("shared", "i18n")) && !reading.has(file))
    .flatMap((file) =>
      readFileSync(join(src, file), "utf8")
        .split("\n")
        .flatMap((line, i) =>
          /[а-яё]/i.test(line) ? [file + ":" + (i + 1) + " " + line.trim()] : [],
        ),
    );
  assert.deepEqual(found, []);
});
