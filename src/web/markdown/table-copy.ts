import { t } from "../language.ts";
import { Check, Copy } from "../ui/icons.ts";
import { btn, el, esc, ic, menu, note } from "../ui/ui.ts";

type Format = "md" | "csv" | "html" | "chat" | "png";
type CopyButton = HTMLButtonElement & { resetIcon?: ReturnType<typeof setTimeout> };

const formats: [Format, string][] = [
  ["md", t("Copy as Markdown")],
  ["csv", t("Copy as CSV")],
  ["html", t("Copy as HTML")],
  ["chat", t("Copy for chat apps")],
  ["png", t("Copy as PNG")],
];

export function mountTable(table: HTMLTableElement) {
  const container = el("md-table-wrap");
  const scroll = el("md-table");
  scroll.tabIndex = 0;
  table.replaceWith(container);
  scroll.append(table);
  const button = btn(
    Copy,
    t("Copy table"),
    () => {
      menu(
        button,
        formats.map(([format, text]) => ({
          text,
          run: () => copy(table, button, format),
        })),
        { end: true, cls: "table-menu" },
      );
    },
    "table-copy",
  );
  button.dataset.mdSkip = "";
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  container.append(scroll, button);
}

// Keep the semantic table, excluding controls and duplicate math renderings.
function clean(table: HTMLTableElement) {
  const clone = table.cloneNode(true) as HTMLTableElement;
  for (const math of clone.querySelectorAll(".md-math"))
    math.replaceWith(math.querySelector(".md-tex-source")?.textContent ?? math.textContent);
  for (const button of clone.querySelectorAll("button"))
    button.replaceWith(button.querySelector("img")?.alt ?? button.textContent);
  for (const node of clone.querySelectorAll("*")) {
    const href = node.getAttribute("href");
    for (const attr of [...node.attributes])
      if (attr.name !== "align") node.removeAttribute(attr.name);
    if (node.localName === "a" && /^(https?:|mailto:)/i.test(href!))
      node.setAttribute("href", href!);
  }
  return clone;
}

const ticks = (s: string, min: number) =>
  "`".repeat(Math.max(min, ...(s.match(/`+/g) || []).map((x) => x.length + 1)));
function md(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.replace(/[\\*_`[\]~]/g, "\\$&");
  const value = Array.from(node.childNodes, md).join("");
  switch ((node as Element).localName) {
    case "strong":
    case "b":
      return "**" + value + "**";
    case "em":
    case "i":
      return "*" + value + "*";
    case "del":
    case "s":
      return "~~" + value + "~~";
    case "br":
      return "<br>";
    case "code": {
      const fence = ticks(node.textContent!, 1);
      const pad = /^`|`$/.test(node.textContent!) ? " " : "";
      return fence + pad + node.textContent + pad + fence;
    }
    case "a":
      return (node as Element).hasAttribute("href")
        ? "[" + value + "](<" + (node as HTMLAnchorElement).href + ">)"
        : value;
    default:
      return value;
  }
}

const graphemes = new Intl.Segmenter();
function width(value: string) {
  let n = 0;
  for (const { segment } of graphemes.segment(value))
    n +=
      /[\p{Emoji_Presentation}\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}\ufe0f]/u.test(
        segment,
      )
        ? 2
        : 1;
  return n;
}

function serialize(table: HTMLTableElement, format: Format): { text: string; html?: string } {
  if (format === "html") return { text: table.outerHTML, html: table.outerHTML };
  const rows = Array.from(table.rows, (row) => Array.from(row.cells));
  const align = rows[0].map((cell) => cell.getAttribute("align"));
  if (format === "md") {
    const lines = rows.map((row) =>
      row.map((cell) => md(cell).replaceAll("|", "\\|").replace(/\r?\n/g, " ")),
    );
    lines.splice(
      1,
      0,
      align.map(
        (a) =>
          (({ left: ":---", center: ":---:", right: "---:" }) as Record<string, string>)[a!] ||
          "---",
      ),
    );
    return { text: lines.map((line) => "| " + line.join(" | ") + " |").join("\n") };
  }
  for (const br of table.querySelectorAll("br")) br.replaceWith("\n");
  const grid = rows.map((row) => row.map((cell) => cell.textContent));
  if (format === "csv") {
    const csv = (s: string) =>
      /[",\r\n]|^\s|\s$/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
    return { text: grid.map((row) => row.map(csv).join(",")).join("\n") };
  }
  const widths = align.map(() => 1);
  const lines = grid.map((row) =>
    row.map((value, i) => {
      const s = value.replace(/[\r\n\t]+/g, " ");
      const size = width(s);
      widths[i] = Math.max(widths[i], size);
      return { s, size };
    }),
  );
  const padded = lines.map((row) =>
    row
      .map(({ s, size }, i) => {
        const gap = widths[i] - size;
        const left = align[i] === "right" ? gap : align[i] === "center" ? Math.floor(gap / 2) : 0;
        return " ".repeat(left) + s + " ".repeat(gap - left);
      })
      .join("  ")
      .trimEnd(),
  );
  padded.splice(1, 0, widths.map((n) => "-".repeat(n)).join("  "));
  const body = padded.join("\n");
  const fence = ticks(body, 3);
  return { text: fence + "\n" + body + "\n" + fence, html: "<pre>" + esc(body) + "</pre>" };
}

// Render a self-contained table at its full width, even in a narrow pane.
async function png(table: HTMLTableElement, clone: HTMLTableElement): Promise<Blob> {
  const style = getComputedStyle(table);
  const w = Math.ceil(table.getBoundingClientRect().width);
  const h = Math.ceil(table.getBoundingClientRect().height);
  const bg = style.getPropertyValue("--bg").trim();
  const line = style.getPropertyValue("--line").trim();
  clone.style.cssText = "border-spacing:0;table-layout:fixed;font-variant-numeric:tabular-nums";
  Object.assign(clone.style, {
    width: w + "px",
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    lineHeight: style.lineHeight,
    color: style.color,
    letterSpacing: style.letterSpacing,
  });
  for (const [i, row] of Array.from(clone.rows).entries()) {
    for (const [j, cell] of Array.from(row.cells).entries()) {
      const source = table.rows[i].cells[j];
      const css = getComputedStyle(source);
      Object.assign(cell.style, {
        boxSizing: "border-box",
        width: source.getBoundingClientRect().width + "px",
        padding: css.padding,
        textAlign: css.textAlign,
        verticalAlign: "top",
        borderBottom: "1px solid " + line,
        fontWeight: css.fontWeight,
        overflowWrap: "anywhere",
      });
    }
  }
  for (const link of clone.querySelectorAll("a")) {
    link.removeAttribute("href");
    link.style.color = style.getPropertyValue("--active-ink");
  }
  const box = document.createElement("div");
  box.style.cssText = "padding:20px;background:" + bg;
  box.append(clone);
  // Measure the export itself, as line breaks can differ from the original.
  const measure = box.cloneNode(true) as HTMLElement;
  measure.style.cssText +=
    ";position:fixed;visibility:hidden;left:0;top:0;width:" + (w + 40) + "px";
  document.body.append(measure);
  const height = Math.max(h + 40, measure.offsetHeight);
  measure.remove();
  const size = w + 40;
  const scale = Math.min(2, 16000 / Math.max(size, height), Math.sqrt(24000000 / (size * height)));
  if (scale < 0.6) throw Error("size");
  const xml = new XMLSerializer().serializeToString(box);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    size +
    '" height="' +
    height +
    '"><foreignObject width="100%" height="100%">' +
    xml +
    "</foreignObject></svg>";
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(size * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("PNG"))), "image/png"),
  );
}

async function copy(table: HTMLTableElement, button: CopyButton, format: Format) {
  try {
    const clone = clean(table);
    if (format === "png") {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png(table, clone) })]);
    } else {
      const { text, html } = serialize(clone, format);
      if (html && window.ClipboardItem && navigator.clipboard.write) {
        const blob = (value: string, type: string) => new Blob([value], { type });
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": blob(text, "text/plain"),
            "text/html": blob('<meta charset="utf-8">' + html, "text/html"),
          }),
        ]);
      } else await navigator.clipboard.writeText(text);
    }
    button.innerHTML = ic(Check, 15);
    button.classList.add("copied");
    clearTimeout(button.resetIcon);
    button.resetIcon = setTimeout(() => {
      button.innerHTML = ic(Copy, 15);
      button.classList.remove("copied");
    }, 1400);
    note(t("Table copied"));
  } catch (err) {
    note(
      (err as Error).message === "size"
        ? t("The table is too large for PNG")
        : t("Could not copy the table"),
      false,
    );
  }
}
