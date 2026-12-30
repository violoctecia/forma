import { plurals, type Plural } from "./plurals.ts";
import { ru, type Text } from "./ru.ts";

export type Language = "en" | "ru";
// The language of Forma for people with these languages in their system.
export const languageOf = (system: readonly string[]): Language =>
  system.some((tag) => /^(ru|uk|be)\b/i.test(tag)) ? "ru" : "en";
export type { Plural, Text };
type Params = Record<string, unknown>;

const rules = { en: new Intl.PluralRules("en"), ru: new Intl.PluralRules("ru") };
const fill = (text: string, params: Params = {}) =>
  text.replace(/\{(\w+)\}/g, (hole, name) => (name in params ? String(params[name]) : hole));

// The English text is the key, so the code reads without the dictionary.
export function translate(language: Language, text: Text, params?: Params): string {
  return fill(language === "en" ? text : (ru[text] ?? text), params);
}
// "3 files". The number goes in as {count}, already formatted if needed.
export function translateCount(
  language: Language,
  word: Plural,
  count: number,
  params?: Params,
): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = plurals[word][language];
  const form = forms[rules[language].select(count)] ?? forms.many ?? forms.other!;
  return fill(form, { count, ...params });
}

// The server does not know the language of the page. It sends the key and the
// values inside a marked string, which can be stored, compared and nested. The
// page turns it into words on arrival.
const open = "\u0001",
  close = "\u0002";
export const msg = (text: Text, params?: Params): string =>
  open + JSON.stringify(params ? [text, params] : [text]) + close;
export const msgCount = (word: Plural, count: number, params?: Params): string =>
  open + JSON.stringify([word, params ?? {}, count]) + close;
export const isMsg = (value: string): boolean => value.startsWith(open) && value.endsWith(close);
// Half of a marked string cannot be read, so only foreign text is cut.
export const clip = (value: string, size: number): string =>
  isMsg(value) ? value : value.slice(0, size);

type Row = [key: string, params?: Params, count?: number];
function readRow(body: string): Row | undefined {
  try {
    const row = JSON.parse(body);
    const known = row[2] === undefined || Object.hasOwn(plurals, row[0]);
    if (typeof row[0] === "string" && known) return row;
  } catch {
    /* Not ours. */
  }
}
// The values of one marked string in plain words. Undefined for any other string.
export function msgValues(value: string): string[] | undefined {
  const row = isMsg(value) && readRow(value.slice(1, -1));
  if (row) return Object.values(row[1] ?? {}).map((x) => localize("en", String(x)));
}

const moment = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } as const;
// A value can be another marked string, or a time as { at: milliseconds }.
function show(language: Language, value: unknown): unknown {
  if (typeof value === "string") return localize(language, value);
  if (value && typeof value === "object" && "at" in value && typeof value.at === "number")
    return new Date(value.at).toLocaleString(language === "ru" ? "ru-RU" : "en-US", moment);
  return value;
}
export function localize(language: Language, value: string): string {
  if (!value.includes(open)) return value;
  return value.replace(/\u0001([^\u0001\u0002]*)\u0002/g, (whole, body) => {
    const row = readRow(body);
    if (!row) return whole;
    const [key, values, count] = row;
    const params = Object.fromEntries(
      Object.entries(values ?? {}).map(([name, x]) => [name, show(language, x)]),
    );
    return count === undefined
      ? translate(language, key as Text, params)
      : translateCount(language, key as Plural, count, params);
  });
}
// A server answer with every marked string turned into words.
export const parseLocalized = (language: Language, json: string) =>
  JSON.parse(json, (_, value) => (typeof value === "string" ? localize(language, value) : value));
