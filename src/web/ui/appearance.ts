import { Check, Monitor, Moon, Palette, Sun, type Icon } from "./icons.ts";
import { btn, clearTip, closeMenu, el, ic, note } from "./ui.ts";
import "./appearance.css";
import { promptSettings } from "../composer/prompt-hint.ts";

const storageKey = "forma.appearance.v2",
  previousKey = "forma.appearance.v1";
type Choice = [value: string, label: string, icon?: Icon];
const palettes: Choice[] = [
  ["graphite", "Графит"],
  ["forma", "Forma"],
  ["ocean", "Ocean"],
];
const modes: Choice[] = [
  ["system", "Система", Monitor],
  ["light", "Светлая", Sun],
  ["dark", "Тёмная", Moon],
];

export function appearanceButton(legacyLight: boolean) {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const button = btn(Palette, "Оформление", null, "appearance-button");
  const panel = el("appearance-popup");
  panel.id = "appearance";
  panel.popover = "auto";
  panel.setAttribute("role", "dialog");
  panel.ariaLabel = "Оформление";
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", panel.id);
  button.popoverTargetElement = panel;

  const form = el("", "", "form") as HTMLFormElement & {
    elements: { palette: RadioNodeList; mode: RadioNodeList };
  };
  function group(name: string, title: string, choices: Choice[]) {
    const group = el("appearance-" + name, "", "fieldset");
    group.ariaLabel = title;
    for (const [value, label, icon] of choices) {
      const choice = el("", "", "label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = name;
      input.value = value;
      const sample = icon
        ? ic(icon, 14)
        : '<span aria-hidden="true" class="appearance-preview" data-preview="' +
          value +
          '"><i></i><i></i><i></i><i></i></span>';
      choice.append(
        input,
        el(
          "appearance-choice",
          sample + "<span>" + label + (icon ? "" : ic(Check, 15)) + "</span>",
          "span",
        ),
      );
      group.append(choice);
    }
    form.append(group);
  }
  group("palette", "Палитра", palettes);
  group("mode", "Режим", modes);
  panel.append(el("appearance-title", "Оформление"), form);
  promptSettings(panel);
  document.body.append(panel);

  function apply() {
    const { palette, mode } = form.elements;
    document.body.dataset.palette = palette.value;
    document.body.classList.toggle(
      "light",
      mode.value === "system" ? !system.matches : mode.value === "light",
    );
  }
  function load() {
    let value: { palette?: string; mode?: string } | null | undefined;
    try {
      value = JSON.parse(localStorage.getItem(storageKey)!);
      // Graphite replaced the old colors. Keep the chosen light or dark mode.
      value ??= { mode: JSON.parse(localStorage.getItem(previousKey)!)?.mode };
    } catch {}
    form.elements.palette.value = palettes.some(([id]) => id === value?.palette)
      ? value!.palette!
      : "graphite";
    form.elements.mode.value = modes.some(([id]) => id === value?.mode)
      ? value!.mode!
      : legacyLight
        ? "light"
        : "dark";
    apply();
  }
  form.onchange = () => {
    apply();
    try {
      localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(new FormData(form))));
    } catch {
      note("Оформление изменилось только в этом окне. Сохранить выбор не удалось.", false);
    }
  };
  system.onchange = () => {
    if (form.elements.mode.value === "system") apply();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === storageKey || e.key === null) load();
  });
  function place() {
    const r = button.getBoundingClientRect();
    panel.style.maxHeight = Math.max(64, r.top - 15) + "px";
    panel.style.left =
      Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, r.right - panel.offsetWidth)) + "px";
    panel.style.bottom = innerHeight - r.top + 7 + "px";
  }
  panel.onbeforetoggle = (e) => {
    const open = e.newState === "open";
    button.ariaExpanded = String(open);
    if (open) {
      closeMenu();
      clearTip();
      document.querySelector<HTMLElement>(".subscription-popup:popover-open")?.hidePopover();
    }
  };
  panel.ontoggle = () => {
    if (panel.matches(":popover-open")) {
      place();
      window.addEventListener("resize", place);
      if (button.matches(":focus-visible"))
        form.querySelector<HTMLInputElement>("input:checked")!.focus({ preventScroll: true });
    } else window.removeEventListener("resize", place);
  };
  button.ariaExpanded = "false";
  load();
  return button;
}
