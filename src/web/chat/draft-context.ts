// What is attached to the message being written.
import { logo, menu, note } from "../ui/ui.ts";
import { st, save } from "../state.ts";
import { sameQuote, type annotationView } from "./annotations.ts";
import { releaseImages } from "../composer/attachments.ts";
import { referenceChip, type Click } from "./reference-chip.ts";
import type { Reference } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

interface DraftParts {
  tokens: HTMLElement;
  q: HTMLTextAreaElement;
  annotations: ReturnType<typeof annotationView>;
  open: (ref: Reference) => Click | undefined;
  changed: () => void;
}
export type DraftContext = ReturnType<typeof draftContext>;
export function draftContext(c: Chat, { tokens, q, annotations, open, changed }: DraftParts) {
  let placeholder = "Ответить…";
  function render() {
    tokens.replaceChildren();
    const quotes: Reference[] = [];
    for (const [i, ref] of (c.context || []).entries()) {
      if (ref.kind === "quote") {
        ref.id ??= crypto.randomUUID();
        quotes.push(ref);
      }
      const t = referenceChip(
        ref,
        ref.kind === "quote"
          ? (e) => annotations.edit(ref, (e.currentTarget as Element).getBoundingClientRect())
          : open(ref),
        () => {
          releaseImages(c.context!.splice(i, 1));
          render();
          q.focus();
        },
      );
      tokens.append(t);
    }
    annotations.mark(quotes);
    if (c.context?.length) tokens.scrollTop = tokens.scrollHeight;
    placeholder = c.context?.some((r) => r.kind === "art")
      ? "Что изменить в иконке?"
      : c.context?.length
        ? "Что обсудим?"
        : c.q || c.history || c.session
          ? "Ответить…"
          : "Написать сообщение…";
    changed();
    save();
  }
  function add(ref: Reference, focus = true) {
    const list = (c.context ??= []);
    const index = list.findIndex(
      (x) =>
        x.kind === ref.kind &&
        (x.kind === "art"
          ? x.index === ref.index
          : x.kind === "chat" || x.kind === "image" || x.kind === "file"
            ? x.id === ref.id
            : sameQuote(x, ref)),
    );
    if (index < 0) {
      list.push(ref);
      render();
    } else if (ref.kind === "quote" && (ref.id === list[index].id || ref.annotation)) {
      list[index].annotation = ref.annotation;
      render();
    } else {
      const item = tokens.children[index];
      item?.scrollIntoView({ block: "nearest" });
      note("Уже добавлено");
    }
    if (focus) q.focus({ preventScroll: true });
  }
  function pickChat(anchor: HTMLElement) {
    const rows = st.chats
      .filter((x) => x !== c && !x.missing && (!x.session || x.history?.length))
      .map((x) => ({
        icon: null,
        text: x.title,
        html: logo(x.model),
        run: () => add({ kind: "chat", id: x.id, session: x.session, label: x.title }),
      }));
    menu(anchor, ["Добавить ссылку на чат", ...rows], {
      above: true,
      cls: "pick-ref",
    });
  }
  function hasComments() {
    return c.context?.some(
      (ref) =>
        ref.kind === "image" || ref.upload || (ref.kind === "quote" && ref.annotation?.trim()),
    );
  }
  return { render, add, pickChat, hasComments, placeholder: () => placeholder };
}
