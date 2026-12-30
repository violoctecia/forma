import { t } from "../language.ts";
import { accessLabels } from "../../shared/access-modes.ts";
import { projectAccess, accessMode, setAccess } from "./access.ts";
import {
  Check,
  Gauge,
  Loop,
  LockKeyhole,
  LockKeyholeOpen,
  RotateCcw,
  Search,
  Zap,
} from "../ui/icons.ts";
import { btn, closeMenu, el, esc, ic, logo, menu, mountPopup, type Handler } from "../ui/ui.ts";
import { save } from "../state.ts";
import { query, live } from "../sessions/query.ts";
import {
  agentName,
  connection,
  displayModel,
  effortNames,
  settingsDiffer,
} from "../sessions/connection.ts";
import { working } from "../sessions/chat-sync.ts";
import { modelLabel } from "./model-label.ts";
import type { AccessMode, Agent, ModelInfo, Settings } from "../../shared/types.ts";
import type { Chat } from "../types.ts";
import "./model-picker.css";

const title = t("Model settings");
const group = (cls: string, label: string) => {
  const node = el(cls);
  node.setAttribute("role", "radiogroup");
  node.ariaLabel = label;
  return node;
};
function option(label: string, selected: boolean, run: Handler, icon = "") {
  const b = btn(null, label, run, "picker-option");
  delete b.dataset.tip;
  b.setAttribute("role", "radio");
  b.ariaChecked = String(selected);
  b.tabIndex = selected ? 0 : -1;
  b.innerHTML = icon + "<span>" + esc(label) + "</span>" + ic(Check, 15);
  return b;
}
function focusRow(list: HTMLElement) {
  const target =
    list.querySelector<HTMLElement>("[aria-checked=true]") ||
    list.querySelector<HTMLElement>("button:not(:disabled)");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

export function modelPicker(
  c: Chat,
  q: HTMLTextAreaElement,
  update: () => void,
  highlight: () => void,
) {
  const button = btn(null, title, open, "model choose-model");
  button.setAttribute("aria-haspopup", live ? "dialog" : "menu");
  button.setAttribute("aria-expanded", "false");
  let claudeModels: ModelInfo[] = [],
    loading = false,
    failed = false,
    loadedAt = 0,
    disposed = false;
  const models = () => (c.model === "Claude" ? claudeModels : connection.models || []);
  const settings = () => (c.model === "Claude" ? c.claudeSettings : c.settings);
  async function loadClaude(retry = false) {
    if (
      !live ||
      c.model !== "Claude" ||
      !connection.claudePicker ||
      loading ||
      (failed && !retry) ||
      Date.now() - loadedAt < 60000
    )
      return;
    loading = true;
    failed = false;
    try {
      const data = await query({
        action: "claude-models",
        session: c.session,
        projectKey: c.projectKey,
      });
      if (!data.models?.length) throw Error();
      claudeModels = data.models;
      loadedAt = Date.now();
    } catch {
      failed = true;
    } finally {
      loading = false;
      if (!disposed && c.model === "Claude") render();
    }
  }
  const fixed = () => !!(c.session || c.codexKey || c.history?.length);
  let syncPanel: (() => void) | undefined, shown: string | undefined;
  function selected() {
    const list = models();
    const current = settings()?.model || c.nativeModel;
    const value = settings() ? settings()!.effort : c.nativeEffort;
    const m: ModelInfo | undefined =
      list.find((x) => x.id === current) ||
      (current && {
        id: current,
        name: displayModel(current)!,
        efforts: [],
        effort: value,
        fast: c.nativeTier === "priority" || settings()?.serviceTier === "priority",
      }) ||
      list.find((x) => x.default) ||
      (list[0] as ModelInfo | undefined);
    return {
      m,
      level: m?.efforts.includes(value!) ? value : m?.effort,
      fast:
        !!m?.fast &&
        (settings()?.serviceTier ??
          (m.id === c.nativeModel && c.nativeTier !== undefined ? c.nativeTier : m.tier)) ===
          "priority",
    };
  }
  function commit() {
    save();
    update();
  }
  function set(values: Settings) {
    const { m, level } = selected();
    const next = {
      model: m!.id,
      effort: level,
      serviceTier: settings()?.serviceTier,
      ...values,
    };
    if (c.model === "Claude") c.claudeSettings = next;
    else c.settings = c.writer && !settingsDiffer(c, next) ? undefined : next;
    commit();
  }
  function reset() {
    if (c.model === "Claude") delete c.claudeSettings;
    else delete c.settings;
    commit();
    if (button.ariaExpanded !== "true") q.focus({ preventScroll: true });
  }
  function changeAgent(agent: Agent) {
    if (live && (fixed() || (agent === "Claude" && !connection.claude))) return;
    c.model = agent;
    commit();
    highlight();
  }
  function render() {
    const { m, level, fast } = selected();
    if (!loadedAt) loadClaude();
    const selectable =
      live && m && (c.model === "Codex" || claudeModels.length || c.claudeSettings);
    const claude =
      live && c.model === "Claude"
        ? c.models?.findLast((x) => x?.model && x.model !== "<synthetic>")
        : undefined;
    const name = selectable
      ? m.name
      : live
        ? claude?.model || c.nativeModel || agentName(c)
        : c.model;
    const detail = selectable
      ? effortNames[level!] || level
      : claude?.effort || effortNames[c.nativeEffort!];
    const summary = [name, detail].filter(Boolean).join(" · ");
    const mode = live && accessMode(c);
    const key = JSON.stringify([c.model, summary, !!claude, mode, !!c.writer, !!fast]);
    if (button.disabled !== working(c)) button.disabled = working(c);
    if (shown !== key) {
      shown = key;
      const access =
        live && (c.writer ? t("Codex permissions") : t(accessLabels[mode as AccessMode]));
      const options = [!!selectable && fast && t("Fast mode"), access].filter(Boolean).join(" · ");
      button.ariaLabel = [title, summary, options].filter(Boolean).join(" · ");
      const model =
        claude && !selectable ? t("Last answer · {model}", { model: summary }) : summary;
      button.dataset.tip = [model, options].filter(Boolean).join("\n");
      button.toggleAttribute("data-tip-lines", !!options);
      button.replaceChildren(modelLabel(c.model, name, detail, !!selectable && fast));
      if (live && !c.writer)
        button.append(
          el("access-indicator", ic(mode === "full" ? LockKeyholeOpen : LockKeyhole, 12), "span"),
        );
    }
    if (button.ariaExpanded === "true") {
      if (button.disabled) closeMenu();
      else syncPanel?.();
    }
  }
  function open() {
    if (!live) {
      menu(
        button,
        [
          t("Agent in this chat"),
          ...(["Claude", "Codex"] as const).map((m) => ({
            icon: null,
            text: m,
            html: logo(m),
            selected: c.model === m,
            run: () => changeAgent(m),
          })),
        ],
        { end: true, above: true, cls: "agents" },
      );
      return;
    }
    loadClaude(true);
    const popup = el("popup model-picker");
    popup.setAttribute("role", "dialog");
    popup.ariaLabel = title;
    const rail = group("picker-agents", t("Agent"));
    const modelCol = el("picker-column");
    const search = el("picker-head picker-search", ic(Search, 16), "label");
    const field = el("", "", "input");
    field.placeholder = t("Search models");
    field.ariaLabel = t("Search models");
    field.autocomplete = "off";
    search.append(field);
    const list = group("picker-rows", t("Model"));
    modelCol.append(search, list);
    const right = el("picker-column picker-reasoning");
    const levels = group("picker-rows", t("Reasoning effort"));
    right.append(el("picker-head", t("Reasoning")), levels);
    const footer = el("picker-footer");
    const speeds = group("picker-speeds", t("Response speed"));
    const access = el("picker-access", "", "span");
    const restore = btn(
      RotateCcw,
      t("Reset model settings"),
      () => {
        field.value = "";
        reset();
        field.focus();
      },
      "picker-restore",
    );
    const done = btn(
      null,
      t("Done"),
      () => {
        closeMenu();
        q.focus({ preventScroll: true });
      },
      "picker-done",
    );
    done.textContent = t("Done");
    footer.append(speeds, restore, done);
    popup.append(rail, modelCol, right, access, footer);
    function filter() {
      const query = field.value.trim().toLowerCase();
      const { m, level } = selected();
      const rows = models()
        .filter((x) => (x.name + " " + x.id).toLowerCase().includes(query))
        .map((x) =>
          option(x.name, x === m, () => {
            if (x.id !== m!.id)
              set({
                model: x.id,
                effort: x.efforts.includes(level!) ? level : x.effort,
                serviceTier: x.fast ? settings()?.serviceTier : undefined,
              });
            focusRow(levels);
          }),
        );
      if (rows.length && !rows.some((b) => b.tabIndex === 0)) rows[0].tabIndex = 0;
      list.replaceChildren(
        ...(rows.length
          ? rows
          : [
              el(
                "picker-empty",
                models().length ? t("No models found") : t("The model list is not available yet"),
              ),
            ]),
      );
    }
    field.oninput = filter;
    let previous: string | undefined, place: (() => void) | undefined;
    function fill() {
      const { m, level, fast } = selected();
      const codex = c.model === "Codex";
      const selectable = codex || claudeModels.length > 0;
      const signature = JSON.stringify([
        c.model,
        c.access,
        projectAccess(c),
        settings(),
        loading,
        failed,
        c.writer,
        c.nativeModel,
        c.nativeTier,
        level,
        connection.claude,
        models(),
      ]);
      if (signature === previous) return;
      previous = signature;
      const current = popup.contains(document.activeElement)
        ? document.activeElement!.closest<HTMLElement>('[role="radiogroup"]')
        : null;
      rail.replaceChildren(
        ...(["Codex", "Claude"] as const).map((agent) => {
          const name = agent === "Claude" ? "Claude Code" : agent;
          const b = option(
            name,
            agent === c.model,
            () => {
              if (agent !== c.model) {
                field.value = "";
                changeAgent(agent);
                if (agent === "Codex") field.focus();
              }
            },
            logo(agent),
          );
          b.disabled = agent !== c.model && (fixed() || (agent === "Claude" && !connection.claude));
          b.dataset.tip = !b.disabled
            ? name
            : fixed()
              ? t("{agent} · Only in a new chat", { agent: name })
              : t("{agent} · Not signed in", { agent: name });
          return b;
        }),
      );
      search.hidden = !selectable;
      right.hidden = !selectable;
      popup.classList.toggle("picker-simple", !selectable);
      restore.hidden = !settings();
      speeds.hidden = !selectable || !m?.fast;
      function modeField(project: boolean) {
        const field = el("access-field", "", "label");
        const caption = el("", project ? t("Project") : t("This chat"), "span");
        const select = document.createElement("select");
        select.ariaLabel = project ? t("Project access") : t("Access mode");
        if (!project) select.add(new Option(t("Same as project"), ""));
        for (const [value, label] of Object.entries(accessLabels))
          select.add(new Option(t(label), value));
        select.value = project ? projectAccess(c) : c.access || "";
        select.onchange = () => {
          setAccess(c, select.value, project);
          update();
        };
        field.append(caption, select);
        return field;
      }
      if (c.writer) access.replaceChildren(t("The open Codex chat sets the permissions"));
      else access.replaceChildren(modeField(true), modeField(false));
      if (selectable) {
        filter();
        levels.replaceChildren(
          ...(!codex && !m?.efforts.length
            ? [el("picker-empty", t("This model has no effort levels"))]
            : []),
          ...(m?.efforts || []).map((x, i) => {
            const icon =
              x === "persistent"
                ? ic(Loop, 15)
                : '<i class="level-bars" aria-hidden="true">' +
                  [0, 1, 2, 3, 4, 5]
                    .map((n) => (n <= i ? '<i class="on"></i>' : "<i></i>"))
                    .join("") +
                  "</i>";
            return option(
              effortNames[x] || x,
              x === level,
              () => {
                if (x !== level) set({ effort: x });
              },
              icon,
            );
          }),
        );
        const normal = option(
          t("Standard"),
          !fast,
          () => {
            if (fast)
              set({
                serviceTier:
                  !codex || m?.tier === "priority" || c.nativeTier === "priority"
                    ? "default"
                    : undefined,
              });
          },
          ic(Gauge, 14),
        );
        const priority = option(
          t("Fast"),
          fast,
          () => {
            if (!fast) set({ serviceTier: "priority" });
          },
          ic(Zap, 14),
        );
        priority.dataset.tip = t("Fast mode can use more of your limit");
        speeds.replaceChildren(normal, priority);
      } else {
        const last = c.models?.findLast((x) => x?.model);
        list.replaceChildren(
          el("picker-provider", logo("Claude") + "Claude Code"),
          el(
            "picker-empty",
            loading
              ? t("Loading models…")
              : failed
                ? t("The list is unavailable. Open the settings again.")
                : last
                  ? t("Last answer · {model}", { model: esc(displayModel(last.model)) })
                  : t("Settings from Claude Code"),
          ),
        );
      }
      place?.();
      if (current && current.isConnected && !current.hidden) focusRow(current);
    }
    fill();
    place = mountPopup(button, popup, {
      above: true,
      end: true,
      relativeTo: button.closest(".form")!,
    }) as (() => void) | undefined;
    if (!place) return;
    syncPanel = fill;
    popup.onkeydown = (e) => {
      // Safari moves between buttons with Option+Tab.
      if (e.key === "Tab" && !e.ctrlKey && !e.metaKey) {
        const stops = [...popup.querySelectorAll<HTMLElement>("input, select, button")].filter(
          (x) => x.tabIndex >= 0 && x.offsetParent && !x.matches(":disabled"),
        );
        // Past either end the focus returns to the button that opened the list.
        if (e.target === stops.at(e.shiftKey ? 0 : -1)) {
          e.preventDefault();
          closeMenu(true);
        }
        return;
      }
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key,
        target = e.target as HTMLElement;
      if (target === field) {
        if (k === "ArrowDown" || k === "ArrowUp" || k === "Enter") {
          e.preventDefault();
          if (k === "Enter") list.querySelector("button")?.click();
          else
            (k === "ArrowUp"
              ? list.querySelector<HTMLElement>("button:last-child")
              : list.querySelector("button")
            )?.focus();
        } else if (k === "ArrowRight" && field.selectionStart === field.value.length) {
          e.preventDefault();
          focusRow(levels);
        }
        return;
      }
      const parent = target.closest<HTMLElement>('[role="radiogroup"]');
      if (!parent) return;
      if (parent === levels && k === "ArrowLeft") {
        e.preventDefault();
        field.focus();
        return;
      }
      if (parent === list && k === "ArrowRight") {
        e.preventDefault();
        focusRow(levels);
        return;
      }
      const rows = [...parent.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      const i = rows.indexOf(target);
      const delta: Record<string, number> =
        parent === speeds ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
      if (!(k in delta)) return;
      e.preventDefault();
      rows[(i + delta[k] + rows.length) % rows.length]?.focus();
    };
    popup.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !popup.contains(e.relatedTarget as Node) && e.relatedTarget !== button)
        closeMenu();
    });
    if (!search.hidden) {
      field.focus({ preventScroll: true });
      list.querySelector("[aria-checked=true]")?.scrollIntoView({ block: "nearest" });
    } else focusRow(rail);
  }
  return {
    button,
    render,
    reset,
    dispose: () => {
      disposed = true;
      if (button.ariaExpanded === "true") closeMenu();
    },
  };
}
