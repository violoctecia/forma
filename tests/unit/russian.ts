// The server sends marked texts and the page puts the words in. The tests read
// what a person with the Russian interface sees.
import assert from "node:assert/strict";
import { localize } from "../../src/shared/i18n/text.ts";

function deep(value: unknown): unknown {
  if (typeof value === "string") return localize("ru", value);
  if (Array.isArray(value)) return value.map(deep);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, x]) => [key, deep(x)]));
  return value;
}
export const russian = <T>(value: T) => deep(value) as T;

// For assert.rejects: what the error says.
export const says = (words: RegExp) => (error: Error) => {
  assert.match(russian(error.message), words);
  return true;
};
