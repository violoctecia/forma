import { t } from "../language.ts";
import { ChartNetwork, Expand, FileCode2 } from "../ui/icons.ts";
import { btn, dlg, el, ic, modal } from "../ui/ui.ts";
import { load, shared } from "./load.ts";

const loadMermaid = shared(async () => {
  const { default: engine } = await import("mermaid");
  engine.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "neutral",
    // The standalone SVG image cannot inherit the chat's CSS variables.
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--ui-font").trim(),
    suppressErrorRendering: true,
  });
  return engine;
});
const diagrams = new Map<string, string>();
async function renderDiagram(raw: string) {
  if (diagrams.has(raw)) return diagrams.get(raw)!;
  const engine = await loadMermaid();
  // Every kind of diagram is one more file.
  const { svg } = await load(() => engine.render("formaDiagram", raw));
  // SVG stays in an image document. Its styles, IDs, links and scripts cannot
  // reach the host document, even in a chat containing multiple diagrams.
  const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  if (src.length < 400000) {
    if (diagrams.size >= 16) diagrams.delete(diagrams.keys().next().value!);
    diagrams.set(raw, src);
  }
  return src;
}
export async function diagram(block: HTMLElement, raw: string, wrap: HTMLElement) {
  const head = block.firstElementChild!,
    pre = block.lastElementChild as HTMLElement;
  try {
    const src = await renderDiagram(raw);
    if (!block.isConnected) return;
    const image = new window.Image();
    image.src = src;
    image.alt = t("Mermaid diagram");
    await image.decode();
    if (!block.isConnected) return;
    const preview = btn(
      null,
      t("Enlarge diagram"),
      () => {
        modal(t("Diagram"), "md-large");
        dlg.append(image.cloneNode());
      },
      "md-diagram",
    );
    preview.append(image);
    preview.dataset.mdSkip = "";
    block.append(preview);
    const expand = btn(Expand, t("Enlarge diagram"), () => preview.click());
    const toggle = btn(null, t("Show diagram code"), () => view(!pre.hidden), "md-switch");
    function view(show: boolean) {
      pre.hidden = show;
      wrap.hidden = show;
      expand.hidden = !show;
      preview.hidden = !show;
      toggle.ariaLabel = toggle.dataset.tip = show ? t("Show diagram code") : t("Show diagram");
      toggle.innerHTML = ic(show ? FileCode2 : ChartNetwork);
    }
    wrap.before(toggle, expand);
    view(!pre.contains(document.getSelection()?.anchorNode as Node | null));
  } catch {
    if (!block.isConnected) return;
    const hint = el("md-bad-diagram", t("No preview"), "span");
    head.firstElementChild!.after(hint);
  }
}
