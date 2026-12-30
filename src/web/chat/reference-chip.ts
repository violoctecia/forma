// A quote, chat, file or picture attached to a message, sent or not.
import { t } from "../language.ts";
import { MessageSquare, Paperclip, X } from "../ui/icons.ts";
import { btn, el, esc, ic } from "../ui/ui.ts";
import { get } from "../state.ts";
import { bird } from "./cards.ts";
import { quoteTitle } from "./annotations.ts";
import { thumbnail } from "../composer/attachments.ts";
import type { Reference } from "../../shared/types.ts";

export type Click = (event: MouseEvent) => unknown;

export function referenceChip(
  ref: Reference,
  onOpen?: Click,
  remove?: Click | null,
  number?: number,
) {
  if (ref.kind === "image") return thumbnail(ref, remove);
  const div = el("token " + ref.kind);
  if (ref.kind === "quote") {
    const card = el("token-body", "", "button");
    const body = el("quote-copy", "", "span");
    body.append(el("", esc(ref.text ?? ref.label), "span"));
    card.append(body);
    card.dataset.tip = quoteTitle(ref);
    if (remove) {
      card.ariaLabel = t("Edit comment on quote · {quote}", { quote: quoteTitle(ref) });
      card.setAttribute("aria-haspopup", "dialog");
    } else card.ariaLabel = t("Quote {number}. {quote}", { number, quote: quoteTitle(ref) });
    card.onclick = onOpen!;
    div.append(card);
    if (ref.annotation)
      (remove ? body : div).append(el("quote-comment", esc(ref.annotation), "span"));
    if (remove) div.append(btn(X, t("Remove from message"), remove));
    return div;
  }
  const title = ref.kind === "chat" ? get(ref.id)?.title || ref.label : ref.label;
  const icon =
    ref.kind === "art" ? bird(ref.index!) : ic(ref.kind === "file" ? Paperclip : MessageSquare, 14);
  const card = el(
    "token-body",
    icon + "<span>" + esc(title) + "</span>",
    onOpen ? "button" : "span",
  );
  div.append(card);
  if (onOpen) {
    card.onclick = onOpen;
    card.dataset.tip = t("Open · {title}", { title });
  }
  if (remove) div.append(btn(X, t("Remove from message"), remove));
  return div;
}
