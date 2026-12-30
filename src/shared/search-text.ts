// Shared by the index and the search dialog, so a server hit and a local hit
// match, cut and highlight the same way.
export const visible = (text: unknown) => String(text || "").normalize("NFC");
// Keeps UTF-16 length: "İ" is the only letter that grows when lowercased.
export const fold = (text: unknown) =>
  visible(text).replaceAll("İ", "i").toLowerCase().replaceAll("ё", "е");
export const searchWords = (query: string) => [
  ...new Set(fold(query).split(/\s+/).filter(Boolean)),
];
export const matchesAll = (text: unknown, words: string[]) => {
  const folded = fold(text);
  return words.every((word) => folded.includes(word));
};

// A result shows one line. Start just before the match and hide simple Markdown.
const lead = 24,
  size = 160;
export function excerpt(text: string, words: string[]) {
  const source = visible(text);
  const plain = source
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*|`+/g, "")
    .replace(/\\([_*[\]])/g, "$1");
  // The match can be inside a link address or the marks themselves.
  const shown = (matchesAll(plain, words) ? plain : source).replace(/\s+/g, " ").trim();
  const folded = fold(shown);
  const phrase = folded.indexOf(words.join(" "));
  const at =
    phrase >= 0
      ? phrase
      : Math.max(
          0,
          Math.min(
            ...words.map((word) => folded.indexOf(word)).filter((i) => i >= 0),
            shown.length,
          ),
        );
  let start = Math.max(0, at - lead);
  if (start) {
    const space = shown.slice(start, at).indexOf(" ");
    if (space >= 0) start += space + 1;
    else if (/[\udc00-\udfff]/.test(shown[start])) start++;
  }
  let end = Math.min(shown.length, start + size);
  if (end < shown.length && /[\udc00-\udfff]/.test(shown[end])) end--;
  return (start ? "…" : "") + shown.slice(start, end) + (end < shown.length ? "…" : "");
}

// Sorted, non-overlapping [start, end] pairs for every word in the text.
export function highlights(text: string, words: string[]) {
  const folded = fold(text),
    found: [number, number][] = [];
  for (const word of words)
    for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + word.length))
      found.push([i, i + word.length]);
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of found) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}
