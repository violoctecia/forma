import { el } from "../ui/ui.ts";
import { shared } from "./load.ts";

const loadKatex = shared(async () => {
  const [{ default: katex }] = await Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
  ]);
  return katex;
});

export function formula(node: HTMLElement) {
  const displayMode = node.dataset.formula === "block";
  const tex = node.textContent;
  node.className = "md-math";
  if (tex.length > 8192) return;
  const source = el("md-tex-source", "", "span");
  source.textContent = tex;
  const visual = el("", "", "span");
  visual.dataset.mdSkip = "";
  node.replaceChildren(source, visual);
  loadKatex()
    .then((katex) => {
      if (!node.isConnected) return;
      try {
        katex.render(tex, visual, {
          displayMode,
          trust: false,
          strict: "ignore",
          throwOnError: true,
          maxSize: 20,
          maxExpand: 500,
          output: "htmlAndMathml",
        });
        source.hidden = true;
      } catch {
        visual.remove();
      }
    })
    .catch(() => visual.remove());
}
