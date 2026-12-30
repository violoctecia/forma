import type { Page } from "playwright-core";
import assert from "node:assert/strict";

// A pane can be neither dragged nor squeezed into a sliver, however it appeared.
export default async (p: Page) => {
  const panes = () =>
    p.locator("#dock .dv-groupview").evaluateAll((list) =>
      list.map((e) => {
        const r = e.getBoundingClientRect();
        return { width: Math.round(r.width), height: Math.round(r.height) };
      }),
    );
  const usable = async (note: string) => {
    const all = await panes();
    assert.ok(
      all.length > 1 && all.every((x) => x.width >= 256 && x.height >= 212),
      note + " " + JSON.stringify(all),
    );
  };
  async function pull(dx: number) {
    const r = await p.locator(".dv-sash:not(.dv-disabled)").first().boundingBox();
    await p.mouse.move(r!.x + r!.width / 2, 300);
    await p.mouse.down();
    await p.mouse.move(r!.x + dx, 300, { steps: 8 });
    await p.mouse.up();
    await p.waitForTimeout(120);
  }
  await pull(900);
  await usable("dragged");
  // A layout saved before panes had a minimum.
  await p.evaluate(() => {
    const key = "forma.samples.v1",
      st = JSON.parse(localStorage.getItem(key)!);
    for (const panel of Object.values<{ minimumWidth?: number; minimumHeight?: number }>(
      st.layout.panels,
    )) {
      delete panel.minimumWidth;
      delete panel.minimumHeight;
    }
    localStorage.setItem(key, JSON.stringify(st));
  });
  await p.reload();
  await p.waitForTimeout(500);
  await pull(-1100);
  await usable("restored, dragged left");
  await pull(1100);
  await usable("restored, dragged right");

  // What does not fit is scrolled to, not cut off.
  await p.setViewportSize({ width: 560, height: 190 });
  await p.waitForTimeout(200);
  await usable("small window");
  const reach = await p.locator("main").evaluate((e) => {
    e.scrollTo(9999, 9999);
    const pane = [...e.querySelectorAll(".dv-groupview")].at(-1)!.getBoundingClientRect();
    return [Math.round(pane.right), Math.round(pane.bottom), innerWidth, innerHeight];
  });
  assert.ok(reach[0] <= reach[2] && reach[1] <= reach[3], "The last pane can be reached " + reach);
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(200);
  assert.deepEqual(
    await p
      .locator("main")
      .evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]),
    [0, 0],
  );
  // The line between panes stays under a message lying across it.
  const line = await p.evaluate(async () => {
    (await import("/src/web/ui/ui.ts")).note("Плашка поверх двух окон", () => {});
    const toast = document.querySelector<HTMLElement>("#toast"),
      sash = document.querySelector(".dv-sash")!.getBoundingClientRect();
    toast!.style.cssText = "pointer-events:auto;left:" + (sash.left + sash.width / 2) + "px";
    const box = toast!.getBoundingClientRect();
    const top = document.elementFromPoint(sash.left + sash.width / 2, box.top + box.height / 2);
    toast!.style.cssText = "";
    return [box.left < sash.left && box.right > sash.right, toast!.contains(top)];
  });
  assert.deepEqual(line, [true, true]);

  // Zoom still gives one pane the whole window.
  await p.locator("#dock textarea").first().click();
  await p.keyboard.press("Meta+Enter");
  await p.waitForTimeout(200);
  const zoomed = (await panes()).filter((x) => x.width);
  assert.equal(zoomed.length, 1);
  assert.equal(zoomed[0].width, await p.locator("main").evaluate((e) => e.clientWidth));

  // The clock keeps its own line in a narrow pane, whatever the action is.
  const lines = await p.evaluate(async () => {
    const { timeline, turnMeter } = await import("/src/web/chat/work-history.ts");
    const result: Record<number, string[]> = {};
    for (const width of [256, 300, 380, 700]) {
      const box = document.createElement("div");
      box.style.cssText =
        "container-type:inline-size;position:fixed;top:0;left:0;width:" + width + "px";
      const list = timeline("claude-fixture"),
        meter = turnMeter();
      box.append(list);
      document.body.append(box);
      result[width] = ["Ищу", "Проверяю сборку и смотрю, что изменилось в журнале"].map(
        (description) => {
          list.update(
            [{ kind: "command", text: "Запуск команды", description, count: 1 }],
            "claude-fixture",
            "Проверяю",
          );
          const summary = list.querySelector(".work-group summary");
          meter.show(summary, { start: Date.now() - 386000, output: 20200 });
          const text = summary!.querySelector("span")!.getBoundingClientRect(),
            clock = summary!.querySelector(".turn-meter")!.getBoundingClientRect();
          return clock.top >= text.bottom - 2 ? "below" : "beside";
        },
      );
      meter.stop();
      box.remove();
    }
    return result;
  });
  for (const width of [256, 300, 380])
    assert.deepEqual(lines[width], ["below", "below"], "At " + width);
  assert.equal(lines[700][0], "beside");
  console.log("OK — panes keep a usable size");
};
