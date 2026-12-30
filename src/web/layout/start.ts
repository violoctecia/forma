import { t } from "../language.ts";
import { search } from "../search/search-dialog.ts";
import { catalogRead } from "../sessions/catalog.ts";
import { connection } from "../sessions/connection.ts";
import { live } from "../sessions/query.ts";
import { create, openProject } from "../sidebar/chat-actions.ts";
import { projectArchived, projects } from "../state.ts";
import { FolderPlus, LayoutGrid, Plus, Search } from "../ui/icons.ts";
import { $, action, el, esc } from "../ui/ui.ts";
import { reset } from "./dock.ts";

// What the window shows while no chat is open.
let shown: string | undefined;
export function renderStart() {
  const some = projects.some((p) => !projectArchived(p));
  // Until the server answers, nobody knows whether this is a new person.
  const signedOut = connection.accounts && !connection.claude && !connection.codex;
  const state = some ? "chats" : catalogRead() ? (signedOut ? "signed out" : "new") : "waiting";
  if (state === shown) return;
  shown = state;
  const text = (words: string) => el("empty-text", esc(words), "p");
  $("#empty").replaceChildren(
    ...(state === "waiting"
      ? []
      : state === "chats"
        ? [
            el("empty-title", t("Open a chat"), "h2"),
            action(Search, t("Find a chat"), search, "⌘ K"),
            action(Plus, t("Open a new chat"), () => create(), "⌥ N"),
            ...(live
              ? []
              : [action(LayoutGrid, t("Restore the default layout"), () => reset(true))]),
          ]
        : [
            el("empty-title", t("Start with a project"), "h2"),
            text(t("Choose a folder with your code. Claude Code and Codex will work in it.")),
            ...(state === "signed out"
              ? [text(t("First sign in to one of them: run claude or codex in the terminal."))]
              : []),
            action(FolderPlus, t("Choose a folder"), openProject, "", "empty-main"),
          ]),
  );
}
