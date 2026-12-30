import { btn, el, logo } from "../ui/ui.ts";
import { hoverPopover } from "../ui/hover-gap.ts";
import { captureExit } from "../ui/capture-hover.ts";
import { live } from "../sessions/query.ts";
import { shortestLimit, subscriptionData } from "./subscription-data.ts";
import "./subscription-usage.css";
import type { Agent, Subscription } from "../../shared/types.ts";

const percent = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const sources: Agent[] = ["Codex", "Claude"];
const clamp = (value: number) => Math.max(0, Math.min(100, value));
const level = (left: number) => (left <= 10 ? "out" : left <= 30 ? "low" : "");

function countdown(seconds: number) {
  const remaining = seconds * 1000 - Date.now();
  if (remaining <= 0) return "Обновление…";
  if (remaining < 60000) return "Меньше минуты";
  const minutes = Math.floor(remaining / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const parts = days
    ? [days + " д", hours % 24 && (hours % 24) + " ч"]
    : [hours && hours + " ч", minutes % 60 && (minutes % 60) + " мин"];
  return "Через " + parts.filter(Boolean).join(" ");
}
function period(n: number) {
  if (n === 10080) return "Неделя";
  if (!n) return "Лимит";
  return n % 1440 === 0 ? n / 1440 + " дн." : n % 60 === 0 ? n / 60 + " ч" : n + " мин";
}
function draw(section: HTMLElement, agent: Agent, data?: Subscription) {
  const head = el("sub-provider", logo(agent));
  head.append(agent);
  if (data?.plan && data.plan !== "unknown") {
    const plan = el("", "", "span");
    plan.textContent = data.plan === "prolite" ? "Pro Lite" : data.plan;
    head.append(plan);
  }
  if (data?.limits?.length) head.append(el("sub-note", "осталось"));
  section.replaceChildren(head);
  if (!data?.limits?.length) {
    section.append(
      el(
        "sub-empty",
        !live
          ? "Недоступно в демо"
          : data?.reason === "unsupported"
            ? "Эта версия клиента не сообщает лимиты"
            : data?.reason === "temporary"
              ? "Не удалось обновить. Повторю через 10 с"
              : data
                ? "Нет данных о лимитах"
                : "Загружаю…",
      ),
    );
    return;
  }
  for (const row of data.limits) {
    const left = 100 - clamp(row.used);
    const line = el("sub-line");
    line.append([row.name, period(row.minutes)].filter(Boolean).join(" · "));
    const value = el("", "", "strong");
    value.textContent = percent.format(left) + "%";
    value.ariaLabel = "Осталось " + value.textContent;
    line.append(value);
    const meter = el("sub-meter", "<i></i>");
    meter.setAttribute("aria-hidden", "true");
    (meter.firstChild as HTMLElement).style.width = left + "%";
    meter.dataset.level = level(left);
    section.append(line, meter);
    if (!Number.isFinite(row.reset) || !Number.isFinite(+new Date(row.reset! * 1000))) continue;
    const detail = el("sub-detail");
    const relative = el("", "", "span");
    relative.textContent = countdown(row.reset!);
    detail.append("Сброс " + date.format(row.reset! * 1000), relative);
    section.append(detail);
  }
}

function usageRing(agent: Agent) {
  const button = btn(null, agent, null, "subscription-ring");
  button.dataset.agent = agent;
  button.innerHTML =
    `<svg class="sub-dial" viewBox="0 0 26 26" aria-hidden="true">
    <circle cx="13" cy="13" r="11.5" pathLength="100" />
    <circle class="sub-fill" cx="13" cy="13" r="11.5" pathLength="100" transform="rotate(-90 13 13)" />
  </svg>` + logo(agent);
  const left = el("sub-left", "", "span");
  button.append(left);
  const fill = button.querySelector<SVGElement>(".sub-fill")!;
  function render(data?: Subscription) {
    const limit = shortestLimit(data?.limits || []);
    const remaining = limit ? 100 - clamp(limit.used) : 0;
    button.classList.toggle("unknown", !limit);
    button.dataset.level = limit ? level(remaining) : "";
    fill.style.strokeDashoffset = String(100 - remaining);
    fill.style.opacity = remaining ? "1" : "0";
    left.textContent = limit ? Math.round(remaining) + "%" : "";
    const label = limit
      ? period(limit.minutes) + " · осталось " + percent.format(remaining) + "%"
      : !live || data
        ? "Нет данных об общем лимите"
        : "Загружаю лимиты";
    button.ariaLabel = agent + " · " + label;
  }
  render();
  return { button, render };
}

export function subscriptionUsage() {
  const controls = el("subscription-controls");
  const popup = el("subscription-popup");
  popup.id = "subscription-limits";
  popup.popover = "manual";
  popup.setAttribute("role", "region");
  popup.setAttribute("aria-live", "polite");

  let compact = false,
    pinned = false,
    active: HTMLButtonElement | null | undefined;
  const providers = sources.map((agent) => {
    const ring = usageRing(agent);
    const section = el("sub-section");
    section.dataset.agent = agent;
    const source = subscriptionData(agent, (data) => {
      ring.render(data);
      if (active && section.parentElement === popup) draw(section, agent, data);
    });
    return { agent, button: ring.button, section, source };
  });
  const buttons = providers.map((p) => p.button);
  controls.append(...buttons);
  function watch() {
    for (const { source } of providers) source.watch(active ? true : "calm");
  }
  const codex = providers.find((p) => p.agent === "Codex")!;
  window.addEventListener("forma-codex-usage", () => codex.source.invalidate());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hide();
    else watch();
  });

  function position() {
    const r = controls.getBoundingClientRect();
    const left = compact ? r.right + 18 : r.left;
    const bottom = compact ? innerHeight - 10 : r.top - 7;
    popup.style.left = Math.max(8, Math.min(innerWidth - popup.offsetWidth - 8, left)) + "px";
    popup.style.bottom = innerHeight - bottom + "px";
    popup.style.maxHeight = Math.max(80, bottom - 8) + "px";
  }
  function show(button?: HTMLButtonElement) {
    cancelHover();
    if (
      !button?.isConnected ||
      active === button ||
      document.querySelector(".appearance-popup:popover-open")
    )
      return;
    if (active) active.ariaExpanded = "false";
    active = button;
    button.ariaExpanded = "true";
    popup.ariaLabel = "Лимиты " + button.dataset.agent;
    const { section, agent, source } = providers.find((p) => button === p.button)!;
    draw(section, agent, source.data);
    popup.replaceChildren(section);
    if (!popup.matches(":popover-open")) popup.showPopover();
    position();
    watch();
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
  }
  function hide() {
    cancelHover();
    pinned = false;
    if (!active) return;
    active.ariaExpanded = "false";
    active = null;
    if (popup.matches(":popover-open")) popup.hidePopover();
    watch();
    window.removeEventListener("resize", position);
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
  }
  function outside(e: PointerEvent) {
    if (!popup.contains(e.target as Node) && !controls.contains(e.target as Node)) hide();
  }
  function escape(e: KeyboardEvent) {
    if (e.key === "Escape") hide();
  }
  const cancelHover = hoverPopover(controls, popup, {
    show: () => show(buttons.find((b) => b.matches(":hover"))),
    hide,
    pinned: () => pinned || active?.matches(":focus-visible"),
    openDelay: 100,
    closeDelay: 180,
  });
  for (const button of buttons) {
    delete button.dataset.tip;
    button.ariaExpanded = "false";
    button.setAttribute("aria-controls", popup.id);
    button.onpointerenter = (event) => {
      if (event.pointerType === "mouse" && !event.buttons && active && !pinned) show(button);
    };
    button.onfocus = () => {
      if (button.matches(":focus-visible")) show(button);
    };
    button.onblur = (event) => {
      if (popup.matches(":active") || (pinned && !event.relatedTarget)) return;
      if (active === button && !captureExit(event)) hide();
    };
    button.onclick = () => {
      if (pinned && active === button) return hide();
      show(button);
      pinned = active === button;
    };
  }
  watch();
  popup.ontoggle = (e) => {
    if (e.newState === "closed" && !popup.matches(":popover-open")) hide();
  };
  return {
    controls,
    popup,
    setCompact(value: boolean) {
      if (value === compact) return;
      compact = value;
      hide();
    },
  };
}
