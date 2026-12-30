import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Agent, Limit } from "../../src/shared/types.ts";
import crossGap from "./fixtures/hover.ts";
import capture from "./fixtures/capture.ts";
import hintSelection from "./fixtures/hint-selection.ts";

export default async (p: Page) => {
  const counts = { Codex: 0, Claude: 0 };
  const limits: Record<Agent, Limit[]> = {
    Codex: [{ minutes: 10080, used: 65 }],
    Claude: [
      { name: "Fable", minutes: 10080, used: 0 },
      { minutes: 10080, used: 16 },
      { minutes: 300, used: 9 },
    ],
  };
  await p.route("**/__forma/**", (route) => {
    const { status, action, agent }: { status?: boolean; action?: string; agent: Agent } = route
      .request()
      .postDataJSON();
    const ok = (json: unknown) => route.fulfill({ json });
    if (status) return ok({ connected: true, sessions: true });
    if (action === "list") return ok({ ready: { Claude: true, Codex: true }, sessions: [] });
    if (action === "credentials") return ok({ models: [], claude: true });
    if (action === "usage") {
      counts[agent]++;
      return ok({ limits: limits[agent] });
    }
    return ok({});
  });
  await p.goto(new URL("/", p.url()).href);
  const toggle = p.locator("#hide");
  const ring = (agent: Agent) => p.locator('.subscription-ring[data-agent="' + agent + '"]');
  const codex = ring("Codex"),
    claude = ring("Claude");
  const panel = p.locator(".subscription-popup");
  const checkRing = async (agent: Agent, name: string, used: number) => {
    const button = p.getByRole("button", {
      name: agent + " · " + name + " · осталось " + (100 - used) + "%",
      exact: true,
    });
    await button.waitFor();
    const fill = button.locator(".sub-fill");
    assert.equal(await fill.evaluate((n) => parseFloat(n.style.strokeDashoffset)), used);
    assert.equal(await fill.evaluate((n) => n.style.opacity), used < 100 ? "1" : "0");
  };
  // The wide sidebar has room for the numbers, the narrow one only for rings.
  await checkRing("Codex", "Неделя", 65);
  await checkRing("Claude", "5 ч", 9);
  assert.equal(await codex.innerText(), "35%");
  assert.equal(await claude.innerText(), "91%");
  assert.ok(
    await p.locator("footer .status").isHidden(),
    "Nothing to report while both are connected",
  );
  await codex.hover();
  await panel.getByText("35%").waitFor();
  assert.ok(
    (await panel.boundingBox())!.y + (await panel.boundingBox())!.height <=
      (await codex.boundingBox())!.y,
  );
  await p.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await toggle.click();
  await p.waitForTimeout(320);
  assert.equal(await codex.innerText(), "");
  const a = await codex.boundingBox(),
    b = await claude.boundingBox();
  assert.ok(a!.y + a!.height <= b!.y && a!.x === b!.x && a!.x + a!.width <= 50);
  await codex.hover();
  await panel.getByText("35%").waitFor();
  assert.equal(await panel.locator(".sub-section").count(), 1);
  await capture(p, codex, panel);
  await p.mouse.move(165, 260);
  await panel.waitFor({ state: "hidden" });
  await claude.hover();
  await panel.getByText("91%").waitFor();
  assert.equal(await panel.locator(".sub-line").count(), 3);
  await crossGap(p, claude, panel, "right");
  await hintSelection(p, panel, panel.locator(".sub-line strong").first());
  await capture(p, panel, panel, "Meta+Shift+5");
  assert.equal(await panel.getAttribute("aria-label"), "Лимиты Claude");
  assert.deepEqual(counts, { Codex: 1, Claude: 1 });
  await p.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await claude.click();
  await capture(p, claude, panel, null);
  await p.mouse.move(165, 260);
  await p.waitForTimeout(260);
  assert.ok(await panel.isVisible(), "Click should keep usage pinned across window blur");
  await p.mouse.click(1, 1);
  await panel.waitFor({ state: "hidden" });

  const invalidate = () => p.evaluate(() => window.dispatchEvent(new Event("forma-codex-usage")));
  limits.Codex.push({ minutes: 300, used: 0 });
  await invalidate();
  await checkRing("Codex", "5 ч", 0);
  limits.Codex[1].reset = Date.now() / 1000 - 10;
  await invalidate();
  await checkRing("Codex", "Неделя", 65);
  assert.deepEqual(counts, { Codex: 3, Claude: 1 });
  await toggle.click();
  await claude.click();
  await panel.getByText("91%").waitFor();
  assert.equal(await panel.locator(".sub-section").count(), 1);
  await p.keyboard.press("Escape");
  await toggle.click();
  limits.Claude = [{ name: "Fable", minutes: 10080, used: 92 }];
  limits.Codex = [{ minutes: 10080, used: 100 }];
  await p.reload();
  await checkRing("Codex", "Неделя", 100);
  assert.equal(
    await p.locator('.subscription-ring[data-agent="Codex"]').getAttribute("data-level"),
    "out",
  );
  assert.equal(await claude.getAttribute("data-level"), "", "An unknown limit is not a warning");
  await p.getByRole("button", { name: "Claude · Нет данных об общем лимите" }).waitFor();
  assert.ok(await claude.evaluate((n) => n.classList.contains("unknown")));
  assert.equal(await claude.locator(".sub-fill").evaluate((n) => n.style.opacity), "0");
  await claude.press("Enter");
  await panel.getByText("8%").waitFor();
  console.log(
    "OK — compact provider rings, shortest window, scoped limits, resets and shared Usage details",
  );
};
