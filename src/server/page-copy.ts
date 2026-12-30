import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

// The browser ties pins, names, drafts and the theme to itself. This copy lets
// Forma.app or another browser start with the same page.
const names = /^forma\.[\w.-]{1,120}$/;
const valid = (page: unknown): page is Record<string, string> =>
  !!page &&
  typeof page === "object" &&
  !Array.isArray(page) &&
  Object.entries(page).every(([name, value]) => names.test(name) && typeof value === "string");

export function pageCopy(dir: string) {
  const file = join(dir, "page.json");
  let writing: Promise<unknown> = Promise.resolve();
  return {
    // A missing or damaged copy means a fresh start, not an error.
    async read(): Promise<Record<string, string>> {
      try {
        const page: unknown = JSON.parse(await readFile(file, "utf8"));
        return valid(page) ? page : {};
      } catch {
        return {};
      }
    },
    save(page: unknown): Promise<boolean> {
      if (!valid(page)) return Promise.resolve(false);
      const next = writing.then(async () => {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await writeFile(file + ".new", JSON.stringify(page), { mode: 0o600 });
        await rename(file + ".new", file);
        return true;
      });
      writing = next.catch(() => {});
      return next;
    },
  };
}
