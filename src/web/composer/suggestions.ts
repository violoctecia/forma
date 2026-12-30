import { t } from "../language.ts";
import { FileText, Folder, Slash, Sparkles } from "../ui/icons.ts";
import { el, ic, note } from "../ui/ui.ts";
import { query } from "../sessions/query.ts";
import { working } from "../sessions/chat-sync.ts";
import { limitPeriod } from "../usage/subscription-data.ts";
import { accessMode } from "./access.ts";
import type { Suggestion } from "../../shared/types.ts";
import type { Chat } from "../types.ts";
import "./suggestions.css";

type Row = Suggestion & { disabled?: boolean };
// What the person is typing after @, $ or /.
interface Token {
  kind: string;
  term: string;
  start: number;
  end: number;
}

const commands = [
  { name: "compact", description: t("Compact the context of this chat") },
  { name: "review", description: t("Review uncommitted changes in the project") },
  { name: "usage", description: t("Show Codex subscription limits") },
];

function trigger(q: HTMLTextAreaElement): Token | undefined {
  if (q.value.startsWith("!")) return;
  if (q.selectionStart !== q.selectionEnd) return;
  const end = q.selectionStart;
  const before = q.value.slice(0, end);
  const match = /(?:^|\s)([@$/])([^\s]*)$/u.exec(before);
  if (!match) return;
  const [, kind, term] = match,
    start = end - term.length - 1;
  if (kind === "/" && (before.slice(0, start).trim() || term.includes("/"))) return;
  if (kind === "$" && /^\d/.test(term)) return;
  if (term.length > 256) return;
  return { kind, term, start, end };
}
function blocked(c: Chat, name: string) {
  return (name === "compact" && !c.session) || c.writer || working(c) || c.busy;
}
export function localCommand(c: Chat, q: HTMLTextAreaElement, reset: () => void) {
  if (c.model !== "Codex") return false;
  const text = q.value.trim();
  if (!commands.some((x) => text === "/" + x.name)) return false;
  if (c.context?.length) {
    note(t("Send the command without attachments or quotes."), false);
    return true;
  }
  if (text !== "/usage") {
    if (!blocked(c, text.slice(1))) return false;
    note(
      c.session
        ? t("The command is available when the chat is idle in Forma.")
        : t("Open an existing Codex chat."),
      false,
    );
    return true;
  }
  q.value = "";
  reset();
  query({ action: "usage" })
    .then(({ limits }) => {
      const rows = limits?.map(
        (x) =>
          limitPeriod(x.minutes) +
          " — " +
          t("{percent}% left", { percent: Math.max(0, 100 - x.used) }),
      );
      note(rows?.length ? rows.join(" · ") : t("Codex did not report any limits"));
    })
    .catch(() => note(t("Could not get the Codex limits"), false));
  return true;
}

export function suggestions(c: Chat, root: HTMLElement, q: HTMLTextAreaElement) {
  const pop = el("suggestions");
  pop.id = q.id + "-suggestions";
  pop.setAttribute("role", "listbox");
  pop.ariaLabel = t("Suggestions");
  q.setAttribute("aria-autocomplete", "list");
  q.setAttribute("aria-controls", pop.id);
  let timer: ReturnType<typeof setTimeout> | undefined,
    revision = 0,
    rows: Row[] = [],
    index = -1,
    token: Token | undefined,
    key: string | undefined,
    catalog: Row[] | undefined;
  const controller = new AbortController();
  const { signal } = controller;
  function close() {
    revision++;
    clearTimeout(timer);
    token = key = catalog = undefined;
    rows = [];
    index = -1;
    pop.remove();
    q.removeAttribute("aria-activedescendant");
  }
  function place() {
    if (!pop.isConnected) return;
    const r = root.getBoundingClientRect(),
      b = q.closest(".form")!.getBoundingClientRect();
    const space = b.top - r.top - 12;
    pop.style.left = Math.round(b.left - r.left) + "px";
    pop.style.bottom = Math.round(r.bottom - b.top + 6) + "px";
    pop.style.maxHeight = Math.max(46, Math.min(300, space)) + "px";
    pop.style.width = Math.min(438, b.width) + "px";
  }
  function select(i: number) {
    if (index >= 0) pop.children[index]?.setAttribute("aria-selected", "false");
    index = i;
    const row = pop.children[i] as HTMLElement | undefined;
    if (!row) return;
    row.setAttribute("aria-selected", "true");
    q.setAttribute("aria-activedescendant", row.id);
    if (row.offsetTop < pop.scrollTop) pop.scrollTop = row.offsetTop;
    if (row.offsetTop + row.offsetHeight > pop.scrollTop + pop.clientHeight)
      pop.scrollTop = row.offsetTop + row.offsetHeight - pop.clientHeight;
  }
  function choose(i: number) {
    const item = rows[i],
      here = trigger(q);
    if (item?.disabled) return;
    if (
      !item ||
      !here ||
      here.start !== token!.start ||
      here.term !== token!.term ||
      here.kind !== token!.kind
    )
      return close();
    const { kind, start, end } = here;
    let value = kind + item.name;
    if (kind === "@") {
      const path = item.name + (item.folder ? "/" : "");
      value = "@" + (/\s/.test(path) ? '"' + path + '"' : path);
    }
    const gap = /^\s/.test(q.value.slice(end)) ? "" : " ";
    if (kind === "$" && c.model === "Claude") {
      const prefix = q.value.slice(0, start);
      q.setRangeText("/" + item.name + " " + prefix, 0, end, "end");
    } else q.setRangeText(value + gap, start, end, "end");
    close();
    q.dispatchEvent(new Event("input", { bubbles: true }));
    q.focus({ preventScroll: true });
  }
  function render(items: Row[], message?: string) {
    const { kind, term } = token!;
    const needle = term.toLowerCase();
    const rank = (x: Row) => (x.name.toLowerCase().startsWith(needle) ? 0 : 1);
    rows =
      kind === "@"
        ? items
        : items
            .filter((x) => [x.name, x.description].some((v) => v?.toLowerCase().includes(needle)))
            .sort((a, b) => rank(a) - rank(b));
    index = -1;
    q.removeAttribute("aria-activedescendant");
    pop.replaceChildren();
    pop.scrollTop = 0;
    if (!rows.length) pop.append(el("suggest-empty", message || t("Nothing found")));
    rows.forEach((item, i) => {
      const icon =
        kind === "@" ? (item.folder ? Folder : FileText) : kind === "$" ? Sparkles : Slash;
      const row = el("suggest-row", ic(icon, 16));
      row.id = pop.id + "-" + i;
      row.setAttribute("role", "option");
      if (item.disabled) row.setAttribute("aria-disabled", "true");
      row.setAttribute("aria-selected", "false");
      const main = el("suggest-name", "", "span"),
        detail = el("suggest-detail", "", "span");
      const path = item.name.split("/");
      main.textContent = kind === "@" ? path.pop()! : kind + item.name;
      detail.textContent =
        kind === "@" ? path.join("/") : item.description || item.argumentHint || "";
      row.dataset.tip = [main.textContent, detail.textContent].filter(Boolean).join(" · ");
      row.append(main, detail);
      row.onpointermove = () => {
        if (!item.disabled && i !== index) select(i);
      };
      row.onclick = () => choose(i);
      pop.append(row);
    });
    if (!pop.isConnected) root.append(pop);
    place();
    if (rows.length) select(rows.findIndex((x) => !x.disabled));
  }
  function update() {
    const here = trigger(q);
    if (!here || document.activeElement !== q) return close();
    const { kind, term } = here;
    const place = { session: c.session, projectKey: c.projectKey };
    const next = JSON.stringify([c.model, place, accessMode(c), kind, kind === "@" ? term : ""]);
    token = here;
    if (next === key) {
      if (catalog) render(catalog);
      return;
    }
    clearTimeout(timer);
    const version = ++revision;
    key = next;
    catalog = undefined;
    if (kind === "/" && c.model === "Codex") {
      catalog = commands.map((x) =>
        x.name !== "usage" && blocked(c, x.name)
          ? {
              ...x,
              disabled: true,
              description: !c.session
                ? t("In an existing chat")
                : t("When the chat is idle in Forma"),
            }
          : x,
      );
      return render(catalog);
    }
    render([], t("Searching…"));
    timer = setTimeout(
      async () => {
        try {
          const result = await query({
            action: "suggest",
            kind,
            term,
            agent: c.model,
            ...place,
            mode: accessMode(c),
          });
          if (version !== revision) return;
          catalog = result.items || [];
          render(catalog!);
        } catch {
          if (version === revision) render([], t("Suggestions are temporarily unavailable"));
        }
      },
      kind === "@" ? 100 : 30,
    );
  }
  pop.onmousedown = (e) => e.preventDefault();
  q.addEventListener(
    "input",
    (e) => {
      if (!e.isComposing) update();
    },
    { signal },
  );
  q.addEventListener("blur", close, { signal });
  q.addEventListener("click", update, { signal });
  q.addEventListener("compositionend", update, { signal });
  q.addEventListener(
    "keyup",
    (e) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) update();
    },
    { signal },
  );
  function keydown(e: KeyboardEvent) {
    if (!pop.isConnected || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
    if (e.key === "Escape") close();
    else if (["ArrowDown", "ArrowUp"].includes(e.key) && index >= 0) {
      let i = index;
      do {
        i = (i + (e.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length;
      } while (rows[i].disabled);
      select(i);
    } else if (["Tab", "Enter"].includes(e.key) && index >= 0) choose(index);
    else if (e.key === "Enter" && !catalog) {
      e.preventDefault();
      return true;
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    close,
    place,
    keydown,
    dispose() {
      close();
      controller.abort();
    },
  };
}
