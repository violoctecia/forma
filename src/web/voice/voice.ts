import { parseAnswer, t } from "../language.ts";
import { Check, Mic, X } from "../ui/icons.ts";
import { btn, el, ic, note } from "../ui/ui.ts";
import { recognize } from "./voice-recognizer.ts";
import { voiceDraft } from "./voice-draft.ts";
import { fieldHistory } from "./voice-undo.ts";
import capture from "./voice-worklet.ts?worker&url";

const rate = 16000,
  longest = 5 * 60;
const headers = { "Content-Type": "application/json", "X-Forma": "1" };
async function ask(
  body: { check?: boolean; download?: boolean },
  signal: AbortSignal,
): Promise<{ ready?: boolean }> {
  const response = await fetch("/__forma/voice", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });
  const data = await response
    .text()
    .then(parseAnswer)
    .catch(() => ({}));
  if (!response.ok || data.error) throw Error(data.error || t("Voice input is unavailable"));
  return data;
}

const problems: Record<string, string> = {
  // macOS asks only once. After a refusal the app can get the microphone only in the settings.
  NotAllowedError: window.webkit?.messageHandlers?.bar
    ? t("Allow Forma to use the microphone: System Settings → Privacy & Security → Microphone")
    : t("Allow the browser to use the microphone"),
  NotFoundError: t("Microphone not found"),
  NotReadableError: t("The microphone is busy or unavailable"),
};

// One microphone. A second pane must not record over the first one.
let holder: (() => void) | undefined;

type State = "" | "starting" | "loading" | "recording" | "working" | "failed";
// `stopped` is called when the audio thread has sent its last piece.
type Recorder = AudioWorkletNode & { stopped?: () => void };

export function voiceInput(
  form: HTMLElement,
  bar: HTMLElement,
  q: HTMLTextAreaElement,
  {
    edited,
    changed,
    submit,
  }: {
    edited: (before: string, atEnd: boolean) => void;
    changed: () => void;
    submit: () => void;
  },
) {
  let state: State = "",
    stream: MediaStream | undefined,
    audio: AudioContext | undefined,
    recorder: Recorder | undefined,
    chunks: Float32Array[] | undefined,
    take: ReturnType<typeof recognize> | undefined,
    ticker: ReturnType<typeof setInterval> | undefined,
    controller: AbortController | undefined,
    draft: ReturnType<typeof voiceDraft> | undefined,
    send = false;
  const button = btn(Mic, t("Dictate"), () => start(), "mic", "⌃⇧D");
  const pill = el("voice-pill");
  pill.setAttribute("role", "group");
  pill.ariaLabel = t("Voice input");
  const wave = el("voice-wave");
  wave.append(...Array.from({ length: 32 }, () => document.createElement("i")));
  const label = el("voice-label", "", "span");
  label.setAttribute("role", "status");
  const time = el("voice-time", "", "span");
  const cancelButton = btn(X, t("Cancel recording"), () => cancel(), "", "esc");
  const done = btn(
    Check,
    t("Finish dictation"),
    () => (state === "failed" ? retry() : finish()),
    "voice-done",
    "↵",
  );
  pill.append(cancelButton, wave, label, time, done);

  function show(next: State) {
    state = next;
    if (next && !pill.isConnected) bar.insertBefore(pill, bar.querySelector(".send"));
    if (!next) pill.remove();
    form.classList.toggle("dictating", !!next);
    pill.dataset.state = next;
    label.textContent =
      (
        {
          starting: t("Starting microphone…"),
          loading: t("Downloading model, 36 MB…"),
          working: t("Transcribing…"),
          failed: t("Could not transcribe"),
        } as Partial<Record<State, string>>
      )[next] || "";
    done.hidden = !["recording", "failed"].includes(next);
    done.textContent = next === "failed" ? t("Retry") : "";
    if (next !== "failed") done.innerHTML = ic(Check);
    done.ariaLabel = next === "failed" ? t("Transcribe again") : t("Finish dictation");
    // The button appears under the pointer, and its tooltip would cover the text.
    delete done.dataset.tip;
    cancelButton.ariaLabel = cancelButton.dataset.tip =
      next === "recording" ? t("Cancel recording") : t("Cancel");
    changed();
  }
  function release() {
    clearInterval(ticker);
    for (const track of stream?.getTracks() || []) {
      track.onended = null;
      track.stop();
    }
    audio?.close();
    stream = audio = recorder = undefined;
    if (holder === release) holder = undefined;
  }
  function reset() {
    controller?.abort();
    controller = undefined;
    take?.cancel();
    draft?.close();
    take = chunks = draft = undefined;
    send = false;
    release();
  }
  function cancel() {
    if (!state) return;
    draft?.undo();
    reset();
    show("");
    q.focus({ preventScroll: true });
  }
  async function start() {
    if (state) return;
    if (holder) return note(t("Another chat is already recording"), false);
    holder = release;
    controller = new AbortController();
    const { signal } = controller;
    show("starting");
    try {
      // Get a missing model before the person starts talking.
      if (!(await ask({ check: true }, signal)).ready) {
        show("loading");
        await ask({ download: true }, signal);
        show("starting");
      }
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (signal.aborted) {
        for (const t of mic.getTracks()) t.stop();
        return;
      }
      stream = mic;
      // The browser resamples the microphone to what the model expects.
      audio = new AudioContext({ sampleRate: rate });
      await audio.audioWorklet.addModule(capture);
      await audio.resume();
      if (signal.aborted) return;
      const source = audio.createMediaStreamSource(mic);
      recorder = new AudioWorkletNode(audio, "forma-capture", {
        channelCount: 1,
        channelCountMode: "explicit",
      });
      chunks = [];
      draft = voiceDraft(q, edited, fieldHistory(q));
      take = recognize(draft.heard);
      recorder.port.onmessage = ({ data }: MessageEvent<Float32Array | "stopped">) => {
        if (data === "stopped") return recorder?.stopped!();
        chunks?.push(data);
        take?.push(data);
      };
      source.connect(recorder).connect(audio.destination);
      // An unplugged microphone ends the take. Keep what was said.
      for (const track of mic.getTracks()) track.onended = () => finish();
      const began = performance.now();
      const meter = audio.createAnalyser();
      meter.fftSize = 512;
      source.connect(meter);
      const data = new Float32Array(meter.fftSize),
        bars = [...wave.children] as HTMLElement[],
        levels = bars.map(() => 0);
      const tick = () => {
        meter.getFloatTimeDomainData(data);
        const loud = Math.sqrt(data.reduce((n, x) => n + x * x, 0) / data.length);
        levels.shift();
        levels.push(Math.min(1, Math.sqrt(loud) * 2.2));
        bars.forEach((bar, i) => bar.style.setProperty("--level", levels[i].toFixed(2)));
        const seconds = Math.floor((performance.now() - began) / 1000);
        time.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
        if (seconds >= longest) {
          note(t("Recording stopped: the limit is 5 minutes at a time"), false);
          finish();
        }
      };
      tick();
      ticker = setInterval(tick, 80);
      show("recording");
      q.focus({ preventScroll: true });
    } catch (error) {
      if (signal.aborted) return;
      reset();
      show("");
      note(problems[(error as Error).name] || (error as Error).message, false);
    }
  }
  async function finish(andSend = false) {
    if (state === "starting" || state === "loading") return cancel();
    if (state !== "recording") return;
    if (andSend) send = true;
    clearInterval(ticker);
    show("working");
    const { signal } = controller!,
      { port } = recorder!;
    // The last piece is still on its way. A dead audio thread never answers.
    await new Promise<void>((resolve) => {
      recorder!.stopped = resolve;
      setTimeout(resolve, 1000);
      port.postMessage("stop");
    });
    if (signal.aborted) return;
    release();
    insertResult();
  }
  function retry() {
    // The words that were heard are still in the field. Only replace them at the end.
    take = recognize(() => {});
    for (const pcm of chunks!) take.push(pcm);
    show("working");
    insertResult();
  }
  async function insertResult() {
    const { signal } = controller!;
    try {
      const words = await take!.finish();
      if (signal.aborted) return;
      const submitNow = send && !!words.length;
      draft!.heard(words);
      reset();
      show("");
      if (!words.length) return note(t("No speech heard"), false);
      if (q.isConnected) q.focus({ preventScroll: true });
      if (submitNow) submit();
    } catch (error) {
      if (signal.aborted) return;
      // Keep the take: nobody wants to repeat two minutes of speech.
      send = false;
      show("failed");
      note((error as Error).message, false);
    }
  }
  form.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !state) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    },
    true,
  );
  return {
    button,
    active: () => !!state,
    recording: () => state === "recording",
    finish,
    toggle: () => (state ? finish() : start()),
    // Closing the pane ends the take. The last words still reach the saved draft.
    dispose: () =>
      state === "recording" ? finish() : ["starting", "loading"].includes(state) && cancel(),
  };
}
