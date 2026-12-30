import type { Page } from "playwright-core";

// A page outside the demo starts empty. This one already has a project.
export default (p: Page) =>
  p.evaluate(() =>
    localStorage.setItem(
      "forma.demo.v1",
      JSON.stringify({
        chats: [],
        closed: {},
        pin: [],
        light: true,
        folders: [{ project: "Проект", projectKey: "key", added: 1 }],
      }),
    ),
  );
