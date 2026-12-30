import { sentence, type Word } from "./voice-engine.ts";
import { changedPart, type Field, type FieldHistory } from "./voice-undo.ts";

// Dictated words live in the message field itself, so they can be edited while
// the person keeps talking. The recognizer still changes its mind about recent
// words, but never about what the person touched or anything before it.
const plain = (word: Word) => word.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// How many words of a new guess are already settled. Timings move a little
// between guesses, and an unfinished word can turn into another one.
function settledCount(words: Word[], last?: Word) {
  if (!last) return 0;
  const nearest = (fits: (word: Word) => boolean, limit: number) =>
    words.reduce(
      (best, word, i) => {
        const away = Math.abs(word.start - last.start);
        return fits(word) && away < best.away ? { count: i + 1, away } : best;
      },
      { count: 0, away: limit },
    ).count;
  return (
    nearest((word) => plain(word) === plain(last), 0.7) ||
    nearest(() => true, 0.3) ||
    words.filter((word) => word.start < last.start).length
  );
}

export function voiceDraft(
  q: Field,
  changed: (before: string, atEnd: boolean) => void,
  history?: FieldHistory,
) {
  // All dictated text is begin..to. The recognizer may still rewrite from..to,
  // which shows the words in `shown`.
  let begin = 0,
    from = 0,
    to = 0;
  let known: string,
    started = false,
    touched = false,
    composing = false,
    replaced = "";
  let words: Word[] = [],
    shown: Word[] = [],
    last: Word | undefined;

  function places() {
    const at = from + known.slice(from, to).search(/\S|$/);
    return shown.map((word, i) => {
      const end = at + sentence(shown.slice(0, i + 1)).length;
      return { start: end - word.text.trim().length, end };
    });
  }
  // Leave alone every word that starts before this point. Returns their end.
  function settle(point: number) {
    const passed = places().filter((word) => word.start < point);
    if (!passed.length) return 0;
    last = shown[passed.length - 1];
    shown = shown.slice(passed.length);
    return passed.at(-1)!.end;
  }
  // The person, a suggestion or another part of the page changed the field.
  function edited() {
    if (!started || q.value === known) return;
    const { start, oldEnd, newEnd } = changedPart(known, q.value, q.selectionEnd);
    const shift = newEnd - oldEnd;
    if (begin < to && oldEnd > begin && start <= to) touched = true;
    if (oldEnd <= from) {
      from += shift;
      to += shift;
    } else if (start < to || oldEnd === to) {
      const end = settle(oldEnd);
      from = Math.max(newEnd, end && end + shift);
      to = Math.max(from, to + shift);
    }
    begin = oldEnd <= begin ? begin + shift : Math.min(begin, start);
    known = q.value;
  }
  function write(text: string) {
    const old = known.slice(from, to);
    if (text === old) return;
    let same = 0;
    while (same < Math.min(old.length, text.length) && old[same] === text[same]) same++;
    const follow = q.selectionStart === q.selectionEnd && q.selectionEnd === to;
    q.setRangeText(text.slice(same), from + same, to, "preserve");
    history?.wrote(known, from + same, to, text.slice(same), from, to);
    to = from + text.length;
    if (follow) q.setSelectionRange(to, to);
    const before = known;
    known = q.value;
    changed(before, follow && to === known.length);
  }
  function render() {
    edited();
    if (!started) {
      if (!words.length) return;
      started = true;
      known = q.value;
      begin = from = q.selectionStart;
      to = q.selectionEnd;
      replaced = known.slice(from, to);
      q.setSelectionRange(to, to);
    } else if (q.selectionStart < to && q.selectionEnd > from) {
      // Don't rewrite words under the caret or a selection.
      from = settle(q.selectionEnd) || from;
    }
    shown = words.slice(settledCount(words, last));
    let text = sentence(shown);
    if (text && !shown[0].join && /\S$/.test(known.slice(0, from))) text = " " + text;
    if (text && /^\S/.test(known.slice(to))) text += " ";
    write(text);
  }
  const compose = (event: Event) => {
    composing = event.type === "compositionstart";
    if (!composing) render();
  };
  const listeners: Record<string, (event: Event) => void> = {
    input: edited,
    compositionstart: compose,
    compositionend: compose,
  };
  for (const type in listeners) q.addEventListener(type, listeners[type]);
  return {
    heard(next: Word[]) {
      words = next;
      if (!composing) render();
    },
    // Take the dictation back, unless the person has already worked on it.
    undo() {
      edited();
      if (!started || touched) return;
      from = begin;
      write(replaced);
    },
    close() {
      for (const type in listeners) q.removeEventListener(type, listeners[type]);
      if (composing) render();
      history?.settle();
    },
  };
}
