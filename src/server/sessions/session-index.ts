import { claudeView, cutNotice, wasCut } from "../claude/claude-tree.ts";
import { claudeOwner, waitingAgents } from "../claude/claude-owner.ts";
import { claudeWindows } from "../claude/claude-window.ts";
import { closeClaudeTerminal } from "../claude/claude-terminal.ts";
import { writerState } from "../codex/codex-options.ts";
import { excerpt, searchWords } from "../../shared/search-text.ts";
import { readPatch } from "./claude-journal.ts";
import { codexPictures } from "./codex-pictures.ts";
import { projectKey, validProject } from "./folders.ts";
import { digest } from "./journal.ts";
import { journalReader } from "./journal-reader.ts";
import { visibleTasks } from "./running-tasks.ts";
import { indexVersion, sessionCache } from "./session-cache.ts";
import { sessionCatalog } from "./session-catalog.ts";
import { finishWork } from "./work-log.ts";
import { lstat } from "node:fs/promises";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import type {
  Agent,
  Limit,
  Message,
  Meter,
  SearchHit,
  SessionEntry,
  Step,
  Task,
  Usage,
} from "../../shared/types.ts";
import type { Hunk } from "../claude/claude-events.ts";
import type { Branch } from "../claude/claude-tree.ts";
import type { Entry, Loaded } from "./journal.ts";
import type { LegacyCodex } from "./journal-reader.ts";
import type { CatalogOptions } from "./session-catalog.ts";
import { msg } from "../../shared/i18n/text.ts";

export interface IndexOptions {
  codexHome?: string;
  claudeHome?: string;
  listCodex: CatalogOptions["listCodex"];
  legacyCodex?: LegacyCodex;
  // Why Forma's own turn of this session was cut, if it was.
  ending?: (session: string, at?: number) => string | undefined;
  links?: string;
}

// A session as Forma works with it. The page gets a part of this.
export interface NativeSession {
  agent: Agent;
  uid: string;
  model?: string;
  effort?: string;
  serviceTier?: string | null;
  rev: string;
  // Undefined when the page already has this revision.
  messages?: Message[];
  writer: boolean;
  tasks: Task[];
  usage?: Usage;
  limits?: Limit[];
  rolloutKey?: string;
  cwd?: string;
  projectKey?: string;
  projectAvailable: boolean;
  canSend: boolean;
  interactive: boolean;
  background: boolean;
  interrupted: boolean;
  busy: boolean;
  branches?: Branch[];
  branch?: string;
  activity?: string;
  meter?: Meter;
}
// A session to write to. One that Forma has just started has little else to tell.
export type NativeTarget = Pick<NativeSession, "uid"> & Partial<NativeSession>;

const cutMark = "-cut";

export function sessionIndex(
  directory: string,
  {
    codexHome = process.env.CODEX_HOME || join(homedir(), ".codex"),
    claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    listCodex,
    legacyCodex,
    ending = () => {},
    links = join(directory, "threads"),
  }: IndexOptions,
) {
  const cache = sessionCache(directory);
  const recent = new Map<string, Loaded>();
  const catalog = sessionCatalog({ codexHome, claudeHome, listCodex, links }, cache, (id) =>
    recent.delete(id),
  );
  const { entries } = catalog;
  const read = journalReader(entries, cache, legacyCodex);
  const { picture, previews } = codexPictures(codexHome, catalog, cache, read);
  const claudeWindow = claudeWindows(claudeHome);
  let warming = false;
  // The journal only shows that a turn was cut. Forma knows why, if it ran it.
  function explain(id: string, messages: Message[]): Message[] {
    let asked: number | undefined;
    return messages.map((m) => {
      if (m.role === "user") asked = Date.parse(m.receivedAt!);
      const steps = (m.workOnly && m.work?.steps) as Step[] | undefined;
      if (steps?.at(-1)?.text !== wasCut) return m;
      const reason = ending(id, asked);
      return reason
        ? { ...m, work: { ...m.work, steps: [...steps.slice(0, -1), cutNotice(reason)] } }
        : m;
    });
  }
  function warm() {
    if (warming || cache.closed) return;
    warming = true;
    (async () => {
      for (const e of [...entries.values()].sort((a, b) => b.updated - a.updated)) {
        if (cache.closed) break;
        await read(e, false).catch(() => {});
      }
    })().finally(() => (warming = false));
  }
  function describe(e: Entry): SessionEntry | undefined {
    const m = cache.meta(e.id);
    if (e.agent === "Claude" && !m?.title) return;
    const cwd = e.cwd || m?.cwd;
    return {
      id: e.id,
      agent: e.agent,
      link: e.link,
      title: e.title || m?.title || msg("Untitled"),
      projectKey: cwd ? projectKey(cwd) : undefined,
      project: cwd ? basename(cwd) || cwd : e.folder?.split("-").at(-1) || msg("Local"),
      updated: e.updated,
      canSend: e.allowed && validProject(cwd),
    };
  }
  return {
    async list(force = false) {
      const last = catalog.time;
      await catalog.refresh(force);
      if (last !== catalog.time) warm();
      return {
        ready: catalog.ready,
        warming,
        sessions: ([...entries.values()].map(describe).filter(Boolean) as SessionEntry[]).sort(
          (a, b) => b.updated - a.updated,
        ),
      };
    },
    // The folder of a project, from any of its chats.
    async folder(key: string) {
      if (!catalog.time) await catalog.refresh();
      for (const e of entries.values()) {
        const cwd = e.cwd || cache.meta(e.id)?.cwd;
        if (cwd && projectKey(cwd) === key) return e.allowed && validProject(cwd) ? cwd : undefined;
      }
    },
    async resolve(
      id: string,
      known?: string,
      runningLocally = false,
      selected?: string,
    ): Promise<NativeSession> {
      if (!catalog.time) await catalog.refresh();
      const e = entries.get(id);
      if (!e) throw Error(msg("The session is unavailable. Refresh the chat list."));
      // Polling unchanged sessions should cost a stat, not a transcript parse.
      let s: Loaded | null | undefined = recent.get(id);
      if (s?.branch !== selected) s = null;
      if (s && known && known.replace(cutMark, "") === s.rev) {
        const info = await lstat(e.path);
        if (s.stamp !== [indexVersion(e.agent), info.ino, info.size, info.mtimeMs].join(":"))
          s = null;
      } else s = null;
      if (!s) {
        s = (await read(e))!;
        s.stamp = cache.meta(id)!.stamp;
        if (selected && e.agent === "Claude") {
          const view = claudeView(s.nodes!, selected);
          if (view.branch)
            s = { ...view, cwd: s.cwd, stamp: s.stamp, rev: digest(s.rev + selected) };
        }
        if (s.active && Number.isFinite(s.work?.start))
          s.meter = {
            start: s.work!.start,
            output: s.work!.output,
            ...(s.step && { step: s.step }),
          };
        s.unanswered = !!s.active && !!s.work && !s.work.answerId;
        s.stepped = !!s.work?.steps.length;
        s.asked = Date.parse(s.messages!.findLast((m) => m.role === "user")?.receivedAt as string);
        if (e.agent === "Claude") {
          const last = s.messages!.findLast(
            (m) => m.role === "assistant" && m.model && m.model !== "<synthetic>",
          );
          s.model = last?.model;
          s.effort = last?.effort;
        }
        recent.set(id, {
          branch: s.branch,
          branches: s.branches,
          stamp: s.stamp,
          rev: s.rev,
          cwd: s.cwd,
          active: s.active,
          unanswered: s.unanswered,
          stepped: s.stepped,
          asked: s.asked,
          ended: s.ended,
          meter: s.meter,
          activity: s.activity,
          tasks: s.tasks,
          model: s.model,
          effort: s.effort,
          serviceTier: s.serviceTier,
          usage: s.usage,
          limits: s.limits,
        });
      }
      const cwd = e.cwd || s.cwd;
      const projectAvailable = e.allowed && validProject(cwd);
      const owner = e.agent === "Claude" ? await claudeOwner(claudeHome, e.uid) : null;
      const context = owner && s.usage && (await claudeWindow(s.model));
      // Claude journals the user prompt before the request finishes. A failed
      // SDK call can leave it as the last entry indefinitely.
      const lock = e.agent === "Codex" ? await writerState(codexHome, e.uid) : undefined;
      const writer = lock === "held";
      const quiet = Date.now() - Number(s.stamp!.split(":").at(-1));
      // Codex holds the lock for a whole turn and a killed process leaves it
      // free. The pause covers a turn that ends between the two reads. Without
      // a lock file the owner is unknown, so trust the journal for an hour.
      const abandoned = !!s.active && !runningLocally && lock === "free" && quiet > 5000;
      const busy = s.branch
        ? false
        : owner
          ? runningLocally || owner.busy
          : !!s.active && !abandoned && quiet < 3600000;
      // Never resurrect orphan tasks on reopening a chat in a new CLI process.
      const tasks = s.branch
        ? []
        : owner
          ? (s.tasks || []).filter(
              (t) => owner.live && (owner.startedAt ? t.seenAt! >= owner.startedAt : owner.busy),
            )
          : writer || busy
            ? s.tasks
            : [];
      const visible = visibleTasks(tasks);
      if (owner?.interactive && !s.branch) {
        const count = await waitingAgents(claudeHome, e.uid);
        if (count) visible.push({ kind: "waiting", count });
      }
      const interrupted = abandoned || !!(owner && s.active && !busy);
      // The journal does not change when a turn dies, yet the chat has to show
      // where it stopped. Give that view its own revision.
      const cut =
        interrupted &&
        !s.branch &&
        s.unanswered &&
        (s.stepped || (!s.ended && ending(id, s.asked) !== undefined));
      const rev = cut ? s.rev + cutMark : s.rev;
      if (!s.messages && known !== rev) {
        return this.resolve(id, undefined, runningLocally, selected);
      }
      return {
        agent: e.agent,
        writer,
        tasks: visible,
        usage: context?.window ? { ...s.usage, ...context } : s.usage,
        limits: s.limits,
        model: s.model || e.model,
        effort: s.effort || e.effort,
        serviceTier: s.serviceTier,
        uid: e.uid,
        rolloutKey: e.agent === "Codex" ? digest(e.path) : undefined,
        cwd,
        projectKey: cwd ? projectKey(cwd) : undefined,
        projectAvailable,
        canSend: !s.branch && !owner?.interactive && !owner?.background && projectAvailable,
        interactive: !!owner?.interactive,
        branches: s.branches,
        branch: s.branch,
        background: !!owner?.background,
        interrupted,
        busy,
        activity: busy ? s.activity : undefined,
        meter: busy ? s.meter : undefined,
        rev,
        messages:
          s.messages && cut
            ? explain(id, [
                ...s.messages,
                {
                  role: "assistant",
                  id: "work-" + s.active,
                  turnId: s.active!,
                  text: "",
                  workOnly: true,
                  work: finishWork(
                    {
                      ...s.work!,
                      steps: s.ended ? s.work!.steps : [...s.work!.steps, cutNotice()],
                    },
                    new Date(Number(s.stamp!.split(":").at(-1))).toISOString(),
                  ),
                },
              ])
            : s.messages && busy && s.unanswered && s.stepped
              ? [
                  ...s.messages,
                  {
                    role: "assistant",
                    text: "",
                    ...s.progress,
                    progress: true,
                    work: { steps: s.work!.steps },
                    // Without any commentary yet there is no ID. The page takes only the steps.
                  } as Message,
                ]
              : s.messages && explain(id, s.messages),
      };
    },
    // Close the terminal that holds a Claude chat, so Forma can continue it.
    async takeOver(id: string) {
      const chat = await this.resolve(id);
      if (chat.agent !== "Claude" || chat.background)
        throw Error(msg("This chat can't be continued here"));
      // Exiting would stop them. "waiting" counts other sessions, not this one.
      if (chat.tasks.some((t) => t.kind !== "waiting"))
        throw Error(
          msg("Background tasks are still running in the terminal. Wait until they finish."),
        );
      await closeClaudeTerminal(join(claudeHome, "sessions"), chat.uid);
    },
    async patch(id: string, record: string, index: number): Promise<Hunk[] | undefined> {
      const e = entries.get(id);
      if (e?.agent !== "Claude" || !Number.isSafeInteger(index) || index < 0) return;
      const snapshot = await read(e);
      const node = snapshot!.nodes!.find((n) => n.id === record && n.locator);
      if (!node?.changes![index]) return;
      return readPatch(e, node.locator!, record, index);
    },
    picture,
    previews,
    search(q: string): SearchHit[] {
      const words = searchWords(q);
      if (!words.length || !catalog.time) return [];
      return cache
        .search(words)
        .filter((row) => entries.has(row.id))
        .map(({ id, message, text }) => ({ id, message, snippet: excerpt(text, words) }));
    },
    invalidate: catalog.invalidate,
    close: cache.close,
  };
}
