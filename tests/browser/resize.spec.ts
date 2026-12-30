import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Store } from "../../src/web/types.ts";

// The part of a Chrome trace event that says which selectors were matched.
interface TraceEvent {
  args?: {
    selector_stats?: { selector_timings?: { selector: string; match_count: number }[] };
  };
}

// Resizing a pane must not restyle its history. One container unit or query on
// a message, or in a variable on the feed, is enough to bring that back.
export default async (p: Page) => {
  await p.evaluate(() => {
    const key = "forma.samples.v1",
      st: Store = JSON.parse(localStorage.getItem(key)!);
    for (const c of st.chats.filter((c) => ["brand", "visits"].includes(c.id))) {
      c.history = Array.from({ length: 120 }, (_, i) => [
        "Вопрос " + i,
        "Ответ **" + i + "**. ".repeat(20),
      ]).flat();
      c.session = "codex-" + crypto.randomUUID();
    }
    localStorage.setItem(key, JSON.stringify(st));
  });
  await p.reload();
  await p.waitForFunction(() => document.querySelectorAll(".feed > .answer").length >= 240);
  await p.waitForTimeout(500);
  const width = () =>
    p
      .locator(".feed")
      .first()
      .evaluate((e) => e.clientWidth);
  const gap = () =>
    p
      .locator(".feed > .user")
      .last()
      .evaluate((e) => parseFloat(getComputedStyle(e).marginBottom));

  const cdp = await p.context().newCDPSession(p),
    events: TraceEvent[] = [];
  cdp.on("Tracing.dataCollected", (e) => events.push(...e.value));
  const finished = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-blink.debug"] },
  });
  const before = await width();
  await p.locator("#hide").click();
  await p.waitForTimeout(500);
  await cdp.send("Tracing.end");
  await finished;
  assert.notEqual(await width(), before);
  const matched: Record<string, number> = {};
  for (const e of events)
    for (const r of e.args?.selector_stats?.selector_timings || [])
      matched[r.selector] = (matched[r.selector] || 0) + r.match_count;
  assert.ok(matched[".feed"] > 0, "The trace must see the resize");
  assert.ok(
    (matched[".user"] || 0) + (matched[".answer"] || 0) < 20,
    "Messages restyled: " + matched[".user"] + " + " + matched[".answer"],
  );

  // The gap still follows the pane's height.
  assert.equal(await gap(), 22);
  await p.setViewportSize({ width: 1440, height: 640 });
  await p.waitForTimeout(150);
  assert.equal(await gap(), 17);
  await p.setViewportSize({ width: 1440, height: 500 });
  await p.waitForTimeout(150);
  assert.equal(await gap(), 15);
  console.log("OK — resizing a pane leaves its messages alone");
};
