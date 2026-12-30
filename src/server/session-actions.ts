import type { ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { Wire } from "../shared/types.ts";
import { codexPolicy, decide } from "./access-server.ts";
import { claudeModels } from "./claude/claude-models.ts";
import { claudeOptions } from "./claude/claude-options.ts";
import { claudeStatus } from "./claude/claude-account.ts";
import { answerCodex } from "./codex/codex-input.ts";
import { changing, owners } from "./codex/codex-owners.ts";
import { changeQueue, listQueue, queueView } from "./codex/native-queue.ts";
import { predicting } from "./next-prompt.ts";
import type { Services } from "./services.ts";
import { detail } from "./sessions/work-detail.ts";
import { claudeCatalog, codexSkills, projectFiles } from "./suggestions.ts";
import { terminalCommand } from "./terminal-server.ts";
import { isRunning } from "./turn-request.ts";
import { browse } from "./workspace.ts";
import { clip, msg } from "../shared/i18n/text.ts";

// An action answers with an object, or with the HTTP status of a refusal.
type Action = (services: Services, data: Wire) => Promise<object | number> | object | number;

const actions: Record<string, Action> = {
  async list({ sessions, places }) {
    return { ...(await sessions().list()), workspace: places.list() };
  },
  async read({ sessions, delta }, data) {
    if (typeof data.id !== "string") return 400;
    const running = isRunning(data.id);
    const s = await sessions().resolve(data.id, data.rev, running);
    // The page already has the messages of this revision.
    const messages =
      s.rev === data.rev
        ? {}
        : data.delta
          ? delta(data.id, data.rev, s.rev, s.messages)
          : { messages: s.messages };
    return {
      rev: s.rev,
      projectKey: s.projectKey,
      busy: s.busy || isRunning(data.id),
      canSend: s.canSend,
      background: s.background,
      interactive: s.interactive,
      interrupted: s.interrupted,
      writer: s.writer && !predicting(data.id),
      activity: s.activity,
      meter: s.meter,
      tasks: s.tasks,
      usage: s.usage,
      limits: s.limits,
      model: s.model,
      effort: s.effort,
      serviceTier: s.serviceTier,
      ...messages,
    };
  },
  search: ({ sessions }, data) =>
    typeof data.q === "string" ? { hits: sessions().search(data.q.slice(0, 256)) } : 400,
  "take-over": ({ sessions }, data) =>
    typeof data.id === "string"
      ? sessions()
          .takeOver(data.id)
          .then(
            () => ({ ok: true }),
            (e: Error) => ({ error: clip(e.message, 200) }),
          )
      : 400,

  "work-detail": (_, data) => ({ detail: detail(data.handle) }),
  "claude-patch": async ({ sessions }, data) => ({
    hunks: await sessions()
      .patch(data.id, data.record, data.index)
      .catch(() => null),
  }),
  picture: async ({ sessions }, data) => ({
    image: await sessions()
      .picture(data.id, data.path, data.turn)
      .catch(() => null),
  }),
  previews: async ({ sessions }, data) => ({
    images: await sessions().previews(data.id, data.key, data.lookup),
  }),

  // The page's own data, for a window that starts without any.
  page: async ({ page }, data) =>
    data.save === undefined
      ? { page: await page.read() }
      : (await page.save(data.save))
        ? { ok: true }
        : 400,
  // Forma.app asks this before it quits.
  running: ({ streams }) => ({ running: streams.running() }),
  archive: ({ places }, data) => (places.archive(data, data.on) ? { ok: true } : 400),
  async folders({ folderOf }, data) {
    const cwd = data.path === undefined && (await folderOf(data).catch(() => undefined));
    return browse(data.path ?? (cwd ? dirname(cwd) : homedir())).catch((e: Error) => ({
      error: e.message,
    }));
  },
  "add-folder": ({ places }, data) =>
    places.add(data.path, data.name).catch((e: Error) => ({ error: e.message })),

  usage: ({ usage }, data) => usage(data.agent),
  async credentials({ codexCatalog }) {
    const [claude, codex] = await Promise.all([claudeStatus(), codexCatalog()]);
    return { claude, claudePicker: claude, ...codex, queue: true };
  },
  async "claude-models"({ folderOf, root }, data) {
    const options = await claudeOptions((await folderOf(data)) || root, "ask", () => false);
    return { models: await claudeModels(options) };
  },
  async prepare({ folderOf, root, spares }, data) {
    // An existing thread names its folder itself, after the process starts.
    const cwd = data.session ? root : await folderOf(data);
    if (!cwd) return 403;
    spares.prepare(cwd);
    return { ok: true };
  },
  async suggest({ folderOf, codexRpc }, data) {
    const { kind, agent, term = "", mode = "ask" } = data;
    if (!["Claude", "Codex"].includes(agent) || typeof term !== "string" || term.length > 256)
      return 400;
    const cwd = await folderOf(data);
    if (!cwd) return 403;
    if (kind === "@") return { items: await projectFiles(cwd, term, codexRpc) };
    if (agent === "Claude" && ["$", "/"].includes(kind)) {
      codexPolicy(mode);
      return { items: (await claudeCatalog(cwd, mode)).filter((x) => kind === "/" || x.skill) };
    }
    if (kind !== "$") return 400;
    const skills = await codexSkills(await codexRpc(), cwd);
    return { items: skills.map(({ name, description }) => ({ name, description })) };
  },

  approval: (_, data) => (decide(data.id, data.allow) ? { ok: true } : 410),
  "codex-answer": (_, data) => (answerCodex(data.id, data.answers) ? { ok: true } : 410),
  async queue({ resolveQueue, codexRpc }, data) {
    if (typeof data.id !== "string") return 400;
    const native = await resolveQueue(data.id, data.rev);
    if (native.agent !== "Codex" || !native.canSend) return 403;
    const id = native.uid;
    const owner = owners.get(id);
    const rpc = owner?.active ? owner.rpc : await codexRpc();
    if (data.op) {
      if (changing.has(id)) return 409;
      changing.add(id);
      try {
        await changeQueue(rpc, id, data, owner);
      } catch (e) {
        return { error: clip((e as Error).message, 240) };
      } finally {
        changing.delete(id);
      }
    }
    const current = owners.get(id);
    const view = queueView(
      await listQueue(rpc, id),
      !!current?.active,
      current?.receipts,
      native.messages,
    );
    if (current?.active) view.turn = current.turnId;
    return view;
  },
};

// What the page asks about chats, folders and accounts.
export async function sessionAction(
  services: Services,
  data: Wire,
  res: ServerResponse,
): Promise<void> {
  try {
    if (data.action === "terminal") {
      await terminalCommand(data, res, () => services.folderOf(data));
      return;
    }
    const action = Object.hasOwn(actions, data.action) ? actions[data.action] : undefined;
    const result = action ? await action(services, data) : 400;
    if (typeof result === "number") res.writeHead(result).end();
    else res.end(JSON.stringify(result) + "\n");
  } catch {
    if (!res.destroyed)
      res.write(JSON.stringify({ error: msg("Could not read the session history") }) + "\n");
  } finally {
    if (!res.destroyed) res.end();
  }
}
