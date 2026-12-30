import "./settings/page-copy.ts";
import {
  parseLocalized,
  translate,
  translateCount,
  type Language,
  type Plural,
  type Text,
} from "../shared/i18n/text.ts";

export type { Language, Text };
const storageKey = "forma.language";
export const languages: [Language, string][] = [
  ["en", "English"],
  ["ru", "Русский"],
];

function choose(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "en" || saved === "ru") return saved;
    // Forma spoke only Russian before it had this setting.
    if (localStorage.getItem("forma.demo.v1")) return "ru";
  } catch {}
  return /^(ru|uk|be)\b/i.test(navigator.language) ? "ru" : "en";
}
// Fixed until the window reloads: much of the interface is built only once.
export const language = choose();
export const locale = language === "ru" ? "ru-RU" : "en-US";
document.documentElement.lang = language;

export function setLanguage(value: Language): void {
  localStorage.setItem(storageKey, value);
  location.reload();
}
export const t = (text: Text, params?: Record<string, unknown>): string =>
  translate(language, text, params);
export const tn = (word: Plural, count: number, params?: Record<string, unknown>): string =>
  translateCount(language, word, count, params);
// Every answer of the server goes through this instead of JSON.parse.
export const parseAnswer = (json: string) => parseLocalized(language, json);
