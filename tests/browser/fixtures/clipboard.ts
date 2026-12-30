// Exercise real browser ClipboardItems and Blob conversions without touching
// the user's system clipboard, which can change between read() and getType().
import type { Page } from "playwright-core";
function install() {
  let written: Promise<ClipboardItem[]> = Promise.resolve([]);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      write(next: ClipboardItems) {
        // A PNG is a promise-backed ClipboardItem. Reads following the
        // click must wait for it rather than returning the previous HTML.
        const items = Array.from(next);
        written = Promise.all(
          items.flatMap((item) => item.types.map((type) => item.getType(type))),
        ).then(() => items);
        return written.then(() => undefined);
      },
      async writeText(value: string) {
        written = Promise.resolve([
          new ClipboardItem({
            "text/plain": new Blob([value], { type: "text/plain" }),
          }),
        ]);
      },
      async read() {
        return (await written).slice();
      },
      async readText() {
        const item = (await written).find((x) => x.types.includes("text/plain"));
        return item ? (await item.getType("text/plain")).text() : "";
      },
    },
  });
}
export default async (page: Page) => {
  await page.addInitScript(install);
  await page.evaluate(install);
};
