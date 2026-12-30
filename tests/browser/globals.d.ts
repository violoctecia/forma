// What the checks leave on the page between two steps.
interface Window {
  hintCopy: string | null;
  copiedTip: string;
  tipEvents: string[];
  // Access modes and decisions the page sent.
  decisions: unknown[];
  // A stand-in for the stream of an answer: the check pushes the next line.
  push: (data: import("../../src/shared/types.ts").Frame) => void;
  __push: (data: import("../../src/shared/types.ts").Frame) => void;
  __input: string;
  __firstBlock: Element | null;
  __injected?: unknown;
  bad?: unknown;
  result: unknown;
  unlocked?: boolean;
  limitReads: Record<string, number>;
  finishPrediction: () => void;
  suggestChat: import("../../src/web/types.ts").Chat;
  navRow: Element;
  navOpacity: number[];
  navLook: number;
  deny?: boolean;
  barCalls: string[];
}
// The fake speech model and the microphone of the dictation check.
declare var voice: {
  live: string;
  reply: string;
  error?: string;
  takes: number[][];
  language?: string;
  cancelled: number;
  workers: number;
};
declare var mic: MediaStream;
