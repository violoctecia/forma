import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { Wire } from "../shared/types.ts";
import { validAccess } from "../shared/access-modes.ts";
import { codexPolicy } from "./access-server.ts";
import { runClaude } from "./claude/claude-server.ts";
import { checkImages, modelsFrom } from "./codex/codex-options.ts";
import { changing, enqueue, owners } from "./codex/codex-owners.ts";
import { checkCodex } from "./codex/codex-query.ts";
import { runCodex } from "./codex/codex-turn.ts";
import { cancelPrediction, predicting } from "./next-prompt.ts";
import { savePdfs, touchPdfs } from "./pdf-files.ts";
import type { Services } from "./services.ts";
import type { ChatLink } from "./sessions/reply-reader.ts";
import { uuid } from "./sessions/journal.ts";
import type { Job } from "./sessions/turn-stream.ts";
import { skillInput } from "./suggestions.ts";
import { clip, msg } from "../shared/i18n/text.ts";

const textLimit = 256 * 1024;
const running = new Set<string>();
// A chat that is answering, not one that only prepares a suggestion.
export const isRunning = (session: string): boolean => running.has(session) && !predicting(session);

const isWriterError = (e: Error) => /already has an active writer/i.test(e.message);
const validLinks = (links: unknown): links is string[] =>
  Array.isArray(links) &&
  links.length <= 8 &&
  links.every((id) => typeof id === "string" && id.length <= 160);
const validText = (data: Wire, images: string[]) =>
  typeof data.key === "string" &&
  uuid.test(data.key) &&
  typeof data.text === "string" &&
  (data.text.trim() || images.length || data.queuedStart) &&
  (data.clientId === undefined || uuid.test(data.clientId));
// Starting a queue entry names the entry and brings nothing of its own.
const validQueuedStart = (data: Wire, images: string[], claude: boolean) =>
  typeof data.queuedStart === "string" &&
  uuid.test(data.queuedStart) &&
  data.session &&
  !claude &&
  !data.queue &&
  !data.text &&
  !images.length;

// A message from the page: checks it and lets the agent answer.
export async function answerMessage(
  services: Services,
  claude: boolean,
  data: Wire,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<unknown> {
  const { root, files, streams, sessions } = services;
  let key: string | undefined,
    detached = false;
  // A turn outlives the response that started it.
  let out: ServerResponse | Job = res;
  const refuse = (status: number) => res.writeHead(status).end();
  try {
    if (data.status === true) {
      await checkCodex(root, res).catch(() => {
        if (!res.destroyed) res.write(JSON.stringify({ connected: false, sessions: true }) + "\n");
      });
      return;
    }
    if (typeof data.text === "string" && Buffer.byteLength(data.text) > textLimit)
      return refuse(413);
    const images = checkImages(data.images);
    // Stored by content, so a repeated request still has the same text and digest.
    if (data.files?.length) {
      if (
        typeof data.key !== "string" ||
        !uuid.test(data.key) ||
        typeof data.text !== "string" ||
        data.queuedStart
      )
        return refuse(400);
      data.text = await savePdfs(join(files, data.key), data.files, data.text);
      delete data.files;
    }
    if (uuid.test(data.key)) await touchPdfs(join(files, data.key));
    const queuedStart = data.queuedStart;
    if (queuedStart && !validQueuedStart(data, images, claude)) return refuse(400);
    if (!validText(data, images)) return refuse(400);
    // Enqueuing leaves permissions with the external writer. A locally
    // started turn must carry the mode resolved by the composer.
    const mode = data.queue ? "locked" : data.mode;
    if (!data.queue && !validAccess(mode)) return refuse(400);
    codexPolicy(mode);
    const readChat =
      (id: string): ChatLink =>
      async () =>
        (await sessions().resolve(id))?.messages;
    if (data.parentId !== undefined) {
      const links = data.chatRefs ?? [];
      if (
        !claude ||
        data.queue ||
        typeof data.session !== "string" ||
        !data.session.startsWith("claude-") ||
        !uuid.test(data.parentId) ||
        !uuid.test(data.clientId) ||
        !uuid.test(data.ticket) ||
        !validLinks(links)
      )
        return refuse(400);
      const sources = links.map(readChat);
      for (const read of sources) if (!(await read())) return refuse(404);
      // New SDK sessions may not have reached the native catalog yet.
      const history = await sessions()
        .resolve(data.session)
        .catch(() => null);
      if (!streams.offer(data, images, history?.messages, sources)) return refuse(409);
      return res.end(JSON.stringify({ accepted: data.clientId }) + "\n");
    }
    if (data.session && predicting(data.session)) {
      await cancelPrediction(data.session);
      await new Promise((resolve) => setImmediate(resolve));
    }
    const queue = data.queue === true;
    const native = !data.session
      ? null
      : queue
        ? await services.resolveQueue(data.session, data.rev)
        : await sessions().resolve(data.session);
    // A chat that already exists carries its own folder.
    const cwd = native ? root : await services.folderOf({ projectKey: data.projectKey });
    if (!cwd)
      throw Error(
        data.projectKey
          ? msg("The project folder is unavailable")
          : msg(
              "It's unclear which folder to work in. Open one with the button next to the “Projects” heading.",
            ),
      );
    if (claude && native?.interactive)
      throw Error(
        msg(
          "This session is open in Claude Code. Close it in the terminal before sending from Forma.",
        ),
      );
    if (claude && native?.background)
      throw Error(
        msg(
          "This chat is running in the background in Claude Code. Your message is still in the draft.",
        ),
      );
    if (native && (native.agent !== (claude ? "Claude" : "Codex") || !native.canSend))
      throw Error(msg("This session is read-only"));
    const owner = native && owners.get(native.uid);
    if (queue && ["/compact", "/review"].includes(data.text.trim()))
      throw Error(msg("Wait until the Codex chat is free"));
    if (queue && owner?.active && !claude && !data.settings && uuid.test(data.clientId)) {
      const input: Wire[] = [
        ...(data.text.trim() ? [{ type: "text", text: data.text, text_elements: [] }] : []),
        ...images.map((url) => ({ type: "image", url })),
      ];
      input.push(...(await skillInput(owner.rpc, owner.cwd, data.text)));
      const ack = await enqueue(owner.rpc, native!.uid, input, data.clientId);
      return res.end(JSON.stringify(ack) + "\n");
    }
    if (queue && (!native || claude || !native.writer || data.settings || !data.clientId))
      return refuse(409);
    if (native?.writer && !queue) return refuse(409);
    if (queue && images.length) {
      const models = await services.codexQuery(modelsFrom);
      if (models.find((m) => m.id === native!.model)?.images === false)
        throw Error(msg("This model doesn't accept images"));
    }
    const links = data.chatRefs ?? [];
    if (!validLinks(links)) return refuse(400);
    const linked = links.map(readChat);
    for (const read of linked)
      if (!(await read()))
        throw Error(msg("Could not find the linked chat. Choose the source again."));
    if (!queue && streams.has(data)) {
      detached = true;
      return streams.connect(req.url!, data, res);
    }
    const lock: string = data.session || (claude ? "claude-" + data.key : data.key);
    if (
      (native && !queue && (native.busy || native.rev !== data.rev || changing.has(native.uid))) ||
      running.has(lock)
    )
      return refuse(409);
    if (running.size >= 8) return refuse(429);
    key = lock;
    running.add(key);
    if (!queue && data.clientId) {
      if (res.destroyed) return;
      const job = streams.open(req.url!, data, res);
      out = job;
      job.finished = new Promise<void>((resolve) => {
        job.finishRun = resolve;
      });
    }
    const suggest = data.suggest === true && !data.queue && !data.text.trimStart().startsWith("/");
    if (claude)
      await runClaude(
        cwd,
        data.key,
        data.text,
        out,
        native,
        images,
        mode,
        suggest,
        data.settings,
        linked,
        join(files, data.key),
      );
    else
      await runCodex(cwd, data.key, data.text, out, {
        native,
        images,
        mode,
        settings: data.settings,
        suggest,
        queue,
        queuedStart,
        invalidateUsage: services.invalidateUsage,
        linked,
        historyEndpoint: (read) => services.readers.open(req.socket.localPort!, read),
        clientId: data.clientId,
        spares: queue ? undefined : services.spares,
        folder: services.threads,
      });
  } catch (error) {
    if (!out.destroyed)
      out.write(
        JSON.stringify({
          error: isWriterError(error as Error)
            ? msg("The chat is open in Codex. Send through the queue after it updates.")
            : clip((error as Error).message, 420),
        }) + "\n",
      );
  } finally {
    if (key) {
      running.delete(key);
      services.invalidateSessions();
    }
    if ("finishRun" in out) out.finishRun?.();
    if (!detached && !out.destroyed) out.end();
  }
}
