import { keepPage } from "./page-copy.ts";
import type { Text } from "../language.ts";
import "./palettes.css";

const storageKey = "forma.appearance.v2",
  previousKey = "forma.appearance.v1";
export const palettes: [string, Text][] = [
  ["graphite", "Graphite"],
  ["forma", "Forma"],
  ["ocean", "Ocean"],
];
export const modes = ["system", "light", "dark"];
export interface Appearance {
  palette: string;
  mode: string;
}

const system = matchMedia("(prefers-color-scheme: dark)");
let current: Appearance;
export const appearance = () => current;

function apply(value: Appearance) {
  current = value;
  document.body.dataset.palette = value.palette;
  document.body.classList.toggle(
    "light",
    value.mode === "system" ? !system.matches : value.mode === "light",
  );
}
function load(legacyLight: boolean) {
  let value: Partial<Appearance> | null | undefined;
  try {
    value = JSON.parse(localStorage.getItem(storageKey)!);
    // Graphite replaced the old colors. Keep the chosen light or dark mode.
    value ??= { mode: JSON.parse(localStorage.getItem(previousKey)!)?.mode };
  } catch {}
  apply({
    palette: palettes.some(([id]) => id === value?.palette) ? value!.palette! : "graphite",
    mode: modes.includes(value?.mode ?? "") ? value!.mode! : legacyLight ? "light" : "dark",
  });
}
// Throws when the browser cannot keep the choice. The page has changed anyway.
export function setAppearance(change: Partial<Appearance>) {
  apply({ ...current, ...change });
  localStorage.setItem(storageKey, JSON.stringify(current));
  keepPage();
}
export function mountAppearance(legacyLight: boolean) {
  load(legacyLight);
  system.onchange = () => apply(current);
  window.addEventListener("storage", (e) => {
    if (e.key === storageKey || e.key === null) load(legacyLight);
  });
}
