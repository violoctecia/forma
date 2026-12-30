import { codeToTokens, init, isSupportedLanguage } from "@pierre/highlights/core";
import { pierreDark, pierreLight } from "@pierre/highlights/themes";
import highlightsUrl from "@pierre/highlights/highlights.wasm?url";

const aliases: Record<string, string> = {
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  ts: "typescript",
  js: "javascript",
  py: "python",
  md: "markdown",
  "c++": "cpp",
  "c#": "csharp",
  rs: "rust",
};
let loadingLanguages: Promise<void> | undefined, ready: boolean | undefined;
export async function highlight(code: HTMLElement, language: string) {
  const lang = Object.hasOwn(aliases, language) ? aliases[language] : language;
  try {
    if (!lang || !isSupportedLanguage(lang)) return;
    // Keep the WASM lexers off the startup path of chats without code.
    const delayed = !ready;
    if (delayed) {
      loadingLanguages ??= WebAssembly.compileStreaming(fetch(highlightsUrl)).then((module) => {
        init(module);
        ready = true;
      });
      await loadingLanguages;
      if (!code.isConnected || code.contains(document.getSelection()?.anchorNode as Node | null))
        return;
    }
    const source = code.textContent;
    const { tokens } = codeToTokens(source, {
      lang,
      themes: { light: pierreLight, dark: pierreDark },
    });
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const line of tokens)
      for (const token of line) {
        const start = token.offset;
        if (start > at) frag.append(source.slice(at, start));
        const span = document.createElement("span");
        span.textContent = token.content;
        span.style.setProperty("--lit", token.htmlStyle!.color);
        span.style.setProperty("--dim", token.htmlStyle!["--hls-dark"]);
        frag.append(span);
        at = start + token.content.length;
      }
    frag.append(source.slice(at));
    if (frag.textContent === source) {
      const selection = window.getSelection();
      if (delayed && selection && !selection.isCollapsed && selection.containsNode(code, true))
        return;
      code.replaceChildren(frag);
      if (delayed) code.dispatchEvent(new CustomEvent("md-highlight", { bubbles: true }));
    }
  } catch {
    /* unrecognized dialect or token limits leave readable source */
  }
}
