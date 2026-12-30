import { locale, t } from "../language.ts";
import { el, btn, dlg, ic, action, modal } from "../ui/ui.ts";
import type { Reference } from "../../shared/types.ts";
import { Download, Plus, ChevronLeft, ChevronRight, ArrowUpRight } from "../ui/icons.ts";

// The same vector artwork is used for the preview, the inline chip and the exported file.
const designs = [
  {
    title: t("Seed"),
    from: "#f8e7c9",
    to: "#efce9d",
    ink: "#472918",
    art: `
 <g fill="#502f20">
 <path d="m21 85 9-12L8 72l29-12 12-10 16-21Q81 13 95 34l15 3-14 6Q91 81 57 82L40 79l-21 13Z"/>
 <path d="M54 58Q17 40 22 14q20 20 40 21z"/>
 </g>
 <path d="M30 31Q49 42 58 43l-4 5Q37 43 30 31M46 64q23 6 34-20-2 33-34 20" fill="#f4d8ad"/>
 <circle cx="84" cy="33.5" r="3.1" fill="#faeacb"/>
 <path d="m67 81-3 9h5m-11-9-4 9h6" stroke="#502f20" stroke-width="2.7" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`,
  },
  {
    title: t("Fold"),
    from: "#ed9c76",
    to: "#be5232",
    ink: "#fff7ed",
    art: `
 <path fill="#fff8ec" d="m12 30 46 21 25-22 27-1-18 11-24 52-16-22-30 13 15-23z"/>
 <path fill="#ffc49d" d="m12 30 46 21-21 8z"/>
 <path fill="#9a3d26" d="m37 59 46-30-31 40-30 13z"/>
 <path fill="#f5c09f" d="m52 69 31-40-15 62z"/>
 <path fill="#ffe5c8" d="m83 29 27-1-18 11z"/>
 <path fill="#fffdf6" d="m68 91 15-62 9 10z"/>`,
  },
  {
    title: t("Garden"),
    from: "#e2ebda",
    to: "#b8cebb",
    ink: "#173d32",
    art: `
 <g fill="#1b493d">
 <path d="M24 91C49 72 42 27 74 27q15 0 19 13l11 4-12 4c-6 15-9 30-29 39q-19 8-39 4Z"/>
 <path d="M37 70Q13 59 17 29q26 12 20 41Z"/>
 </g>
 <path d="M41 78Q65 83 74 53Q48 53 41 78M37 83l26-22-22 19" fill="#bdd4bd"/>
 <circle cx="80" cy="39" r="3" fill="#e2ebda"/>
 <circle cx="49" cy="23" r="6.2" fill="#c56b40"/>`,
  },
  {
    title: t("Dusk"),
    from: "#4a6170",
    to: "#243644",
    ink: "#eef4fc",
    art: `
 <circle cx="80" cy="38" r="15" fill="#f3c987"/>
 <path fill="#d0e0e6" d="M10 36Q48 44 59 68Q78 60 107 62Q73 72 56 91Q50 66 10 36"/>
 <path fill="#fcfbef" d="M11 36Q42 44 59 68l5-7 8 2-7 5 14 4-22 4Q35 51 11 36"/>
 <path fill="#fdf6d9" d="m44 30 1 5 5 1-5 1-1 5-1-5-5-1 5-1ZM91 85l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"/>
 <circle cx="27" cy="80" r="1.5" fill="#f5deb1"/>`,
  },
];
let drawing = 0;
export function bird(i: number) {
  const d = designs[i],
    gradient = "sky" + ++drawing;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="${gradient}" x2=".4" y2="1"><stop stop-color="${d.from}"/><stop offset="1" stop-color="${d.to}"/></linearGradient></defs><rect width="120" height="120" rx="18" fill="url(#${gradient})"/><g class="symbol" transform="translate(12 12) scale(.8)">${d.art}</g></svg>`;
}
const num = (i: number) => String(i + 1).padStart(2, "0");
type Attach = (ref: Reference) => void;
export function preview(index: number, attach: Attach) {
  modal(t("Origami icon"), "preview");
  const stage = el("stage"),
    strip = el("strip"),
    foot = el("preview-footer");
  const prev = btn(ChevronLeft, t("Previous option"), () => pick(index - 1));
  const next = btn(ChevronRight, t("Next option"), () => pick(index + 1));
  const large = el("large");
  const download = el("action download", ic(Download) + t("Download SVG"), "a");
  const choose = action(
    Plus,
    t("Add to message"),
    () => {
      dlg.close();
      attach({ kind: "art", index, label: t("Option {number}", { number: num(index) }) });
    },
    "",
    "primary",
  );
  stage.append(prev, large, next);
  for (let i = 0; i < 4; i++) {
    const b = btn(null, designs[i].title, () => pick(i));
    b.innerHTML = bird(i);
    strip.append(b);
  }
  foot.append(download, choose);
  dlg.append(stage, strip, foot);
  function pick(i: number) {
    index = (i + 4) % 4;
    const svg = bird(index);
    large.innerHTML = svg;
    dlg.querySelector("h2")!.textContent = num(index) + " · " + designs[index].title;
    Array.from(strip.children).forEach((ch, j) =>
      ch.setAttribute("aria-pressed", String(index === j)),
    );
    download.download = "origami-" + num(index) + ".svg";
    download.href = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }
  pick(index);
  dlg.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      pick(index + (e.key === "ArrowRight" ? 1 : -1));
    }
  };
}
export function gallery(attach: Attach) {
  const box = el("gallery");
  designs.forEach((d, i) => {
    const b = btn(null, t("Option {number}", { number: i + 1 }), () => preview(i, attach), "art");
    b.dataset.tip = t("{title} · Open", { title: d.title });
    b.style.color = d.ink;
    b.innerHTML = bird(i) + "<small>" + num(i) + "</small>";
    box.append(b);
  });
  return box;
}

// The first of January 2024 was a Monday.
const days = Array.from({ length: 7 }, (_, i) =>
  new Date(2024, 0, i + 1).toLocaleDateString(locale, { weekday: "short" }),
).map((day) => day[0].toUpperCase() + day.slice(1));
const week = [1210, 1590, 1432, 2034, 1790, 2110, 2320];
const previous = [1240, 1326, 1376, 1702, 1420, 1612, 1870];
const fmt = (n: number) => n.toLocaleString(locale);
const sum = (a: number[]) => a.reduce((n, x) => n + x, 0);
export const weekTotal = fmt(sum(week)),
  growth = (sum(week) / sum(previous) - 1).toLocaleString(locale, {
    style: "percent",
    minimumFractionDigits: 1,
  });
export function chart() {
  const box = el(
    "chart",
    `<div class="chart-head"><div><div class="chart-label">${t("Total visits")}</div><strong>${weekTotal}</strong><em>${ic(ArrowUpRight, 14)}${growth}</em></div></div>
 <div class="plot" tabindex="0" role="slider" aria-label="${t("Visits by day of the week")}" aria-valuemin="1" aria-valuemax="7" aria-valuenow="7">
 <div class="graph"></div><div class="days">${days.map((x) => "<span>" + x + "</span>").join("")}</div>
 </div>`,
  );
  const mapY = (n: number) => 128 - (n - 1000) * 0.086;
  const graph = box.querySelector<HTMLElement>(".graph")!,
    plot = box.querySelector<HTMLElement>(".plot")!;
  const compare = action(
    null,
    t("Compare"),
    () => {
      const on = compare.ariaPressed !== "true";
      compare.ariaPressed = String(on);
      box.classList.toggle("comparing", on);
      compare.querySelector("span")!.textContent = on ? t("Last week") : t("Compare");
      if (focusDay !== null) showDay(focusDay);
    },
    "",
    "compare",
  );
  compare.ariaPressed = "false";
  compare.setAttribute("aria-label", t("Compare with last week"));
  box.querySelector(".chart-head")!.append(compare);
  function curve(data: number[]) {
    let path = "M0 " + mapY(data[0]);
    for (let i = 1; i < data.length; i++)
      path +=
        " C" +
        (i * 80 - 40) +
        " " +
        mapY(data[i - 1]) +
        " " +
        (i * 80 - 40) +
        " " +
        mapY(data[i]) +
        " " +
        i * 80 +
        " " +
        mapY(data[i]);
    return path;
  }
  graph.innerHTML = `<svg viewBox="0 0 480 140" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".24"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".01"/></linearGradient></defs>
 ${[20, 60, 100, 140].map((y) => '<path d="M0 ' + y + 'h480" stroke="currentColor" stroke-dasharray="2 4" opacity=".15"/>').join("")}
 <path d="${curve(week)} V140 H0Z" fill="url(#fade)"/>
 <g vector-effect="non-scaling-stroke" fill="none" stroke-linecap="round">
 <path class="prior" d="${curve(previous)}" stroke="var(--sub)" stroke-dasharray="4 4" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
 <path d="${curve(week)}" stroke="var(--accent)" stroke-width="2.35" vector-effect="non-scaling-stroke"/></g></svg>`;
  const marks = week.map((v, i) => {
    const point = el("point");
    point.style.left = (i * 100) / 6 + "%";
    point.style.top = (mapY(v) * 100) / 140 + "%";
    graph.append(point);
    return point;
  });
  const guide = el("guide"),
    value = el("reading");
  graph.append(guide, value);
  let focusDay: number | null = null,
    locked = false;
  function showDay(i: number | null) {
    focusDay = i;
    marks.forEach((p, j) => {
      p.classList.toggle("hot", j === i);
      box.querySelector(".days")!.children[j].classList.toggle("hot", i === j);
    });
    graph.classList.toggle("reading-day", i !== null);
    if (i === null) return;
    const x = (i * 100) / 6 + "%";
    guide.style.left = x;
    value.innerHTML =
      days[i] +
      " · <b>" +
      fmt(week[i]) +
      "</b>" +
      (box.classList.contains("comparing")
        ? "<small>" + t("Was {count}", { count: fmt(previous[i]) }) + "</small>"
        : "");
    const mid = Math.max(
      value.offsetWidth / 2,
      Math.min(graph.clientWidth - value.offsetWidth / 2, (graph.clientWidth * i) / 6),
    );
    value.style.left = mid + "px";
    value.style.top = (mapY(week[i]) / 140) * graph.clientHeight - 10 + "px";
    plot.ariaValueNow = String(i + 1);
    plot.ariaValueText = t("{day}, {count} visits", { day: days[i], count: fmt(week[i]) });
  }
  function at(e: MouseEvent) {
    const r = graph.getBoundingClientRect();
    return Math.max(0, Math.min(6, Math.round((6 * (e.clientX - r.left)) / r.width)));
  }
  plot.onpointermove = (e) => {
    if (!locked && at(e) !== focusDay) showDay(at(e));
  };
  plot.onpointerleave = () => {
    if (!locked && !plot.matches(":focus-visible")) showDay(null);
  };
  plot.onfocus = () => {
    if (plot.matches(":focus-visible")) showDay(Number(plot.ariaValueNow) - 1);
  };
  plot.onblur = () => {
    locked = false;
    showDay(null);
  };
  plot.onclick = (e) => {
    const i = at(e);
    locked = !locked || i !== focusDay;
    showDay(locked ? i : null);
  };
  plot.onkeydown = (e) => {
    const i = focusDay ?? 6;
    const j = (
      {
        Home: 0,
        End: 6,
        ArrowLeft: i - 1,
        ArrowDown: i - 1,
        ArrowRight: i + 1,
        ArrowUp: i + 1,
      } as Record<string, number>
    )[e.key];
    if (j != null) {
      e.preventDefault();
      showDay(Math.max(0, Math.min(6, j)));
    }
    if (e.key === "Escape") {
      locked = false;
      showDay(null);
      plot.blur();
    }
  };
  return box;
}
