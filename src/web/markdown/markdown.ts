import { fragment, type Citation } from "./fragment.ts";
// A blocked WebAssembly module must not prevent the composer from mounting.
const { createHtmlSession, renderToHtml } = await import("@pierre/words").catch(
  (): Partial<Words> => ({}),
);
import "./markdown.css";

type Words = typeof import("@pierre/words");
// What an unfinished answer has on the page. The nodes up to boundary are final.
interface Stream {
  session: ReturnType<Words["createHtmlSession"]>;
  revision: number;
  boundary: ChildNode | null;
  stable: string;
}

const settings = {
  math: true,
  texDelimiters: true,
  autolinkBoundaries: true,
  cjk: true,
  windowsPaths: true,
  codeMeta: true,
  escapeHtml: true,
  singleTilde: true,
};
const decoder = new TextDecoder();
// Words sessions force skipHtml. Protect bare breaks during the stream,
// restoring escaped text before sanitizing so code retains its literal tags.
const breakMarker = "forma" + crypto.randomUUID().replaceAll("-", "");
const restoreBreaks = (html: string) => html.replaceAll(breakMarker, "&lt;");
const streams = new WeakMap<HTMLElement, Stream>();
const cache = new Map<string, string>();
let cachedSize = 0;

// Words only allows 1. to interrupt a paragraph. Separate standalone
// bold labels from continued lists for display, keeping the source intact.
function separateLists(raw: string) {
  if (!/\n {0,3}\d{1,9}[.)][ \t]/.test(raw)) return raw;
  const lines = raw.split("\n");
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const marker = /^ {0,3}(`{3,}|~{3,}|\$\$)/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      continue;
    }
    if (marker) {
      if (marker !== "$$" || line.trim() === marker) fence = marker;
      continue;
    }
    if (
      i &&
      /^ {0,3}\d{1,9}[.)][ \t]+\S/.test(line) &&
      /^ {0,3}(\*\*|__).+\1:?[ \t]*\r?$/.test(lines[i - 1])
    ) {
      lines[i - 1] += "\n";
    }
  }
  return lines.join("\n");
}

// Only cache the parser output. Each mounted chat has its own controls and
// annotation handlers, even if two messages have exactly the same Markdown.
function complete(text: string, options: typeof settings & { directives?: string[] }) {
  const key = (options.directives ? "a" : "m") + text;
  if (cache.has(key)) return cache.get(key)!;
  const html = decoder.decode(renderToHtml!(separateLists(text), options));
  const size = key.length + html.length;
  if (size <= 450000) {
    cache.set(key, html);
    cachedSize += size;
    while (cachedSize > 1400000 || cache.size > 160) {
      const [old, value] = cache.entries().next().value!;
      cachedSize -= old.length + value.length;
      cache.delete(old);
    }
  }
  return html;
}

// Words keeps the completed prefix and reparses the unfinished tail. Keep
// those completed DOM nodes too (including scroll positions and buttons).
export function markdown(
  root: HTMLElement,
  raw: string,
  { pending, citation }: { pending?: boolean; citation?: Citation },
) {
  root.classList.add("markdown");
  const opts = citation ? { ...settings, directives: ["codex-annotation"] } : settings;
  if (!renderToHtml) {
    root.textContent = raw;
    return;
  }
  const state = streams.get(root);
  try {
    if (pending) {
      const live: Stream = state || {
        session: createHtmlSession!(),
        revision: 0,
        boundary: null,
        stable: "",
      };
      streams.set(root, live);
      let text = raw;
      if (citation) {
        const pos = raw.lastIndexOf(":");
        const tail = raw.slice(pos);
        if (
          pos >= 0 &&
          (":codex-annotation{".startsWith(tail) || /^:codex-annotation\{[^}\n]*$/.test(tail))
        )
          text = raw.slice(0, pos);
      }
      text = separateLists(text).replace(/<(?=br\s*\/?>)/gi, breakMarker);
      const update = live.session.render(text, { ...opts, incomplete: true });
      if (update.revision === live.revision) return;
      const fresh = update.reset || !live.revision;
      trim(root, fresh ? null : live.boundary);
      const addition = fresh ? update.stable : update.addition;
      if (addition) root.append(fragment(restoreBreaks(addition), citation));
      live.boundary = root.lastChild;
      live.stable = restoreBreaks(update.stable);
      live.revision = update.revision;
      if (update.pending) root.append(fragment(restoreBreaks(update.pending), citation, true));
      return;
    }
    const html = complete(raw, opts);
    const reuse = state?.stable && html.startsWith(state.stable);
    trim(root, reuse ? state!.boundary : null);
    root.append(fragment(reuse ? html.slice(state!.stable.length) : html, citation));
    streams.delete(root);
  } catch (error) {
    streams.delete(root);
    console.warn("Markdown rendering failed", (error as Error).name);
    root.textContent = raw;
  }
}

function trim(root: HTMLElement, last: ChildNode | null) {
  if (!last || last.parentNode !== root) root.replaceChildren();
  else while (root.lastChild !== last) root.lastChild!.remove();
}
