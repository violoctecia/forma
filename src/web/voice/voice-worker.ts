import { msg, type Language } from "../../shared/i18n/text.ts";
import { voiceEngine, type Word } from "./voice-engine.ts";

export interface VoiceRequest {
  id: number;
  type: "start" | "audio" | "finish" | "cancel";
  pcm?: Float32Array;
  language: Language;
}
// The words so far, the final words, or an error that ends every take. The page
// puts the error into its language: the worker cannot read the setting.
export interface VoiceReply {
  id?: number;
  words?: Word[];
  final?: Word[];
  error?: string;
}
type Take = ReturnType<Awaited<ReturnType<typeof voiceEngine>>>;

async function file(name: string) {
  const response = await fetch("/__forma/voice", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forma": "1" },
    body: JSON.stringify({ file: name }),
  });
  if (!response.ok || response.headers.get("Content-Type") !== "application/octet-stream")
    throw Error(
      (await response.json().catch(() => ({}))).error ||
        msg("Could not load the voice input model"),
    );
  const body =
    name === "wasm" ? response.body : response.body!.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(body).arrayBuffer());
}

const engine = Promise.all(["wasm", "speech", "vad"].map(file)).then(([wasm, speech, vad]) =>
  voiceEngine({ wasm, speech, vad }),
);
const takes = new Map<number, Take>();

// One by one: audio that arrives while the model loads must keep its order.
let queue: Promise<unknown> = engine.catch(() => {});
onmessage = ({ data }: MessageEvent<VoiceRequest>) => {
  queue = queue.then(() => handle(data));
};
async function handle({ id, type, pcm, language }: VoiceRequest) {
  try {
    const listen = await engine;
    if (type === "start") takes.set(id, listen(language));
    const take = takes.get(id);
    if (!take) return;
    if (type === "audio") return postMessage({ id, words: take.push(pcm!) } satisfies VoiceReply);
    if (type === "start") return;
    takes.delete(id);
    if (type === "finish") postMessage({ id, final: take.finish() } satisfies VoiceReply);
    else take.close();
  } catch (error) {
    postMessage({ error: (error as Error).message } satisfies VoiceReply);
  }
}
