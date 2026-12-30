import { t } from "../language.ts";
import { Folder, FolderPlus } from "../ui/icons.ts";
import { action, btn, dlg, el, esc, ic, modal } from "../ui/ui.ts";
import { addFolder } from "./archive.ts";
import { query } from "../sessions/query.ts";
import type { FolderView } from "../../shared/types.ts";

// Up and Down choose, Enter opens. Shared by the chat search and this dialog.
export function pickList(input: HTMLInputElement, list: HTMLElement) {
  let idx = 0;
  function select(i: number, scroll = false) {
    if (!list.children.length) return input.removeAttribute("aria-activedescendant");
    idx = (i + list.children.length) % list.children.length;
    Array.from(list.children).forEach((ch, n) =>
      ch.setAttribute("aria-selected", String(n === idx)),
    );
    if (scroll) list.children[idx].scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", list.children[idx].id);
  }
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      (list.children[idx] as HTMLElement)?.click();
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      select(idx + (e.key === "ArrowDown" ? 1 : -1), true);
    }
  };
  return {
    select,
    add(item: HTMLElement) {
      const index = list.children.length;
      item.setAttribute("role", "option");
      item.id = "result" + index;
      item.onmousemove = () => {
        if (idx !== index) select(index);
      };
      list.append(item);
    },
  };
}

// Choose a folder, or make one, and open it as a project.
export function pickProject(projectKey: string | undefined, open: (project: string) => void) {
  modal(t("Open project"), "search folders");
  const way = el("folder-way");
  way.setAttribute("aria-label", t("Where to look"));
  const input = document.createElement("input");
  input.placeholder = t("Find a folder or name a new one");
  input.ariaLabel = input.placeholder;
  const field = el("search-field", ic(Folder, 18));
  field.append(input);
  const list = el("results");
  list.setAttribute("role", "listbox");
  const error = el("folder-error");
  error.setAttribute("role", "alert");
  const use = btn(null, t("Open"), null, "primary");
  delete use.dataset.tip;
  const foot = el("folder-foot", "<span>" + t("The chat will work in this folder") + "</span>");
  foot.append(use);
  dlg.append(way, field, list, error, foot);
  const picker = pickList(input, list);
  let here: FolderView | undefined,
    version = 0,
    busy = false;

  async function go(path?: string) {
    const turn = ++version;
    error.textContent = "";
    try {
      const next = await query({
        action: "folders",
        ...(path === undefined ? { projectKey } : { path }),
      });
      if (turn !== version || !input.isConnected) return;
      here = next;
      input.value = "";
      show();
    } catch (e) {
      if (turn === version) error.textContent = (e as Error).message;
    }
    if (input.isConnected) input.focus();
  }
  async function finish(name?: string) {
    if (busy || !here) return;
    busy = use.disabled = true;
    error.textContent = "";
    try {
      const project = await addFolder(here.path, name);
      if (input.isConnected) dlg.close();
      open(project);
    } catch (e) {
      error.textContent = (e as Error).message;
    } finally {
      busy = use.disabled = false;
    }
  }
  const inside = (name: string) => here!.path.replace(/\/$/, "") + "/" + name;
  function show() {
    const current = here!.up.at(-1)!;
    way.replaceChildren(
      ...here!.up.flatMap((step, i) => {
        const b = btn(null, step.name, () => go(step.path));
        delete b.dataset.tip;
        b.textContent = step.name;
        if (step === current) b.setAttribute("aria-current", "true");
        return i ? [el("", "/", "span"), b] : [b];
      }),
    );
    way.scrollLeft = way.scrollWidth;
    const text = input.value.trim(),
      term = text.toLocaleLowerCase();
    list.replaceChildren();
    if (/^[~/]/.test(text)) {
      picker.add(action(Folder, t("Go to {path}", { path: text }), () => go(text)));
    } else {
      for (const name of here!.names)
        if (name.toLocaleLowerCase().includes(term))
          picker.add(action(Folder, name, () => go(inside(name))));
      if (text && !here!.names.some((name) => name.toLocaleLowerCase() === term))
        picker.add(
          action(FolderPlus, t("Create folder “{name}”", { name: text }), () => finish(text)),
        );
    }
    // A new name with nothing alike in the list can only mean a new folder.
    const fresh =
      text &&
      !/^[~/]/.test(text) &&
      list.children.length === 1 &&
      !here!.names.some((name) => name.toLocaleLowerCase().includes(term));
    use.textContent = fresh
      ? t("Create “{name}”", { name: text })
      : t("Open “{name}”", { name: current.name });
    use.ariaLabel = use.textContent;
    use.onclick = () => finish(fresh ? text : undefined);
    if (!list.children.length) list.innerHTML = esc(t("No other folders inside"));
    else picker.select(0);
  }
  input.oninput = () => {
    if (here) show();
  };
  dlg.onkeydown = (e) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    void finish();
  };
  void go();
}
