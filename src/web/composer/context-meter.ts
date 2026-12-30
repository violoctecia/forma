import { language, locale, t } from "../language.ts";
import { Minimize2 } from "../ui/icons.ts";
import { clearTip, el, ic } from "../ui/ui.ts";
import { attachTipPanel } from "../ui/tooltip.ts";
import { live } from "../sessions/query.ts";
import { contextUsage } from "../sessions/connection.ts";
import { compactContext, compactionBlock, compactionQueued } from "../chat/compaction.ts";
import type { Chat } from "../types.ts";
import "./context-meter.css";

const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
function tokens(count: number) {
  if (count >= 1_000_000) return t("{n}M", { n: numbers.format(count / 1_000_000) });
  if (count >= 1000) return t("{n}K", { n: numbers.format(count / 1000) });
  return numbers.format(count);
}
// A phrase whose {holes} are elements instead of words.
const filled = (text: string, parts: Record<string, Node>) =>
  text.split(/\{(\w+)\}/).map((piece, i) => (i % 2 ? parts[piece] : piece));

export function contextMeter(chat: Chat, input: HTMLTextAreaElement) {
  const node = el("usage", '<i aria-hidden="true"></i>', "button");
  node.type = "button";
  const panel = el("context-panel");
  panel.ariaLabel = t("Chat context");
  const grid = el("context-values");
  const percent = el("context-percent", "", "strong");
  const amount = el("context-amount", "", "strong");
  const capacity = el("context-limit", "", "strong");
  const compact = el("context-compact", ic(Minimize2, 14), "button");
  compact.type = "button";
  const label = document.createTextNode("");
  compact.append(label);
  panel.append(grid, compact);
  attachTipPanel(node, panel);
  compact.onclick = () => {
    if (compactionBlock(chat)) return render();
    clearTip();
    input.focus({ preventScroll: true });
    compactContext(chat);
  };

  let signature: string | undefined;
  function render() {
    const usage = contextUsage(chat);
    const used = Number.isFinite(usage?.used) ? usage!.used! : null;
    const limit = (usage?.window as number) > 0 ? usage!.window! : null;
    const blocked = compactionBlock(chat);
    const queued = compactionQueued(chat);
    const key = [used, limit, blocked, queued].join("/");
    if (signature === key) return;
    signature = key;
    node.hidden = !live || used == null;
    if (node.hidden) {
      delete node.dataset.tip;
      node.removeAttribute("aria-label");
      return;
    }
    const pct = limit ? Math.round((used! / limit) * 100) : null;
    amount.textContent = tokens(used!);
    if (limit) {
      percent.textContent = pct + (language === "ru" ? " %" : "%");
      capacity.textContent = tokens(limit);
      grid.replaceChildren(
        ...filled(t("{percent} of context used ({amount} of {limit} tokens)"), {
          percent,
          amount,
          limit: capacity,
        }),
      );
    } else
      grid.replaceChildren(
        ...filled(t("{amount} tokens of context used (limit unknown)"), { amount }),
      );
    label.data = queued ? t("Cancel queued compaction") : t("Compact context");
    compact.disabled = !!blocked;
    compact.ariaDescription = blocked || null;
    node.ariaLabel = grid.textContent;
    node.dataset.tip = [node.ariaLabel, label.data, blocked].filter(Boolean).join("\n");
    node.classList.toggle("unknown-limit", !limit);
    node.style.setProperty("--fill", Math.min(100, pct || 0) + "%");
    node.classList.toggle("near-limit", pct! >= 85);
  }
  return {
    node,
    render,
    dispose() {
      if (node.ariaExpanded === "true") clearTip();
    },
  };
}
