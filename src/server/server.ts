import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import type { Connect } from "vite";
import type { Wire } from "../shared/types.ts";
import { saveVideo } from "./pdf-files.ts";
import { createServices, type Services } from "./services.ts";
import { sessionAction } from "./session-actions.ts";
import { uuid } from "./sessions/journal.ts";
import { answerMessage } from "./turn-request.ts";
import { clip, msg } from "../shared/i18n/text.ts";

// The part of the Vite server that Forma needs, in dev and in preview.
export interface Host {
  config: { root: string };
  httpServer?: { once(event: "close", listener: () => void): unknown } | null;
  middlewares: { use(handler: Connect.NextHandleFunction): unknown };
}

const paths = ["/__forma/codex", "/__forma/claude", "/__forma/sessions", "/__forma/voice"];
// Room for the saved page, which a browser limits to about 5 MB.
const questionLimit = 6 * 1024 * 1024;
const messageLimit = 17 * 1024 * 1024;

// Only a page of this server, on this computer.
function trusted(req: IncomingMessage, type: string): boolean {
  const host = "127.0.0.1:" + req.socket.localPort;
  const site = req.headers["sec-fetch-site"];
  return (
    req.socket.remoteAddress === "127.0.0.1" &&
    req.headers.host === host &&
    req.headers.origin === "http://" + host &&
    req.method === "POST" &&
    req.headers["content-type"] === type &&
    req.headers["x-forma"] === "1" &&
    (!site || site === "same-origin")
  );
}
// Undefined when the body is over the limit.
async function readJson(req: IncomingMessage, limit: number): Promise<Wire> {
  const chunks = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) return;
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
async function receiveVideo(files: string, req: IncomingMessage, res: ServerResponse) {
  const params = new URL(req.url!, "http://127.0.0.1").searchParams,
    chat = params.get("key");
  if (!uuid.test(chat!)) return res.writeHead(400).end();
  try {
    res.end(JSON.stringify(await saveVideo(join(files, chat!), params.get("name"), req)) + "\n");
  } catch (error) {
    if (!res.destroyed)
      res.writeHead(400).end(
        JSON.stringify({
          error: (error as NodeJS.ErrnoException).code
            ? msg("Could not save the video")
            : (error as Error).message,
        }) + "\n",
      );
  }
}
async function voiceFile({ voice }: Services, data: Wire, res: ServerResponse) {
  const answer = await voice(data);
  if (!Buffer.isBuffer(answer)) return res.end(JSON.stringify(answer) + "\n");
  res.setHeader("Content-Type", "application/octet-stream");
  res.end(answer);
}

// Adds Forma's own requests to the Vite server.
export function bridge(server: Host): void {
  const root = server.config.root;
  const dir = resolve(process.env.FORMA_DATA_DIR || join(root, "..", ".forma-local"));
  if (dir === root || dir.startsWith(root + "/"))
    throw Error("The Forma data folder must be outside the site folder");
  const services = createServices(root, dir);
  server.httpServer?.once("close", services.close);
  server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
    if (req.url === "/__forma/history-mcp") return services.readers.handle(req, res);
    const video = req.url!.startsWith("/__forma/video?");
    if (!video && !paths.includes(req.url!)) return next();
    if (!trusted(req, video ? "application/octet-stream" : "application/json")) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (video) return receiveVideo(services.files, req, res);
    const history = req.url === "/__forma/sessions";
    let data: Wire;
    try {
      data = await readJson(req, history ? questionLimit : messageLimit);
      if (data === undefined) return res.writeHead(413).end();
      if (req.url === "/__forma/voice") return await voiceFile(services, data, res);
      if (history && ["resume-turn", "stop-turn"].includes(data.action))
        return services.streams.connect(null, data, res);
    } catch (error) {
      if (!res.destroyed)
        res.end(
          JSON.stringify({
            error: history
              ? msg("Could not read the session history")
              : clip((error as Error).message, 420),
          }) + "\n",
        );
      return;
    }
    if (history) return sessionAction(services, data, res);
    return answerMessage(services, req.url === "/__forma/claude", data, req, res);
  });
}
