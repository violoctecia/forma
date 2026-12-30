import { statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { digest } from "./journal.ts";

export const projectKey = (cwd: string) => digest(cwd);

export async function children(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
export function validProject(cwd?: string) {
  try {
    return !!cwd && isAbsolute(cwd) && statSync(cwd).isDirectory();
  } catch {
    return false;
  }
}
