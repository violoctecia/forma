import { locale, t } from "../language.ts";
import { showPictures } from "../markdown/pictures.ts";
import { modelLabel } from "../composer/model-label.ts";
import { workHistory, timeline } from "./work-history.ts";
import { Check, Copy } from "../ui/icons.ts";
import { el, esc, ic, btn, copyText } from "../ui/ui.ts";
import { chart, gallery, preview } from "./cards.ts";
import { answerText, plainAnswer } from "./annotations.ts";
import { live } from "../sessions/query.ts";
import { referenceChip, type Click } from "./reference-chip.ts";
import type { FeedScroll } from "./feed-scroll.ts";
import type { Agent, Reference } from "../../shared/types.ts";
import type { Chat, TurnInfo, UserInfo } from "../types.ts";

// One question or answer on the page, with the steps drawn above it.
export interface Rendered {
  key: string;
  node?: HTMLElement;
  before?: HTMLElement;
}
// What the parts of one conversation share.
export interface FeedView {
  chat: Chat;
  feed: HTMLElement;
  rendered: Rendered[];
  scroll: FeedScroll;
  // Answers drawn before it exists are observed when it is created.
  observer?: ResizeObserver;
}
interface MessageActions {
  open: (ref: Reference) => Click | undefined;
  focusQuote: (ref: Reference) => void;
  addContext: (ref: Reference) => void;
}

const clock = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
const fullDate = new Intl.DateTimeFormat(locale, {
  dateStyle: "long",
  timeStyle: "medium",
});

// A demo reply is saved in the language it was written in.
const demoReply =
  /^(?:Демо · Сообщение осталось в этом чате\.|Demo · The message stayed in this chat\.)/;

export type MessageView = ReturnType<typeof messageView>;
export function messageView(view: FeedView, { open, focusQuote, addContext }: MessageActions) {
  const { chat: c, feed, rendered, scroll } = view;
  function user(s: string, refs: Reference[] = [], info?: UserInfo) {
    const block = el("user");
    if (info?.id) block.dataset.messageId = info.id;
    if (refs.length) {
      const row = el("sent-context");
      let number = 0;
      for (const ref of refs)
        row.append(referenceChip(ref, open(ref), null, ref.kind === "quote" ? ++number : 0));
      block.append(row);
    }
    if (s) block.append(el("question", esc(s)));
    else block.classList.add("comments-only");
    if (refs.some((r) => r.kind === "image")) {
      block.classList.add("with-images");
      if (info?.time && Number.isFinite(Date.parse(info.time))) {
        const date = new Date(info.time);
        const time = el("image-time", clock.format(date), "time");
        time.dateTime = date.toISOString();
        time.dataset.tip = fullDate.format(date);
        block.append(time);
      }
    }
    feed.append(block);
    return block;
  }
  function reply(
    s: string,
    first: boolean,
    // Earlier history entries only recorded the agent name.
    saved?: TurnInfo | Agent | null,
    index?: number,
    existing?: HTMLElement,
  ) {
    const info = typeof saved === "string" ? undefined : saved;
    if (info?.workOnly) {
      const steps = timeline(c.session);
      steps.update(info.work!.steps);
      if (existing) {
        view.observer?.unobserve(existing);
        existing.replaceWith(steps);
        const entry = rendered[index! * 2 + 1];
        if (entry) entry.node = steps;
      } else feed.append(steps);
      return;
    }
    const a = existing || el("answer");
    if (!existing) {
      feed.append(a);
      view.observer?.observe(a);
    }
    a.classList.remove("streaming");
    a.classList.toggle("progress", !!info?.progress);
    const isNotice = !first && typeof saved !== "object" && demoReply.test(s);
    if (isNotice) {
      a.classList.add("receipt");
      a.append(el("text", ic(Check, 14) + t("Demo · Saved on this device")));
      return;
    }
    const agent = typeof saved === "string" ? saved : saved?.agent;
    a.setAttribute("role", "article");
    a.ariaLabel = agent ? t("Answer from {agent}", { agent }) : t("Assistant answer");
    const local = c.id + "-" + (first ? "sample" : index);
    a.dataset.messageId = info?.messageId || "local-message-" + local;
    a.dataset.turnId = info?.turnId || "local-turn-" + local;
    const prose = existing?.querySelector<HTMLElement>(".text") || el("text");
    answerText(prose, s || "", first ? [] : c.sent?.[index!], focusQuote, info?.pending);
    if (!existing) a.append(prose);
    if (info?.pending) {
      a.classList.add("streaming");
      return;
    }
    if (c.session) showPictures(prose, c.session);
    if ((info?.work?.steps?.length || info?.work?.output) && !info.progress)
      a.prepend(
        workHistory(
          info.work,
          () => {
            scroll.pinned = false;
          },
          c.session,
        ),
      );
    if (info?.error) {
      a.append(el("turn-error", esc(info.error)));
      if (!s) return;
    }
    if (first && c.id === "brand") {
      const recommendation = el(
        "text",
        t(
          "I'd go with {option}. The wing fold looks like a paper plane. The silhouette stays readable on a dark background.",
          { option: '<button class="inline-art">' + t("option 02") + "</button>" },
        ),
      );
      recommendation.querySelector("button")!.onclick = () => preview(1, addContext);
      a.append(gallery(addContext), recommendation);
    }
    if (first && c.id === "visits") {
      a.append(
        chart(),
        el(
          "text",
          t("The peak was on Sunday: <b>2,320 visits</b>. Monday had the fewest visits: 1,210."),
        ),
      );
    }
    // Copy the original Markdown. Keep UI chrome out of the clipboard.
    const content = () =>
      first
        ? Array.from(a.querySelectorAll<HTMLElement>(".text"), (n) => n.innerText).join("\n\n")
        : plainAnswer(s);
    const tools = el("tools");
    tools.append(
      btn(Copy, t("Copy answer"), (e) => copyText(e.currentTarget as HTMLElement, content())),
    );
    if (info?.model) {
      const meta = modelLabel(agent || c.model, info.model, info.effort);
      meta.classList.add("answer-meta");
      meta.setAttribute("role", "note");
      meta.ariaLabel = meta.dataset.tip = info.effort
        ? t("{model}. Reasoning effort: {effort}", {
            model: info.model,
            effort: info.effort.toLowerCase(),
          })
        : info.model;
      tools.append(meta);
    }
    if (info?.receivedAt && !info.progress) {
      const date = new Date(info.receivedAt);
      if (Number.isFinite(date.getTime())) {
        const time = el("answer-time", "", "time");
        time.dateTime = date.toISOString();
        time.textContent = clock.format(date);
        time.ariaLabel = time.dataset.tip = fullDate.format(date);
        tools.append(time);
      }
    }
    if (first && live) tools.append(el("sample-label", t("Example"), "span"));
    a.append(tools);
  }
  return { user, reply };
}
