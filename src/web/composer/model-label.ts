import { ZapFilled } from "../ui/icons.ts";
import { el, ic, logo } from "../ui/ui.ts";
import { connection } from "../sessions/connection.ts";
import type { Agent } from "../../shared/types.ts";
import "./model-label.css";

export function modelLabel(agent: Agent, model: string, effort?: string, fast = false) {
  const label = el("model-label", "", "span");
  const entry = connection.models?.find((m) => m.id.toLowerCase() === model.toLowerCase());
  const name = (entry?.name || model)
    .replace(/^gpt-/i, "")
    .replace(/-astra\b/i, "-Astra")
    .replace(
      /^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d{1,2})(?:-\d{8})?$/i,
      (_, family, major, minor) =>
        family[0].toUpperCase() + family.slice(1) + " " + major + "." + minor,
    );
  label.innerHTML = logo(agent);
  const title = el("picked-name", "", "span");
  title.textContent = name;
  label.append(title);
  if (effort) {
    const level = el("picked-level", "", "span");
    level.textContent = effort;
    label.append(level);
  }
  if (fast) label.insertAdjacentHTML("beforeend", ic(ZapFilled, 13));
  return label;
}
