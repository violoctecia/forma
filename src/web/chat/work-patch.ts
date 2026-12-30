import { t } from "../language.ts";
import { ChevronRight, FileDiff } from "../ui/icons.ts";
import { query } from "../sessions/query.ts";
import { el, ic } from "../ui/ui.ts";
import type { Step } from "../../shared/types.ts";
import "./work-patch.css";

interface Hunk {
  oldStart: number;
  newStart: number;
  lines: string[];
}

function renderHunks(target: HTMLElement, hunks: Hunk[]) {
  const content = document.createDocumentFragment();
  for (const h of hunks) {
    let old = h.oldStart,
      next = h.newStart;
    if (content.childElementCount) content.append(el("patch-gap", "⋯"));
    for (const line of h.lines) {
      const add = line.startsWith("+"),
        del = line.startsWith("-");
      const row = el(add ? "added" : del ? "removed" : "");
      row.dataset.line = String(del ? old : next);
      row.textContent = line || " ";
      content.append(row);
      if (!add) old++;
      if (!del) next++;
    }
  }
  target.replaceChildren(content);
}

export function workPatch(step: Step, session?: string) {
  const details = el("work-patch", "", "details");
  const summary = el("", ic(FileDiff, 16), "summary");
  const path = el("", "", "span");
  path.textContent = step.text;
  summary.append(path);
  if (step.added) summary.append(el("added", "+" + step.added, "span"));
  if (step.removed) summary.append(el("removed", "−" + step.removed, "span"));
  summary.insertAdjacentHTML("beforeend", ic(ChevronRight, 14));
  const code = el("", "", "pre");
  code.tabIndex = 0;
  details.append(summary, code);
  let loaded = false;
  details.ontoggle = async () => {
    if (!details.open || loaded) return;
    loaded = true;
    code.textContent = t("Loading changes…");
    try {
      const { hunks }: { hunks?: Hunk[] } = await query({
        action: "claude-patch",
        id: session,
        record: step.record,
        index: step.index,
      });
      if (!hunks?.length) throw Error();
      renderHunks(code, hunks);
    } catch {
      loaded = false;
      code.textContent = t("Changes unavailable. Open the file again to retry.");
    }
  };
  return details;
}
