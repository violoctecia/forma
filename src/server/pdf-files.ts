import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withFiles } from "../shared/reply-format.ts";
import { msg } from "../shared/i18n/text.ts";

// The name goes into a line of the request and into a path, so it is never a marked string.
function safeName(name: string, extension: string, fallback: string): string {
  const clean = name
    .slice(0, name.length - (name.toLowerCase().endsWith(extension) ? extension.length : 0))
    .replace(/[\p{C}\p{Z}/\\:]+/gu, " ")
    .replace(/^[\s.]+/, "")
    .trim();
  return ([...clean].slice(0, 80).join("").trim() || fallback) + extension;
}
const videoName = (name: unknown): string => {
  const extension =
    typeof name === "string" && /\.(mp4|mov|m4v|webm|mkv)$/i.exec(name)?.[0].toLowerCase();
  if (!extension) throw Error(msg("Not a video: {name}", { name: String(name).slice(0, 80) }));
  return safeName(name, extension, "Video");
};
const isVideo = (head: Buffer): boolean =>
  /^(ftyp|moov|mdat|wide|free|skip)$/.test(head.toString("latin1", 4, 8)) ||
  head.readUInt32BE(0) === 0x1a45dfa3;

// A recording is too large for the JSON of a turn. Like T3, take it separately
// and stream it to disk. The turn then only names it.
export const videoLimit = 500 * 1024 * 1024;
export async function saveVideo(
  folder: string,
  name: unknown,
  body: AsyncIterable<Buffer>,
  limit = videoLimit,
): Promise<{ name: string; stored: string }> {
  const safe = videoName(name);
  // The same kind of name as a finished folder, or prunePdfs would skip the chat.
  const part = join(folder, randomBytes(8).toString("hex"));
  await mkdir(part, { recursive: true, mode: 0o700 });
  try {
    const hash = createHash("sha256"),
      file = await open(join(part, safe), "wx", 0o600);
    let size = 0,
      head: Buffer = Buffer.alloc(0);
    try {
      for await (const chunk of body) {
        if ((size += chunk.length) > limit) throw Error(msg("Videos can be up to 500 MB"));
        if (head.length < 8) {
          head = Buffer.concat([head, chunk.subarray(0, 8)]);
          if (head.length >= 8 && !isVideo(head))
            throw Error(msg("Not a video: {name}", { name: safe }));
        }
        hash.update(chunk);
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }
    if (head.length < 8) throw Error(msg("Not a video: {name}", { name: safe }));
    const stored = hash.digest("hex").slice(0, 16);
    await mkdir(join(folder, stored), { recursive: true, mode: 0o700 });
    await rename(join(part, safe), join(folder, stored, safe));
    return { name: safe, stored };
  } finally {
    await rm(part, { recursive: true, force: true });
  }
}

export interface Upload {
  name?: unknown;
  // Base64 of a PDF, or the folder of a video that is already here.
  data?: unknown;
  stored?: unknown;
}

// T3 also hands over a path. Both agents open a PDF by themselves, page by
// page, and a long one cannot fill or break the conversation.
export async function savePdfs(folder: string, files: Upload[], request: string): Promise<string> {
  if (!Array.isArray(files) || files.length > 6) throw Error(msg("You can attach up to 6 files"));
  let size = 0;
  const saved = files.map(({ name, data, stored } = {}) => {
    if (stored !== undefined) {
      if (typeof stored !== "string" || !/^[0-9a-f]{16}$/.test(stored))
        throw Error(msg("Add the video again"));
      const safe = videoName(name);
      return { name: safe, path: join(folder, stored, safe), stored };
    }
    const bytes = typeof data === "string" ? Buffer.from(data, "base64") : Buffer.alloc(0);
    if (typeof name !== "string" || !bytes.subarray(0, 1024).includes("%PDF-"))
      throw Error(msg("Not a PDF: {name}", { name: String(name).slice(0, 80) }));
    if ((size += bytes.length) > 12 * 1024 * 1024)
      throw Error(msg("PDFs can be up to 12 MB in total"));
    const safe = safeName(name, ".pdf", "Document");
    const at = join(folder, createHash("sha256").update(bytes).digest("hex").slice(0, 16));
    return { name: safe, path: join(at, safe), at, bytes };
  });
  for (const f of saved) {
    if (f.stored) {
      if (!(await stat(f.path).catch(() => null))?.isFile())
        throw Error(msg("Add the video again: {name}", { name: f.name }));
      continue;
    }
    await mkdir(f.at!, { recursive: true, mode: 0o700 });
    await writeFile(f.path, f.bytes!, { mode: 0o600 });
  }
  return withFiles(saved, request);
}

// Chats live in the agents' journals and Forma never deletes them, so unlike T3
// there is no moment to drop the files with a chat. Go by the last message instead.
const keep = 90 * 86400000;
export async function touchPdfs(folder: string, now = new Date()): Promise<void> {
  await utimes(folder, now, now).catch(() => {});
}
export async function prunePdfs(root: string, now = Date.now()): Promise<number> {
  let removed = 0;
  for (const chat of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    const folder = join(root, chat.name);
    if (!chat.isDirectory() || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(chat.name))
      continue;
    if (now - (await stat(folder)).mtimeMs < keep) continue;
    // Only what savePdfs and saveVideo have put there.
    if (!(await readdir(folder)).every((name) => /^[0-9a-f]{16}$/.test(name))) continue;
    await rm(folder, { recursive: true, force: true });
    removed++;
  }
  return removed;
}
