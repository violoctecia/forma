import { promptEnabled, setPromptEnabled } from "../composer/prompt-hint.ts";
import { language, languages, setLanguage, t, type Language } from "../language.ts";
import { Check, Monitor, Moon, Settings, Sun, type Icon } from "../ui/icons.ts";
import { btn, dlg, el, esc, ic, modal, note } from "../ui/ui.ts";
import { appearance, palettes, setAppearance } from "./appearance.ts";
import "./settings.css";

interface Choice {
  value: string;
  label: string;
  // Drawn before the label.
  sample?: string;
}
// Arrows move between the choices, as in any group of radio buttons.
function choices(
  name: string,
  title: string,
  selected: string,
  list: Choice[],
  pick: (value: string) => void,
) {
  const group = el("setting-choices", "", "fieldset");
  group.ariaLabel = title;
  for (const { value, label, sample = "" } of list) {
    const choice = el("", "", "label");
    const input = el("", "", "input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.checked = value === selected;
    input.onchange = () => pick(value);
    choice.append(input, el("setting-choice", sample + "<span>" + esc(label) + "</span>", "span"));
    group.append(choice);
  }
  return group;
}
function row(title: string, description: string, control: HTMLElement) {
  const text = el(
    "setting-text",
    "<strong>" +
      esc(title) +
      "</strong>" +
      (description && "<small>" + esc(description) + "</small>"),
  );
  const line = el("setting");
  line.append(text, control);
  return line;
}
function look(change: Parameters<typeof setAppearance>[0]) {
  try {
    setAppearance(change);
  } catch {
    note(t("The look has changed only in this window. The choice could not be saved."), false);
  }
}

function theme() {
  const group = choices(
    "palette",
    t("Theme"),
    appearance().palette,
    palettes.map(([value, label]) => ({
      value,
      label: t(label),
      sample:
        '<span aria-hidden="true" class="palette-preview" data-preview="' +
        value +
        '"><i></i><i></i><i></i><i></i></span>',
    })),
    (palette) => look({ palette }),
  );
  group.classList.add("palettes");
  for (const label of group.querySelectorAll(".setting-choice > span:last-child"))
    label.insertAdjacentHTML("beforeend", ic(Check, 15));
  const line = row(t("Theme"), "", group);
  line.classList.add("wide");
  return line;
}
function mode() {
  const list: [string, string, Icon][] = [
    ["system", t("System"), Monitor],
    ["light", t("Light"), Sun],
    ["dark", t("Dark"), Moon],
  ];
  return row(
    t("Mode"),
    "",
    choices(
      "mode",
      t("Mode"),
      appearance().mode,
      list.map(([value, label, icon]) => ({ value, label, sample: ic(icon, 14) })),
      (mode) => look({ mode }),
    ),
  );
}
function languageRow() {
  const group = choices(
    "language",
    t("Language"),
    language,
    languages.map(([value, label]) => ({ value, label })),
    (value) => {
      try {
        setLanguage(value as Language);
      } catch {
        group.querySelector<HTMLInputElement>(`[value="${language}"]`)!.checked = true;
        note(t("Could not save the language."), false);
      }
    },
  );
  return row(t("Language"), t("The window reloads. Drafts and running answers stay."), group);
}
function suggestions() {
  const group = el("setting-switches");
  for (const agent of ["Claude", "Codex"] as const) {
    const label = el("", agent === "Claude" ? "Claude Code" : agent, "label");
    const input = el("", "", "input");
    input.type = "checkbox";
    input.checked = promptEnabled(agent);
    input.onchange = () => setPromptEnabled(agent, input.checked);
    label.append(input);
    group.append(label);
  }
  return row(
    t("Next message suggestions"),
    t("Extra requests use your subscription limit."),
    group,
  );
}

export function openSettings() {
  modal(t("Settings"), "settings");
  dlg.append(theme(), mode(), languageRow(), suggestions());
}
export function settingsButton() {
  const button = btn(Settings, t("Settings"), openSettings, "settings-button");
  button.setAttribute("aria-haspopup", "dialog");
  return button;
}
