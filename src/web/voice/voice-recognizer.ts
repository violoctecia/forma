// The page's side of voice-worker.js. All chats share one worker: the loaded
// model takes about 120 MB, so it goes away when nobody has spoken for a while.
import { language, t } from "../language.ts";
import { languageOf, localize } from "../../shared/i18n/text.ts";
import type { Word } from "./voice-engine.ts";
import type { VoiceReply, VoiceRequest } from "./voice-worker.ts";

interface Take {
  heard: (words: Word[]) => void;
  done: (words: Word[]) => void;
  fail: (error?: Error) => void;
}
interface Settle {
  resolve(value: unknown): void;
  reject(value: unknown): void;
}
// An English interface doesn't mean that the person speaks English to it.
const spoken = languageOf([language, ...navigator.languages]);
const quiet = 5 * 60000,
  stuck = 60000;
let worker: Worker | undefined,
  idle: ReturnType<typeof setTimeout> | undefined,
  count = 0;
const takes = new Map<number, Take>();

function stop(error?: Error) {
  clearTimeout(idle);
  worker?.terminate();
  worker = undefined;
  for (const take of [...takes.values()]) take.fail(error);
}
function open() {
  clearTimeout(idle);
  if (worker) return;
  worker = new Worker(new URL("./voice-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<VoiceReply>) => {
    // After an error the memory of the model can't be trusted. Start anew.
    if (data.error) return stop(Error(localize(language, data.error)));
    const take = takes.get(data.id!);
    if (data.final === undefined) take?.heard(data.words!);
    else take?.done(data.final);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    stop(Error(t("Could not transcribe the speech")));
  };
}

export function recognize(heard: Take["heard"]) {
  open();
  const id = ++count;
  let timer: ReturnType<typeof setTimeout> | undefined, settle: Settle;
  const result = new Promise<Word[]>((resolve, reject) => {
    settle = { resolve, reject };
  });
  // It may fail before anyone waits for the result.
  result.catch(() => {});
  function end(how: "resolve", value: Word[]): void;
  function end(how: "reject", value?: Error): void;
  function end(how: keyof Settle, value?: Word[] | Error) {
    clearTimeout(timer);
    takes.delete(id);
    if (worker && !takes.size) idle = setTimeout(stop, quiet);
    settle[how](value);
  }
  takes.set(id, {
    heard,
    done: (words) => end("resolve", words),
    fail: (error) => end("reject", error),
  });
  const tell = (type: VoiceRequest["type"], pcm?: Float32Array) =>
    takes.has(id) &&
    worker!.postMessage({ id, type, pcm, language: spoken } satisfies VoiceRequest);
  tell("start");
  return {
    push: (pcm: Float32Array) => tell("audio", pcm),
    finish() {
      if (takes.has(id)) timer = setTimeout(() => stop(Error(t("Transcription got stuck"))), stuck);
      tell("finish");
      return result;
    },
    cancel() {
      tell("cancel");
      if (takes.has(id)) end("resolve", []);
    },
  };
}
