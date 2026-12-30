import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import type { Wire } from "../../src/shared/types.ts";
import crossGap from "./fixtures/hover.ts";
import capture from "./fixtures/capture.ts";
import { randomUUID } from "node:crypto";
import hintSelection from "./fixtures/hint-selection.ts";

export default async (p: Page) => {
  const sessions = ["Codex", "Claude"].map((agent) => ({
    id: agent.toLowerCase() + "-" + randomUUID(),
    agent,
    project: "Forma",
    title: agent,
    updated: 1,
  }));
  const requests: Wire[] = [];
  const usage = { used: 650, window: 1000 };
  let finish!: () => void;
  let finishAnswer!: () => void;
  await p.route("**/__forma/**", async (route) => {
    const d = route.request().postDataJSON();
    const ok = (json: unknown) => route.fulfill({ json });
    if (d.status) return ok({ connected: true, sessions: true });
    if (d.action === "list") return ok({ sessions, ready: { Codex: true, Claude: true } });
    if (d.action === "credentials") return ok({ models: [], claude: true });
    if (d.action === "read")
      return ok({
        rev: "1",
        canSend: true,
        usage,
        ...(!d.rev && {
          messages: [
            { role: "user", text: "Вопрос" },
            { role: "assistant", text: "Ответ" },
          ],
        }),
      });
    if (d.action) return ok({});
    if (d.text === "Начни ответ") {
      await new Promise<void>((resolve) => {
        finishAnswer = resolve;
      });
      return ok({ done: true, text: "Ответ готов", usage });
    }
    if (d.action === "prepare") return ok({});
    if (d.action === "page") return route.fulfill({ json: {} });
    requests.push(d);
    if (requests.length === 2) return ok({ error: "Ошибка сжатия" });
    if (requests.length === 1) {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    }
    usage.used = 90;
    return ok({
      done: true,
      workOnly: true,
      text: "",
      usage,
      work: {
        steps: [
          {
            kind: "compact",
            status: "completed",
            text: "Контекст сжат",
            count: 1,
            before: 650,
            after: 90,
          },
        ],
      },
    });
  });
  for (const { id, agent } of sessions) {
    requests.length = 0;
    usage.used = 650;
    await p.goto(new URL("/#chat=" + id, p.url()).href);
    await p.reload();
    const chat = p.locator("#chat-" + id);
    const ring = chat.locator(".bar .usage");
    const input = chat.locator(".form textarea");
    const panel = p.getByRole("dialog", { name: "Контекст чата" });
    const action = panel.getByRole("button", { name: "Сжать контекст" });
    await ring.waitFor();
    await input.fill("Мой черновик");
    const [picker] = await Promise.all([
      p.waitForEvent("filechooser"),
      chat.locator(".attach").click(),
    ]);
    const png = await p.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
    await picker.setFiles({
      name: "test.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    const image = chat.getByLabel("Убрать изображение");
    await image.waitFor();
    await ring.click();
    await panel.waitFor();
    await p.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.equal(requests.length, 0);
    await input.hover();
    if (agent === "Codex") {
      await ring.hover();
      await capture(p, ring, panel, "Control+Shift+Meta+4");
      await crossGap(p, ring, panel);
      await hintSelection(p, panel, panel.locator(".context-percent"));
      await action.hover();
      await action.click();
    } else {
      await ring.press("Enter");
      await action.waitFor();
      assert.ok(await action.evaluate((node) => document.activeElement === node));
      await p.keyboard.press("Enter");
    }
    await chat.getByText("Сжимаю контекст").first().waitFor();
    await ring.hover();
    await action.waitFor();
    assert.ok(await action.isDisabled());
    await action.evaluate((button: HTMLElement) => button.click());
    assert.equal(requests.length, 1);
    assert.equal(requests[0].session, id);
    assert.equal(requests[0].text, "/compact");
    assert.deepEqual(requests[0].images, []);
    finish();
    await chat.locator(".work-compact[data-state=completed]").waitFor();
    await chat.locator('.usage[aria-label*="9 %"]').waitFor();
    assert.equal(await input.inputValue(), "Мой черновик");
    assert.ok(await image.isVisible());
    await ring.hover();
    await action.click();
    await p.locator("#toast").getByText("Ошибка сжатия").waitFor();
    assert.equal(requests.length, 2);
    assert.equal(await input.inputValue(), "Мой черновик");
    assert.ok(await image.isVisible());
    assert.doesNotMatch(await chat.innerText(), /\/compact/);
    assert.equal(await chat.locator(".work-compact").count(), 1);
    await image.click();
    await input.fill("Начни ответ");
    await input.press("Enter");
    await chat.locator('.send[data-mode="stop"]').waitFor();
    await input.fill("Другой черновик");
    const [secondPicker] = await Promise.all([
      p.waitForEvent("filechooser"),
      chat.locator(".attach").click(),
    ]);
    await secondPicker.setFiles({
      name: "draft.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    await image.waitFor();
    await ring.click();
    assert.doesNotMatch(await panel.innerText(), /Дождись/);
    await action.click();
    await ring.click();
    await panel.getByText("Отменить сжатие в очереди").click();
    await ring.click();
    await action.click();
    await ring.click();
    await panel.getByText("Отменить сжатие в очереди").waitFor();
    await p.keyboard.press("Escape");
    assert.equal(requests.length, 2);
    finishAnswer();
    await chat.locator(".work-compact[data-state=completed]").nth(1).waitFor();
    assert.equal(requests.length, 3);
    assert.equal(requests[2].text, "/compact");
    assert.deepEqual(requests[2].images, []);
    assert.equal(requests[2].session, id);
    assert.equal(await input.inputValue(), "Другой черновик");
    assert.ok(await image.isVisible());
  }
  console.log(
    "OK — context popover, standalone compaction, busy state, keyboard and draft recovery",
  );
};
