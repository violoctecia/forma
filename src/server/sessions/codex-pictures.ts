// Pictures of a Codex chat. The cache keeps only their place in the journal.
import { constants, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { digest } from "./journal.ts";
import type { Wire } from "../../shared/types.ts";
import type { Entry, Loaded } from "./journal.ts";
import type { SessionCache } from "./session-cache.ts";
import type { SessionCatalog } from "./session-catalog.ts";

// Only match embedded snapshots immediately following recorded ImageView events.
// Never use a transcript path or client-supplied offset to open an image.
export function userPictures(row: Wire): Wire[] {
  const p = row.payload;
  if (
    row.type !== "response_item" ||
    p?.role !== "user" ||
    p.type !== "message" ||
    !Array.isArray(p.content)
  )
    return [];
  return p.content.filter(
    (b: Wire) =>
      b.type === "input_image" &&
      typeof b.image_url === "string" &&
      /^data:image\/(png|jpeg|webp|gif);base64,/.test(b.image_url),
  );
}

export function pictureKey(turn: string | null | undefined, path: unknown) {
  if (!turn || typeof path !== "string") return;
  try {
    const file = path.startsWith("file:///") ? fileURLToPath(path) : path;
    if (isAbsolute(file)) return digest(JSON.stringify([turn, file]));
  } catch {
    /* malformed local URL */
  }
}

export function snapshots(row: Wire): Wire[] {
  const p = row.payload;
  if (
    row.type !== "response_item" ||
    !["custom_tool_call_output", "function_call_output"].includes(p?.type) ||
    !Array.isArray(p.output)
  )
    return [];
  return p.output.filter(
    (x: Wire) =>
      x?.type === "input_image" &&
      typeof x.image_url === "string" &&
      /^data:image\/(png|jpeg|webp|gif);base64,/.test(x.image_url),
  );
}

export function codexPictures(
  codexHome: string,
  catalog: SessionCatalog,
  cache: SessionCache,
  read: (entry: Entry) => Promise<Loaded | undefined>,
) {
  const { entries } = catalog;
  async function picture(id: string, path: unknown, turn?: string) {
    const entry = entries.get(id);
    if (entry?.agent !== "Codex" || typeof path !== "string") return;
    // Bind temp images to a recorded snapshot in this exact answer.
    // Never open an arbitrary path supplied by a Markdown message.
    const hash = pictureKey(turn, path);
    if (hash) {
      const ref = JSON.parse(cache.load(id)?.payload || "{}").pictureRefs?.[hash];
      if (ref) return (await previews(id, ref[0]))[ref[1]];
    }
    // Only raster artifacts in this thread's visualization directory.
    const base = join(codexHome, "visualizations") + sep;
    if (!path.startsWith(base)) return;
    const parts = path.slice(base.length).split(sep);
    if (
      parts.length !== 5 ||
      parts[3] !== entry.uid ||
      !/^\d{4}\/\d{2}\/\d{2}$/.test(parts.slice(0, 3).join("/")) ||
      !/\.(png|jpe?g|webp|gif)$/i.test(parts[4])
    )
      return;
    if (realpathSync(path) !== join(realpathSync(codexHome), "visualizations", ...parts)) return;
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024 * 1024) return;
      const bytes = Buffer.alloc(stat.size);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== bytes.length) return;
      const prefix = bytes.subarray(0, 12).toString("hex");
      const type = prefix.startsWith("89504e470d0a1a0a")
        ? "png"
        : prefix.startsWith("ffd8ff")
          ? "jpeg"
          : /^47494638(37|39)61/.test(prefix)
            ? "gif"
            : /^52494646.{8}57454250/.test(prefix)
              ? "webp"
              : null;
      if (type) return "data:image/" + type + ";base64," + bytes.toString("base64");
    } finally {
      await handle.close();
    }
  }
  async function previews(id: string, key?: unknown, lookup?: Wire): Promise<string[]> {
    // A direct stream may report ImageView before the journal has flushed.
    if (lookup && !key && !entries.has(id)) await catalog.refresh();
    const entry = entries.get(id);
    if (
      entry?.agent === "Codex" &&
      !key &&
      typeof lookup?.turn === "string" &&
      Number.isSafeInteger(lookup.group) &&
      lookup.group >= 0
    ) {
      const state = (await read(entry))!;
      const work =
        state.active === lookup.turn
          ? state.work
          : state.messages!.findLast((m) => m.turnId === lookup.turn && m.work)?.work;
      key = work?.steps.filter((s) => s.kind === "image")[lookup.group]?.preview;
    }
    if (entry?.agent !== "Codex" || typeof key !== "string" || !/^[a-f0-9]{24}$/.test(key))
      return [];
    const ref = JSON.parse(cache.load(id)?.payload || "{}").snapshots?.[key];
    if (!ref) return [];
    const handle = await open(entry.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const [offset, length] = ref;
      const buf = Buffer.alloc(length);
      await handle.read(buf, 0, length, offset);
      if (digest(buf) !== key) return [];
      const extract = ref[2] === "user" ? userPictures : snapshots;
      return extract(JSON.parse(buf.toString())).map((x) => x.image_url);
    } finally {
      await handle.close();
    }
  }
  return { picture, previews };
}
