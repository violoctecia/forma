import { t } from "../language.ts";
import { suggestions } from "../composer/suggestions.ts";
import { messageView, type FeedView } from "./message-view.ts";
import { taskIndicator } from "./task-indicator.ts";
import { MessageSquare } from "../ui/icons.ts";
import { el, esc, action } from "../ui/ui.ts";
import { perch } from "../sidebar/bird.ts";
import { get } from "../state.ts";
import { preview } from "./cards.ts";
import { mountQuoteAction } from "./selection.ts";
import { annotationView, answerText } from "./annotations.ts";
import { live } from "../sessions/query.ts";
import { subscribe, working } from "../sessions/chat-sync.ts";
import { promptHint } from "../composer/prompt-hint.ts";
import { backgroundOnly } from "./claude-handoff.ts";
import { composerForm, type ComposerHost } from "./composer-form.ts";
import { draftContext } from "./draft-context.ts";
import { feedScroll } from "./feed-scroll.ts";
import { findBar, type FindBar } from "./find.ts";
import { historyView } from "./history-view.ts";
import { turnActivity } from "./turn-activity.ts";
import type { Click } from "./reference-chip.ts";
import type { Reference } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

// The pane the chat is drawn in. The shortcuts find it by its id.
export type ChatElement = HTMLElement & {
  dictate?: (() => unknown) | null;
  find?: FindBar;
};
export interface ConversationHost extends ComposerHost {
  show: (id: string) => void;
}

export function conversation(c: Chat, root: ChatElement, { show, ...host }: ConversationHost) {
  root.id = "chat-" + c.id;
  const feed = el("feed"),
    wrap = el("wrap"),
    form = el("form");
  const bar = el("bar"),
    tokens = el("tokens"),
    q = el("", "", "textarea");
  q.id = "q" + c.id;
  q.rows = 1;
  q.value = c.draft || "";
  q.setAttribute("aria-label", t("Message · {title}", { title: c.title }));
  root.append(feed, wrap);
  wrap.append(form);
  form.append(tokens, q, bar);
  const tasks = taskIndicator(root, form);
  wrap.append(tasks.node);
  const status = el("sync-state");
  status.setAttribute("role", "status");
  form.insertBefore(status, q);
  const prediction = promptHint(c, q);
  const annotations = annotationView(root, feed, q, (ref, focus) => context.add(ref, focus));
  const scroll = feedScroll(c, feed);
  wrap.prepend(scroll.jump);
  function onOpen(ref: Reference): Click | undefined {
    if (ref.kind === "quote") return () => annotations.focus(ref);
    if (ref.kind === "art") return () => preview(ref.index!, context.add);
    if (ref.kind === "chat" && get(ref.id)) return () => show(ref.id!);
  }
  const context = draftContext(c, {
    tokens,
    q,
    annotations,
    open: onOpen,
    changed() {
      composer.update();
      host.highlight();
    },
  });
  const view: FeedView = { chat: c, feed, rendered: [], scroll };
  const messages = messageView(view, {
    open: onOpen,
    focusQuote: annotations.focus,
    addContext: context.add,
  });
  if (c.q) {
    messages.user(c.q);
    messages.reply(c.a!, true, c.answerInfo);
  }
  const activity = turnActivity(c, feed, tasks);
  const renderHistory = historyView(view, messages, activity.update);
  renderHistory();
  if (!feed.children.length) {
    const blank = el(
      "welcome",
      "<h2>" + t("Where should we start?") + "</h2><div>" + esc(c.project) + "</div>",
    );
    if (c.project === t("Origami")) {
      const birdSpot = el("perch");
      perch(birdSpot);
      blank.prepend(birdSpot);
    }
    const start = action(MessageSquare, t("Reference another chat"), (e) =>
      context.pickChat(e.currentTarget as HTMLElement),
    );
    blank.append(start);
    feed.append(blank);
  }
  const hints = live ? suggestions(c, root, q) : null;
  const composer = composerForm(
    view,
    { form, bar, q, status, tasks, hints, prediction, context, renderHistory },
    host,
  );
  root.dictate = composer.dictate;
  const find = (root.find = findBar(root, feed, scroll));
  const unsubscribe = subscribe(c, (change) => {
    if (change === "restore") {
      q.value = c.draft || "";
      composer.fit();
      context.render();
      return;
    }
    if (change === "reveal") return scroll.showWanted();
    composer.update();

    if (change === "history") {
      renderHistory();
      if (c.context?.length) annotations.mark(c.context.filter((r) => r.kind === "quote"));
      return;
    }
    activity.update();
    if (change === "state") return;
    const current = feed.querySelector<HTMLElement>(".streaming");
    if (!current) return;
    const value = c.history!.at(-1);
    const stick = scroll.pinned || scroll.atEnd();
    const index = c.history!.length / 2 - 1;
    if (working(c) && !backgroundOnly(c))
      answerText(
        current.querySelector<HTMLElement>(".text")!,
        value || "",
        c.sent![index],
        annotations.focus,
        true,
      );
    else {
      messages.reply(value!, false, c.models!.at(-1), index, current);
    }
    if (stick) feed.scrollTop = feed.scrollHeight;
    scroll.update();
  });
  composer.update();
  context.render();
  const quote = mountQuoteAction(root, feed, annotations.edit);
  let wasWidth = 0,
    wasHeight = 0,
    lastGap: number | undefined,
    lastHeight: number | undefined,
    lastFeedWidth: number | undefined;
  const observer = new ResizeObserver((entries) => {
    if (!root.isConnected || !root.clientWidth) return;
    // Share the timeline's usable width, including fractional pixels after
    // Dockview resizing and excluding both native scrollbar gutters.
    for (const entry of entries) {
      if (entry.target === feed && lastFeedWidth !== entry.contentRect.width) {
        lastFeedWidth = entry.contentRect.width;
        wrap.style.setProperty("--feed-width", lastFeedWidth + "px");
      }
      if (entry.target === tasks.node) {
        const height = entry.borderBoxSize?.[0]?.blockSize ?? tasks.node.offsetHeight;
        feed.style.setProperty("--tasks-height", height + "px");
      }
      if (entry.target === wrap) {
        const height = entry.borderBoxSize?.[0]?.blockSize ?? wrap.offsetHeight;
        if (height !== lastHeight) {
          lastHeight = height;
          feed.style.setProperty("--composer-height", height + "px");
        }
      }
    }
    hints?.place();
    quote.reposition();
    annotations.reposition();
    if (root.clientWidth !== wasWidth) {
      wasWidth = root.clientWidth;
      composer.fit();
    }
    if (root.clientHeight !== wasHeight) {
      wasHeight = root.clientHeight;
      // 2.6% of the pane. See the note on .user in chat.css.
      const gap = wasHeight <= 550 ? 15 : Math.min(22, Math.round(wasHeight * 0.026));
      if (gap !== lastGap) feed.style.setProperty("--message-gap", (lastGap = gap) + "px");
    }
    scroll.restore();
    if (scroll.pinned && !feed.contains(window.getSelection()?.anchorNode as Node | null))
      feed.scrollTop = feed.scrollHeight;
    scroll.update();
  });
  view.observer = observer;
  observer.observe(root);
  observer.observe(feed);
  observer.observe(wrap, { box: "border-box" });
  observer.observe(tasks.node, { box: "border-box" });
  observer.observe(activity.line);
  observer.observe(activity.steps);
  // Late math, images and diagrams can change the answer height.
  for (const article of feed.querySelectorAll(".answer")) observer.observe(article);
  feed.addEventListener("md-highlight", () => {
    const quotes = c.context?.filter((ref) => ref.kind === "quote");
    if (quotes?.length) annotations.mark(quotes);
  });
  return () => {
    scroll.remember();
    hints?.dispose();
    composer.dispose();
    tasks.dispose();
    activity.dispose();
    quote.dispose();
    annotations.dispose();
    find.dispose();
    unsubscribe();
    prediction.dispose();
    observer.disconnect();
  };
}
