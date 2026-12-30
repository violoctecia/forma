import { t } from "../language.ts";
import { Copy, WrapText } from "../ui/icons.ts";
import { btn, copyText, el } from "../ui/ui.ts";
import { diagram } from "./diagram.ts";
import { highlight } from "./highlight.ts";

export function codeBlock(pre: HTMLElement, code: HTMLElement, open: boolean) {
  const raw = code.textContent.replace(/\n$/, "");
  const lang = code.dataset.language || "";
  const lower = lang.toLowerCase();
  const block = el("md-block");
  const head = el("md-code-head");
  head.dataset.mdControls = "";
  const title = el("md-language", "", "span");
  title.textContent = lang || t("Text");
  const meta = code.dataset.meta;
  if (meta) title.textContent += "  ·  " + meta;
  const compact =
    !meta &&
    !raw.includes("\n") &&
    ["", "text", "plaintext", "sh", "bash", "shell", "zsh", "console"].includes(lower);
  const copy = btn(Copy, t("Copy code"), (e) =>
    copyText(e.currentTarget as HTMLElement, raw, t("Code copied")),
  );
  pre.replaceWith(block);
  pre.tabIndex = 0;
  if (compact) {
    block.classList.add("md-compact", "md-wrapped");
    head.append(copy);
    block.append(pre, head);
    if (/^!(?!\[)/.test(raw)) {
      block.classList.add("md-bang");
      code.replaceChildren(el("md-prefix", "!", "span"), code.textContent.slice(1));
    } else if (!open && raw.length < 100000) highlight(code, lower);
    return;
  }
  const wrap = btn(WrapText, t("Wrap lines"), () => {
    const wrapped = block.classList.toggle("md-wrapped");
    wrap.setAttribute("aria-pressed", String(wrapped));
    wrap.ariaLabel = wrap.dataset.tip = wrapped ? t("Turn off line wrap") : t("Wrap lines");
  });
  wrap.setAttribute("aria-pressed", "false");
  if (!meta && ["", "text", "plaintext", "txt"].includes(lower)) {
    block.classList.add("md-plain");
    head.append(wrap, copy);
    block.append(pre, head);
  } else {
    head.append(title, wrap, copy);
    block.append(head, pre);
  }
  // Closed blocks are highlighted once, with palettes for both themes.
  if (!open && raw.length < 100000) highlight(code, lower);
  if (lower === "mermaid" && !open && raw.trim() && raw.length < 32000) diagram(block, raw, wrap);
}
