import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Wire } from "../shared/types.ts";
import { msg } from "../shared/i18n/text.ts";

// TinyASR by Telegram (GPL-3.0) recognizes speech inside the page. The server
// only keeps its files. Pinned, so an update never changes them silently.
const code =
  "https://raw.githubusercontent.com/dkaraush/tinyasr/8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0/web/";
const models =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/fd84d0d9d53869464859e521b7e783ddae89f056/models/";
export interface VoiceFile {
  url: string;
  size: number;
  sha256: string;
}
const tinyasr: Record<string, VoiceFile> = {
  wasm: {
    url: code + "tinyasr.wasm",
    size: 885977,
    sha256: "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
  },
  // English, Russian, Ukrainian
  speech: {
    url: models + "en-ru-uk.tzf.gz",
    size: 33400935,
    sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
  },
  vad: {
    url: models + "silero_vad.onnx.gz",
    size: 1936861,
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
  },
};

export function voiceFiles(
  dir: string,
  files = tinyasr,
  get: (url: string, init: RequestInit) => Promise<Response> = fetch,
): (data: Wire) => Promise<Buffer | { ready: boolean }> {
  const path = (name: string) => join(dir, files[name].url.split("/").at(-1)!);
  const valid = (name: string, bytes: Buffer) =>
    createHash("sha256").update(bytes).digest("hex") === files[name].sha256;
  const coming = new Map<string, Promise<Buffer>>();

  async function download(name: string): Promise<Buffer> {
    let bytes: Buffer;
    try {
      const response = await get(files[name].url, { signal: AbortSignal.timeout(600000) });
      if (!response.ok) throw Error(String(response.status));
      bytes = Buffer.from(await response.arrayBuffer());
    } catch {
      throw Error(msg("Could not download the voice input model. Check your internet connection"));
    }
    if (!valid(name, bytes))
      throw Error(msg("The voice input model was damaged during download. Try again"));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // Rename last: an interrupted write must not look like a finished file.
    await writeFile(path(name) + ".part", bytes, { mode: 0o600 });
    await rename(path(name) + ".part", path(name));
    return bytes;
  }
  // Two chats that start together share one download.
  function fetched(name: string): Promise<Buffer> {
    if (!coming.has(name))
      coming.set(
        name,
        download(name).finally(() => coming.delete(name)),
      );
    return coming.get(name)!;
  }
  async function read(name: string): Promise<Buffer> {
    const bytes = await readFile(path(name)).catch(() => null);
    return bytes && valid(name, bytes) ? bytes : fetched(name);
  }
  async function missing(): Promise<string[]> {
    const sizes = await Promise.all(
      Object.keys(files).map(async (name): Promise<[string, boolean]> => [
        name,
        (await stat(path(name)).catch(() => null))?.size === files[name].size,
      ]),
    );
    return sizes.filter(([, here]) => !here).map(([name]) => name);
  }
  return async (data) => {
    if (typeof data.file === "string" && Object.hasOwn(files, data.file)) return read(data.file);
    if (data.download) await Promise.all((await missing()).map(fetched));
    else if (!data.check) throw Error(msg("Unknown request"));
    return { ready: !(await missing()).length };
  };
}
