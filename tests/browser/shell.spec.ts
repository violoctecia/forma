import type { Page } from "playwright-core";
import type { SerializedDockview } from "dockview-core";
import assert from "node:assert/strict";
import type { Chat } from "../../src/web/types.ts";

// The saved layout is a tree of splits with groups of panels at its ends.
type Split = SerializedDockview["grid"]["root"];
type Group = Exclude<Split["data"], Split[]>;

export default async (p: Page) => {
  const L = (s: string) => p.locator(s);
  const wait = () => p.waitForTimeout(285);
  const open = (id: string) => L('[data-id="' + id + '"]').click();
  const reset = async () => {
    await L("#empty .action")
      .last()
      .evaluate((button: HTMLElement) => button.click());
    await wait();
  };
  const state = () => p.evaluate(() => JSON.parse(localStorage.getItem("forma.samples.v1")!));
  const panes = async (count: number) => {
    await wait();
    assert.equal(await L(".chat:visible").count(), count);
    assert.equal(await L(".pane-title:visible").count(), count);
    assert.ok(
      await L(".chat:visible").evaluateAll((chats) =>
        chats.every((chat) => {
          const icons = chat.querySelectorAll(".pane-title .logo");
          const selected = chat.querySelector(".choose-model .logo");
          return (
            icons.length === 1 &&
            icons[0].isEqualNode(selected) &&
            icons[0].getBoundingClientRect().right <
              chat.querySelector(".title-text")!.getBoundingClientRect().left
          );
        }),
      ),
    );
    assert.equal(
      await L(".dv-tabs-and-actions-container:visible, .dv-tab:visible, .thread-tab").count(),
      0,
    );
    const { layout } = await state();
    const ids = Object.values<{ params: { chatId: string } }>(layout.panels).map(
      (v) => v.params.chatId,
    );
    assert.equal(new Set(ids).size, count);
    assert.equal(ids.length, count);
    const visit = (node: Split): void => {
      if (node.type === "branch") return (node.data as Split[]).forEach(visit);
      const g = node.data as Group;
      assert.equal(g.hideHeader, true);
      assert.deepEqual(g.views, [g.activeView]);
    };
    visit(layout.grid.root);
  };
  const drag = async (from: string, to: string, x: number, y: number) => {
    const a = await L(from).first().boundingBox(),
      z = await L(to).first().boundingBox();
    await p.mouse.move(a!.x + a!.width / 2, a!.y + 14);
    await p.mouse.down();
    await p.mouse.move(z!.x + x * z!.width, z!.y + y * z!.height, { steps: 18 });
    await p.waitForTimeout(160);
    // A hand is never quite still, and WebKit asks the new target only on the next move.
    await p.mouse.move(z!.x + x * z!.width + 1, z!.y + y * z!.height);
    await p.mouse.move(z!.x + x * z!.width, z!.y + y * z!.height);
    await p.mouse.up();
    await wait();
  };

  // The right header moves under the pointer on maximize. Only one event
  // must toggle the layout even when its title shifts to the left edge.
  for (const id of ["visits", "brand"]) {
    const title = L("#chat-" + id + " .pane-title");
    await title.dblclick();
    await wait();
    assert.equal(await L(".chat:visible").count(), 1);
    assert.equal(await L(".chat:visible").getAttribute("id"), "chat-" + id);
    assert.equal(await L(".title-edit:visible").count(), 0);
    await title.dblclick();
    await panes(2);
  }
  // Simulate the old screenshot without opening a second tab in the new UI.
  const old = await state();
  const left = old.layout.grid.root.data[0].data;
  const right = old.layout.grid.root.data[1].data;
  const previous = ["brand", "ui", "api", "db", "deploy", "order", "new-demo"];
  old.chats.push({
    id: "new-demo",
    title: "Новый чат",
    project: "Оригами",
    model: "Claude",
    draft: "Новый черновик",
  });
  old.chats.find((c: Chat) => c.id === "brand").draft = "Старый черновик";
  old.layout.panels = {};
  for (const id of [...previous, "visits"]) {
    old.layout.panels[id] = {
      id,
      contentComponent: "chat",
      tabComponent: "thread",
      title: old.chats.find((c: Chat) => c.id === id).title,
      minimumHeight: 212,
      minimumWidth: 256,
    };
  }
  Object.assign(left, {
    views: previous,
    activeView: "new-demo",
    hideHeader: false,
  });
  Object.assign(right, {
    views: ["visits"],
    activeView: "visits",
    hideHeader: false,
  });
  old.layout.activeGroup = left.id;
  await p.evaluate((data) => localStorage.setItem("forma.samples.v1", JSON.stringify(data)), old);
  await p.reload();
  await panes(2);
  assert.equal(await L("#qnew-demo").inputValue(), "Новый черновик");
  assert.ok(await L("#chat-visits").isVisible());
  const side = await L("#chat-visits").boundingBox();
  for (const id of previous) {
    await open(id);
    assert.equal(
      await L("#chat-" + id + " .pane-title").innerText(),
      old.chats.find((c: Chat) => c.id === id).title,
    );
    assert.deepEqual(await L("#chat-visits").boundingBox(), side);
  }
  await open("brand");
  await panes(2);
  assert.equal(await L("#qbrand").inputValue(), "Старый черновик");
  await L("#qvisits").fill("Черновик справа");
  await open("db");
  await panes(2);
  assert.equal(await L("#chat-visits").count(), 0);
  assert.ok(await L("#chat-brand").isVisible());
  await open("brand");
  await panes(2);
  assert.ok(await L("#chat-db").isVisible());
  await open("visits");
  await panes(2);
  assert.equal(await L("#qvisits").inputValue(), "Черновик справа");
  assert.deepEqual(
    (await state()).chats.map((c: Chat) => c.id),
    old.chats.map((c: Chat) => c.id),
  );
  console.log("OK — old seven-tab layout, independent chats, focus and drafts");
  await reset();
  await drag("#chat-brand .pane-title", "#chat-visits", 0.5, 0.5);
  await panes(2);
  assert.ok((await L("#chat-brand").boundingBox())!.x > (await L("#chat-visits").boundingBox())!.x);
  await drag('[data-id="db"]', "#chat-brand", 0.5, 0.5);
  await panes(2);
  assert.equal(await L("#chat-brand").count(), 0);
  await drag('[data-id="brand"]', "#chat-visits", 0.5, 0.89);
  await drag('[data-id="paper"]', "#chat-db", 0.5, 0.89);
  await panes(4);
  await p.reload();
  await panes(4);
  assert.equal(await L("#qbrand").inputValue(), "Старый черновик");
  assert.equal(await L("#qvisits").inputValue(), "Черновик справа");
  await L("#chat-paper .pane-title").dblclick();
  await wait();
  assert.equal(await L(".chat:visible").count(), 1);
  await open("order");
  await wait();
  assert.equal(await L(".chat:visible").count(), 1);
  assert.ok(await L("#chat-order").isVisible());
  await p.keyboard.press("Meta+Enter");
  await panes(4);
  await L("#chat-order .pane-heading").hover();
  await L("#chat-order .close-pane").click();
  await panes(3);
  await reset();
  await panes(2);
  await L("#toast").getByText("Отменить").click();
  await panes(3);
  console.log("OK — drop in center, split at edges, reload, maximize, close and undo");

  await reset();
  await L("footer button").last().click();
  await p.keyboard.press("Escape");
  await p.keyboard.press("Meta+k");
  await L("dialog input").fill("сравнение баз данных");
  await L("dialog input").press("Enter");
  await panes(2);
  await L("#qdb").fill("Демо");
  await L("#qdb").press("Enter");
  await L("#chat-db .answer").last().getByText(/Демо/).waitFor();
  await L(".shortcuts button").first().click();
  await panes(2);
  const newChat = L(".chat").filter({ has: L(".welcome") });
  await newChat.locator("textarea").fill("Переписка без вкладок");
  await newChat.locator("textarea").press("Enter");
  await panes(2);
  assert.equal(await L(".pane-title").getByText("Переписка без вкладок").count(), 1);
  await p.setViewportSize({ width: 760, height: 660 });
  await reset();
  await panes(1);
  assert.equal(await L(".close-pane:visible").count(), 0);
  for (const id of ["order", "ui", "api", "paper"]) await open(id);
  await panes(1);
  await p.reload();
  await panes(1);
  assert.ok(await L("#chat-paper").isVisible());
  console.log("OK — search, new chat, auto-title and narrow single-chat window");
};
