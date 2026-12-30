import { matchesAll, searchWords } from "../../shared/search-text.ts";
import type { SearchHit } from "../../shared/types.ts";
import { reveal } from "../chat/feed-scroll.ts";
import { focusChat, show } from "../layout/dock.ts";
import { live } from "../sessions/query.ts";
import { restore, restoreProject } from "../sidebar/chat-actions.ts";
import { pickList } from "../sidebar/project-picker.ts";
import { chatArchived, projectArchived, projects, st } from "../state.ts";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  CornerDownLeft,
  Search,
} from "../ui/icons.ts";
import { action, btn, dlg, el, ic, logo, modal } from "../ui/ui.ts";
import { localHit, marked, searchIndex } from "./search-hits.ts";

export function search() {
  modal("Поиск чатов", "search");
  const input = document.createElement("input");
  input.placeholder = "Найти чат или сообщение";
  input.ariaLabel = "Найти чат или сообщение";
  const wrap = el("search-field", ic(Search, 19));
  wrap.append(input);
  let archived = false;
  if (st.archived.length || st.archivedProjects.length) {
    const toggle = btn(
      Archive,
      "Архив",
      () => {
        archived = !archived;
        toggle.setAttribute("aria-pressed", String(archived));
        input.placeholder = archived ? "Найти в архиве" : "Найти чат или сообщение";
        help.querySelector("span:last-of-type")!.textContent = archived
          ? "Вернуть и открыть"
          : "Открыть";
        results();
        input.focus();
      },
      "archive-toggle",
    );
    toggle.setAttribute("aria-pressed", "false");
    wrap.append(toggle);
  }
  const list = el("results");
  list.setAttribute("role", "listbox");
  const picker = pickList(input, list);
  const help = el(
    "search-help",
    ic(ArrowUp, 13) +
      ic(ArrowDown, 13) +
      "<span>Выбрать</span>" +
      ic(CornerDownLeft, 14) +
      "<span>Открыть</span><kbd>Esc</kbd>Закрыть",
  );
  dlg.append(wrap, list, help);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let matches = new Map<string, SearchHit>();
  function results() {
    const words = searchWords(input.value);
    list.replaceChildren();
    if (archived)
      for (const p of projects) {
        if (!projectArchived(p) || !matchesAll(p, words)) continue;
        const item = action(
          ArchiveRestore,
          p,
          () => {
            dlg.close();
            restoreProject(p);
          },
          "Проект",
        );
        picker.add(item);
      }
    for (const c of st.chats) {
      const away = projectArchived(c.project);
      if (c.missing || archived !== (away || chatArchived(c))) continue;
      // The project stands for its chats until something is typed.
      if (away && !words.length) continue;
      const named = matchesAll(c.title + " " + c.project, words);
      const hit = named ? null : matches.get(c.session!) || localHit(c, words);
      if (!named && !hit) continue;
      const item = action(
        null,
        c.title,
        () => {
          dlg.close();
          if (archived) restore(c);
          show(c.id);
          focusChat(c.id);
          if (hit?.message) reveal(c, hit.message);
        },
        c.project,
      );
      item.insertAdjacentHTML("afterbegin", archived ? ic(ArchiveRestore) : logo(c.model));
      if (hit)
        item.querySelector("span")!.append(el("excerpt", marked(hit.snippet, words), "small"));
      picker.add(item);
    }
    if (!list.children.length) {
      list.textContent = "По этому запросу ничего не нашли";
      input.removeAttribute("aria-activedescendant");
    } else picker.select(0, true);
  }
  input.oninput = () => {
    clearTimeout(timer);
    matches = new Map();
    results();
    const term = searchWords(input.value).join(" ");
    if (live && term)
      timer = setTimeout(async () => {
        const hits = await searchIndex(term).catch(() => new Map<string, SearchHit>());
        if (!input.isConnected || searchWords(input.value).join(" ") !== term) return;
        matches = hits;
        results();
      }, 200);
  };
  (input.oninput as () => void)();
  input.focus();
}
