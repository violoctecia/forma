// TinyASR's WebAssembly behind three calls: push audio, read the words so far,
// finish. Audio is 16 kHz mono float. A word is { text, start, end, join }.

import type { Language } from "../../shared/i18n/text.ts";

export interface Word {
  text: string;
  start: number;
  end: number;
  // Continues the previous word without a space.
  join?: boolean;
}
type VoiceEvent =
  { type: "commit"; words: Word[] } | { type: "partial"; open: Word[]; tail: Word[] };
// Numbers are addresses and sizes in the memory of the module.
type TinyAsr = {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(at: number, size: number): void;
  tinyasr_clock(): number;
  tinyasr_load(
    speech: number,
    speechSize: number,
    vad: number,
    vadSize: number,
    error: number,
    errorSize: number,
  ): number;
  tinyasr_session_new(
    model: number,
    language: number,
    clock: number,
    callback: number,
    context: number,
    error: number,
    errorSize: number,
  ): number;
  tinyasr_session_push(session: number, pcm: number, length: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
};
const rate = 16000;
// Without a pause around it the model loses a lone "да" or "исправь".
const before = new Float32Array(rate * 0.4),
  after = new Float32Array(rate * 0.3);

export const sentence = (words: Pick<Word, "text" | "join">[]) =>
  words
    .reduce((text, word) => text + (text && !word.join ? " " : "") + word.text, "")
    .replace(/\s+/g, " ")
    .trim();

export async function voiceEngine({
  wasm,
  speech,
  vad,
}: Record<"wasm" | "speech" | "vad", Uint8Array<ArrayBuffer>>) {
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: { now: () => performance.now() / 1000 },
  });
  const x = instance.exports as TinyAsr,
    errorSize = 512;
  // The memory moves when it grows, so never keep a view.
  const memory = () => new Uint8Array(x.memory.buffer);
  const read = (at: number) => {
    const bytes = memory();
    return new TextDecoder().decode(bytes.slice(at, bytes.indexOf(0, at)));
  };
  function lend<T>(bytes: Uint8Array | Float32Array, use: (at: number, length: number) => T): T {
    const at = x.tinyasr_alloc(bytes.byteLength);
    memory().set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), at);
    try {
      return use(at, bytes.length);
    } finally {
      x.tinyasr_dealloc(at, bytes.byteLength);
    }
  }
  function checked(use: (error: number, size: number) => number) {
    return lend(new Uint8Array(errorSize), (error) => {
      const made = use(error, errorSize);
      if (!made) throw Error(read(error) || "TinyASR failed");
      return made;
    });
  }
  const model = checked((...error) =>
    lend(speech, (...a) => lend(vad, (...b) => x.tinyasr_load(...a, ...b, ...error))),
  );

  // The Russian mode also writes English words and whole English sentences.
  // The English mode turns Russian into nonsense.
  // So the English mode is only for a person who has no Russian at all.
  return function listen(language: Language) {
    let session = checked((...error) =>
      lend(new TextEncoder().encode(language + "\0"), (code) =>
        x.tinyasr_session_new(model, code, x.tinyasr_clock(), 0, 0, ...error),
      ),
    );
    const said: Word[] = [];
    let open: Word[] = [];
    function take(at: number) {
      for (const event of JSON.parse(read(at)) as VoiceEvent[]) {
        if (event.type === "commit") {
          said.push(...event.words);
          open = [];
        }
        if (event.type === "partial") open = [...event.open, ...event.tail];
      }
    }
    const push = (pcm: Float32Array) => {
      lend(pcm, (at, length) => take(x.tinyasr_session_push(session, at, length)));
      return [...said, ...open];
    };
    function close() {
      if (session) x.tinyasr_session_free(session);
      session = 0;
    }
    push(before);
    return {
      push,
      close,
      finish() {
        push(after);
        take(x.tinyasr_session_finish(session));
        close();
        // It marks an unfinished thought with dots nobody dictated.
        const end = said.pop(),
          text = end?.text.replace(/\s*(?:\.{3}|…)$/, "");
        return text ? [...said, { ...end!, text }] : said;
      },
    };
  };
}
