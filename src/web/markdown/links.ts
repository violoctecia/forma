import { t } from "../language.ts";
import { Copy } from "../ui/icons.ts";
import { btn, copyText, dlg, el, modal, note } from "../ui/ui.ts";
import { picture } from "./pictures.ts";

export const slug = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");

export function prepareLink(a: HTMLAnchorElement) {
  const raw = a.getAttribute("href")?.trim();
  a.removeAttribute("href");
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw) || /^[\\/]{2}/.test(raw))
    return a.replaceWith(...a.childNodes);
  if (raw.startsWith("#")) {
    a.href = raw;
    a.onclick = (e) => {
      e.preventDefault();
      let hash = raw.slice(1);
      try {
        hash = decodeURIComponent(hash);
      } catch {}
      const destination = [
        ...a.closest(".markdown")!.querySelectorAll<HTMLElement>("[data-heading]"),
      ].find((h) => h.dataset.heading === slug(hash));
      if (destination) destination.scrollIntoView({ block: "nearest" });
      else note(t("Heading not found"), false);
    };
    return;
  }
  if (/^https?:\/\//i.test(raw) || /^mailto:/i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return a.replaceWith(...a.childNodes);
    }
    if (a.dataset.picture && url.protocol !== "mailto:") return picture(a, url);
    a.href = url.href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.referrerPolicy = "no-referrer";
    a.dataset.tip = url.href;
    return;
  }
  if (/^[\w+.-]+:/i.test(raw) && !/^file:\/\/\//i.test(raw)) return a.replaceWith(...a.childNodes);
  // A browser cannot navigate to file: from localhost. Keep the path
  // available and require a deliberate click before opening the editor.
  let path = raw.replace(/^file:\/\//i, "");
  try {
    path = decodeURIComponent(path);
  } catch {}
  path = path.replace(
    /#L(\d+)(?:C(\d+))?(?:-L?\d+)?$/,
    (_, line, col) => ":" + line + (col ? ":" + col : ""),
  );
  a.href = "#";
  a.dataset.tip = path;
  if (a.dataset.picture) a.dataset.picture = path;
  a.className = "md-path";
  a.onclick = (e) => {
    e.preventDefault();
    modal(t("File"), "md-file");
    const box = el("md-file-path");
    box.textContent = path;
    const actions = el("md-file-actions");
    actions.append(
      btn(Copy, t("Copy path"), (e) =>
        copyText(e.currentTarget as HTMLElement, path, t("Path copied")),
      ),
    );
    if (path.startsWith("/") && !path.startsWith("//")) {
      const open = el("", t("Open in VS Code"), "a");
      open.href = "vscode://file" + encodeURI(path).replaceAll("#", "%23").replaceAll("?", "%3F");
      actions.append(open);
    }
    dlg.append(box, actions);
  };
}
