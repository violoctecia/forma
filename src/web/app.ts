import { t } from "./language.ts";
import { subscriptionUsage } from "./usage/subscription-usage.ts";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./sidebar/sidebar.css";
import "./voice/voice.css";
import { mountAppearance } from "./settings/appearance.ts";
import { keepPage } from "./settings/page-copy.ts";
import { settingsButton } from "./settings/settings.ts";
import { LayoutGrid, PanelLeft, Plus, Search, SquarePen } from "./ui/icons.ts";
import { $, action, closeMenu, el, ic } from "./ui/ui.ts";
import { save, st } from "./state.ts";
import { mountDock, reset, restoreLayout, show } from "./layout/dock.ts";
import { mountWindowBar } from "./layout/window-bar.ts";
import { mountShortcuts } from "./layout/shortcuts.ts";
import { search } from "./search/search-dialog.ts";
import { onCatalog } from "./sessions/catalog.ts";
import { live } from "./sessions/query.ts";
import { showStatus } from "./chat/connect.ts";
import {
  archive,
  archiveProject,
  create,
  openProject,
  pin,
  rename,
} from "./sidebar/chat-actions.ts";
import { compact, highlight, mountChatList, renderNav, syncProjects } from "./sidebar/chat-list.ts";
import { mountSidebar } from "./sidebar/sidebar.ts";

mountAppearance(st.light);
mountWindowBar();
const usage = subscriptionUsage();
$("#hide").innerHTML = ic(PanelLeft, 17);
const toggleSidebar = mountSidebar(st, save, (compact) => {
  closeMenu();
  usage.setCompact(compact);
  for (const b of document.querySelectorAll<HTMLButtonElement>(".shortcuts button")) {
    if (compact) b.dataset.tip = b.ariaLabel!;
    else delete b.dataset.tip;
  }
  syncProjects(compact);
});
mountChatList({ create, pin, archive, archiveProject, openProject });
$(".shortcuts").append(
  action(SquarePen, t("New chat"), () => create(), "⌥ N"),
  action(Search, t("Search"), search, "⌘ K"),
);
for (const b of document.querySelectorAll<HTMLButtonElement>(".shortcuts button")) {
  b.dataset.key = b.querySelector("kbd")!.textContent;
  if (compact()) b.dataset.tip = b.ariaLabel!;
}
mountDock({ highlight, rename, renderNav });
$("#empty").append(
  el("empty-title", t("Open a chat"), "h2"),
  action(Search, t("Find a chat"), search, "⌘ K"),
  action(Plus, t("Open a new chat"), () => create(), "⌥ N"),
  action(LayoutGrid, t("Restore the default layout"), () => reset(true)),
);
restoreLayout();
keepPage();

let targetHandled = false;
function openLinkedSession() {
  const requested = location.hash.match(/^#chat=((?:codex|claude)-[a-f0-9-]{36})$/i)?.[1];
  const chat = st.chats.find((c) => c.session === requested && requested && !c.missing);
  if (!chat || targetHandled) return;
  targetHandled = true;
  st.closed[chat.project] = false;
  show(chat.id);
  renderNav();
  $("nav")
    .querySelector('[data-id="' + chat.id + '"]')
    ?.scrollIntoView({ block: "nearest" });
}
onCatalog(() => {
  renderNav();
  openLinkedSession();
});
window.addEventListener("hashchange", () => {
  targetHandled = false;
  openLinkedSession();
});

function bottom() {
  $("footer").replaceChildren(
    usage.controls,
    usage.popup,
    settingsButton(),
    el("status", live ? t("Connecting…") : t("Local demo")),
  );
  showStatus();
}
renderNav();
if (live) openLinkedSession();
bottom();
highlight();
mountShortcuts(toggleSidebar);
