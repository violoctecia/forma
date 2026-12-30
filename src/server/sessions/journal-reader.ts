// Reads a journal line by line and continues from where the last read ended.
import { startCompaction } from "../../shared/codex-progress.ts";
import { claudeView } from "../claude/claude-tree.ts";
import { claudeRecord } from "./claude-journal.ts";
import { codexRecord } from "./codex-journal.ts";
import { snapshots, userPictures } from "./codex-pictures.ts";
import { caption, digest } from "./journal.ts";
import { indexVersion } from "./session-cache.ts";
import { createReadStream, constants } from "node:fs";
import { open } from "node:fs/promises";
import type { Agent, Message, Wire } from "../../shared/types.ts";
import type { Entry, Loaded, ScanState, Source } from "./journal.ts";
import type { SessionCache } from "./session-cache.ts";
import { msg } from "../../shared/i18n/text.ts";

export type LegacyCodex = (uid: string, boundary?: string) => Promise<Message[]>;

const records: Record<
  Agent,
  (state: ScanState, r: Wire, source: Source, start: number, size: number) => void
> = { Codex: codexRecord, Claude: claudeRecord };

export function journalReader(
  entries: Map<string, Entry>,
  cache: SessionCache,
  legacyCodex?: LegacyCodex,
) {
  const inFlight = new Map<string, Promise<Loaded | undefined>>();
  async function scan(source: Entry, needText: boolean): Promise<Loaded | undefined> {
    const { id, path, agent } = source;
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw Error(msg("Unavailable session"));
      const stamp = [indexVersion(agent), info.ino, info.size, info.mtimeMs].join(":");
      const old = cache.meta(id);
      if (old?.stamp === stamp && !needText) return;
      const prev: ScanState | undefined = old && JSON.parse(cache.load(id)!.payload);
      if (old?.stamp === stamp) return { ...prev, rev: old.rev };
      let state: ScanState = { offset: 0, messages: [] };
      // Check the last bytes we consumed as well as inode/size: a transcript
      // can be truncated and rewritten while Forma is closed.
      if (
        prev &&
        !prev.legacy &&
        old!.stamp.startsWith(indexVersion(agent) + ":") &&
        info.size > prev.size! &&
        prev.ino === info.ino &&
        prev.offset > 0
      ) {
        const b = Buffer.alloc(Math.min(512, prev.offset));
        await handle.read(b, 0, b.length, prev.offset - b.length);
        if (digest(b) === prev.anchor) state = prev;
      }
      state.seen = new Set(state.messages.map((m) => m.id));
      let tail = Buffer.alloc(0);
      if (info.size > state.offset) {
        const input = createReadStream(path, {
          fd: handle.fd,
          autoClose: false,
          start: state.offset,
          end: info.size - 1,
          highWaterMark: 256 * 1024,
        });
        for await (const chunk of input) {
          const buf = tail.length ? Buffer.concat([tail, chunk]) : chunk;
          let pos = 0,
            n;
          while ((n = buf.indexOf(10, pos)) !== -1) {
            const line = buf.subarray(pos, n);
            const start = state.offset;
            state.offset += line.length + 1;
            pos = n + 1;
            if (
              agent === "Codex" &&
              start === 0 &&
              line.includes('"session_meta"') &&
              line.includes('"history_base"') &&
              legacyCodex
            ) {
              try {
                const meta = JSON.parse(line.toString());
                if (meta.type === "session_meta" && meta.payload?.history_base)
                  state.needsPrefix = true;
              } catch {
                /* Skip a malformed header as with other records. */
              }
            }
            // A desktop compaction record is written before the smaller token
            // snapshot. Its replacement history is private and can be huge.
            // Recognize the outer record only, never parse or cache its payload.
            if (
              agent === "Codex" &&
              /^\s*\{\s*(?:(?:"timestamp"\s*:\s*"[^"]+"|"ordinal"\s*:\s*\d+)\s*,\s*)*"type"\s*:\s*"compacted"/.test(
                line.subarray(0, 128).toString(),
              )
            ) {
              startCompaction(state.work, undefined, state.usage?.used);
              if (state.work) state.activity = msg("Compacting context");
              continue;
            }
            // Some CLI versions journal the public user item immediately
            // after its embedded attachments. Retain a locator only.
            if (state.inputImages && state.inputImages.start + state.inputImages.size + 1 !== start)
              delete state.inputImages;
            if (
              agent === "Codex" &&
              line.length <= 32 * 1024 * 1024 &&
              line.includes('"response_item"') &&
              line.includes('"input_image"') &&
              line.includes('"user"') &&
              line.includes("data:image/")
            ) {
              try {
                const count = userPictures(JSON.parse(line.toString())).length;
                if (count)
                  state.inputImages = { start, size: line.length, key: digest(line), count };
              } catch {
                /* Ignore incomplete records. */
              }
            }
            if (
              agent === "Codex" &&
              state.pendingImages &&
              line.includes('"response_item"') &&
              line.includes('call_output"')
            ) {
              const { index, paths } = state.pendingImages;
              const step = state.work?.steps[index];
              delete state.pendingImages;
              if (step && line.length < 16 * 1024 * 1024 && line.includes("data:image/")) {
                try {
                  const images = snapshots(JSON.parse(line.toString()));
                  if (images.length && images.length === step.count) {
                    const key = digest(line);
                    (state.snapshots ??= {})[key] = [start, line.length];
                    step.preview = key;
                    if (paths.length === images.length)
                      paths.forEach((hash, i) => {
                        if (hash) (state.pictureRefs ??= {})[hash] = [key, i];
                      });
                  }
                } catch {
                  /* An incomplete snapshot must not block the chat. */
                }
              }
            }
            if (
              agent === "Codex" &&
              !line.includes('"event_msg"') &&
              !line.includes('"turn_context"') &&
              !(
                line.length < 16384 &&
                line.includes("<command_sessions>") &&
                line.includes('"developer"')
              )
            )
              continue;
            if (
              agent === "Claude" &&
              !line.includes('"uuid"') &&
              !line.includes('"custom-title"') &&
              !line.includes('"ai-title"')
            )
              continue;
            let r;
            try {
              r = JSON.parse(line.toString());
            } catch {
              continue;
            }
            if (
              state.needsPrefix &&
              r?.type === "event_msg" &&
              ["task_started", "turn_started"].includes(r.payload?.type)
            )
              state.boundary ??= r.payload.turn_id;
            if (r && typeof r === "object") records[agent](state, r, source, start, line.length);
          }
          tail = buf.subarray(pos);
          if (cache.closed) return;
        }
      }
      if (agent === "Codex" && state.needsPrefix && legacyCodex) {
        const prefix = await legacyCodex(source.uid, state.boundary);
        state.messages.unshift(...prefix.filter((m) => !state.seen!.has(m.id)));
        delete state.needsPrefix;
        delete state.boundary;
      } else if (!state.messages.length && agent === "Codex" && legacyCodex && !tail.length) {
        state.legacy = true;
        state.messages = await legacyCodex(source.uid);
      }
      if (agent === "Claude") {
        const { offset, nodes = [], cwd, title, tasks } = state;
        state = { offset, nodes, cwd, title, tasks, ...claudeView(nodes) };
        state.first = caption(state.messages.find((m) => m.role === "user")?.text);
      }
      delete state.seen;
      state.ino = info.ino;
      state.size = info.size;
      const bytes = Buffer.alloc(Math.min(512, state.offset));
      await handle.read(bytes, 0, bytes.length, state.offset - bytes.length);
      state.anchor = digest(bytes);
      const rev = digest(
        JSON.stringify([
          state.messages,
          state.active,
          state.progress,
          state.work?.steps,
          state.branches,
        ]),
      );
      if (!cache.closed && entries.has(id)) cache.save(id, stamp, rev, state);
      return { ...state, rev };
    } finally {
      await handle.close();
    }
  }
  async function read(source: Entry, needText = true): Promise<Loaded | undefined> {
    const { id } = source;
    if (inFlight.has(id)) {
      await inFlight.get(id);
      return needText ? read(source) : undefined;
    }
    const p = scan(source, needText).finally(() => inFlight.delete(id));
    inFlight.set(id, p);
    return p;
  }
  return read;
}
