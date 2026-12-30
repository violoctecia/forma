// What the page needs from the message field.
export interface Field extends EventTarget {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
  setRangeText(text: string, start: number, end: number, mode?: SelectionMode): void;
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
}
interface Edit {
  at: number;
  old: string;
  now: string;
  when?: number;
  type?: string;
  // Still being dictated.
  live?: boolean;
}
interface Dictated {
  before: string;
  start: number;
  end: number;
  text: string;
}
type Side = "old" | "now";
export type FieldHistory = ReturnType<typeof create>;

// before[start..oldEnd] became after[start..newEnd]. The caret tells which of
// two equal letters is the new one.
export function changedPart(before: string, after: string, caret: number) {
  const shortest = Math.min(before.length, after.length);
  let tail = after.length - caret;
  if (tail > shortest || before.slice(before.length - tail) !== after.slice(caret)) {
    tail = 0;
    while (tail < shortest && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  }
  let start = 0;
  while (start < shortest - tail && before[start] === after[start]) start++;
  return { start, oldEnd: before.length - tail, newEnd: after.length - tail };
}

// Dictation writes to the field from a script, and the browser then forgets its
// own undo history. Keep one here: the edits of the person are separate steps,
// everything dictated in one take is a single step under them.
const pause = 1000;
const histories = new WeakMap<Field, FieldHistory>();
export const fieldHistory = (q: Field) => histories.get(q) || create(q);

function create(q: Field) {
  // A step replaced `old` with `now` at `at`, counted before any later step.
  let done: Edit[] = [],
    undone: Edit[] = [],
    known = q.value,
    applying = false;
  function forget() {
    done = [];
    undone = [];
    known = q.value;
  }
  // The field was cleared, sent or filled by another part of the page.
  const foreign = () => {
    if (q.value !== known) forget();
  };
  function typed(event: InputEvent) {
    if (applying || q.value === known) return;
    const { start, oldEnd, newEnd } = changedPart(known, q.value, q.selectionEnd);
    const step = {
      at: start,
      old: known.slice(start, oldEnd),
      now: q.value.slice(start, newEnd),
      when: Date.now(),
      type: event.inputType,
    };
    known = q.value;
    undone = [];
    const last = done.at(-1);
    if (last?.type && last.type === step.type && step.when - last.when! < pause) {
      if (
        !step.old &&
        step.at === last.at + last.now.length &&
        !/^\S\s/.test(last.now.slice(-1) + step.now)
      ) {
        last.now += step.now;
        last.when = step.when;
        return;
      }
      if (!step.now && !last.now && step.at + step.old.length === last.at) {
        Object.assign(last, { at: step.at, old: step.old + last.old, when: step.when });
        return;
      }
    }
    done.push(step);
  }
  // Follow a dictated change down the steps. Each one counts from the text as it
  // was before the steps above it. Dictated words never touch an edited part.
  function follow(steps: Edit[], { before, start, end, text }: Dictated, here: Side, there: Side) {
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i],
        { at } = step,
        stepEnd = at + step[here].length;
      if (step.live) {
        // The person may have joined the take with older text. Take that in too.
        const from = Math.min(start, step.at),
          left = before.slice(from, step.at),
          right = before.slice(stepEnd, end);
        step.old = left + step.old + right;
        const now = left + step.now + right;
        step.now = now.slice(0, start - from) + text + now.slice(end - from);
        step.at = from;
        return;
      }
      if (start >= stepEnd) {
        // A line break separated these words. Without it they still need a space.
        const glued =
          start === stepEnd &&
          /^\S/.test(text) &&
          /\s$/.test(step[here]) &&
          /\S$/.test(before.slice(0, at) + step[there]);
        const other = step[there],
          shift = other.length - step[here].length;
        start += shift;
        end += shift;
        before = before.slice(0, at) + other + before.slice(stepEnd);
        if (glued) {
          text = " " + text;
          step[there] = other + " ";
        }
        continue;
      }
      if (end <= step.at) step.at += text.length - (end - start);
      else return forget();
      before = before.slice(0, at) + step[there] + before.slice(stepEnd);
    }
  }
  function apply(from: Edit[], to: Edit[], here: Side, there: Side) {
    foreign();
    const step = from.at(-1);
    // The recognizer still owns its words. Escape takes the whole take back.
    if (!step || step.live) return;
    from.pop();
    const end = step.at + step[here].length;
    if (q.value.slice(step.at, end) !== step[here]) return forget();
    applying = true;
    q.setRangeText(step[there], step.at, end, "end");
    known = q.value;
    delete step.type;
    to.push(step);
    q.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: here === "now" ? "historyUndo" : "historyRedo",
      }),
    );
    applying = false;
  }
  const undo = () => apply(done, undone, "now", "old");
  const redo = () => apply(undone, done, "old", "now");
  q.addEventListener("beforeinput", (event) => {
    foreign();
    if (
      !["historyUndo", "historyRedo"].includes(event.inputType) ||
      !(done.length || undone.length)
    )
      return;
    event.preventDefault();
    event.inputType === "historyUndo" ? undo() : redo();
  });
  q.addEventListener("input", typed);
  q.addEventListener(
    "keydown",
    (event) => {
      if (
        event.code !== "KeyZ" ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.isComposing
      )
        return;
      foreign();
      if (!done.length && !undone.length) return;
      event.preventDefault();
      event.stopPropagation();
      event.shiftKey ? redo() : undo();
    },
    true,
  );
  const history = {
    undo,
    redo,
    // Dictation replaced before[start..end] with text. from..to is its whole take.
    wrote(before: string, start: number, end: number, text: string, from: number, to: number) {
      if (before !== known) forget();
      known = q.value;
      if (!done.some((step) => step.live)) {
        const old = before.slice(from, to);
        done.push({ at: from, old, now: old, live: true });
      }
      follow(undone, { before, start, end, text }, "old", "now");
      follow(done, { before, start, end, text }, "now", "old");
    },
    // The take is over: from now on it can be undone as one step.
    settle() {
      const step = done.find((step) => step.live);
      if (!step) return;
      delete step.live;
      if (step.old === step.now) done.splice(done.indexOf(step), 1);
    },
  };
  histories.set(q, history);
  return history;
}
