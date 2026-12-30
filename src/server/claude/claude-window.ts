import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { children } from "../sessions/folders.ts";
import type { Wire } from "../../shared/types.ts";

type Environment = Record<string, string | undefined>;
export type WindowOf = (model?: string) => number | undefined;

export async function windowResolver(
  home = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
  env: Environment = process.env,
): Promise<WindowOf> {
  let config: Wire;
  try {
    config = JSON.parse(await readFile(join(home, "settings.json"), "utf8"));
  } catch {}
  const read = (k: string) => env[k] ?? config?.env?.[k];
  const disabled = (k: string) => /^(true|yes|on|1)$/i.test(String(read(k)));
  const valid = (n: Wire) =>
    /^\d+$/.test(String(n)) && +n >= 100000 && +n <= 1000000 ? +n : undefined;
  return (model) => {
    if (
      config?.autoCompactEnabled === false ||
      disabled("DISABLE_AUTO_COMPACT") ||
      disabled("DISABLE_COMPACT")
    )
      return;
    const value = read("CLAUDE_CODE_AUTO_COMPACT_WINDOW");
    if (value != null) return valid(value);
    const local = config?.modelSettings?.[model!]?.autoCompactWindow;
    return local === "auto" ? undefined : (valid(local) ?? valid(config?.autoCompactWindow));
  };
}
export async function compactWindow(home?: string, env?: Environment, model?: string) {
  return (await windowResolver(home, env))(model);
}

export function claudeWindows(claudeHome: string) {
  // Imported transcripts contain token counts but omit the model window.
  let windows: Map<string, number | undefined>,
    resolveWindow: WindowOf,
    refreshWindowsAt = 0;
  return async function claudeWindow(model?: string) {
    if (!model) return;
    if (Date.now() >= refreshWindowsAt) {
      const root = join(claudeHome, "cache", "model-catalog");
      const limits = new Map<string, number | undefined>();
      for (const f of await children(root).catch(() => [])) {
        if (!f.isFile() || !f.name.endsWith("-cc.json")) continue;
        try {
          const data = JSON.parse(await readFile(join(root, f.name), "utf8"));
          for (const entry of data.catalog.config.models) {
            const max = entry.runtime?.max_input_tokens;
            if (!Number.isSafeInteger(max) || max <= 0) continue;
            // Multiple accounts can have different limits. Avoid guessing.
            if (limits.has(entry.id) && limits.get(entry.id) !== max)
              limits.set(entry.id, undefined);
            else limits.set(entry.id, max);
          }
        } catch {
          /* Missing or incomplete cache is valid. */
        }
      }
      resolveWindow = await windowResolver(claudeHome);
      windows = limits;
      refreshWindowsAt = Date.now() + 30000;
    }
    const configuredWindow = resolveWindow(model);
    const max = windows.get(model);
    return configuredWindow && (!max || configuredWindow <= max)
      ? { window: configuredWindow, autoCompact: true }
      : { window: max };
  };
}
