import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { lstat } from "node:fs/promises";
import type { Limit, ModelInfo, Settings, Usage, Wire } from "../../shared/types.ts";
import type { Rpc } from "./codex-spare.ts";

// A leftover file does not mean the thread is open. Probe a shared reader
// lock, without creating files, writing to them or waiting for the writer.
// "held": a process has the thread open. "free": its writer is gone, but Codex
// did not get to clean up. Undefined: no lock file or no answer, so no evidence.
export async function writerState(home: string, uid: string): Promise<string | undefined> {
  const file = join(home, "thread-writer-locks", uid + ".lock");
  if (!(await lstat(file).catch(() => null))?.isFile()) return;
  try {
    const { stdout } = await promisify(execFile)(
      "/usr/bin/perl",
      [
        "-MFcntl=:flock",
        "-e",
        'open my $f, "<", $ARGV[0] or exit 0; print flock($f,LOCK_SH|LOCK_NB) ? "free" : $!{EWOULDBLOCK} ? "held" : ""',
        file,
      ],
      { timeout: 1200 },
    );
    return stdout || undefined;
  } catch {
    return;
  }
}

export function limitsFrom(limits: Wire): Limit[] {
  return [limits?.primary, limits?.secondary]
    .filter(Boolean)
    .map((x) => ({
      used: x.usedPercent ?? x.used_percent,
      minutes: x.windowDurationMins ?? x.window_minutes,
      reset: x.resetsAt ?? x.resets_at,
    }))
    .filter((x) => Number.isFinite(x.used) && Number.isFinite(x.minutes));
}

// A rolling update may include only one allowance, or a separate quota for
// a model. Never let that replace the main subscription's other window.
export function mergeCodexLimits(previous: Limit[] = [], update: Wire): Limit[] {
  const id = update?.limitId ?? update?.limit_id;
  if (!update || (id && id !== "codex")) return previous;
  const rows = limitsFrom(update);
  if (!rows.length) return previous;
  const result = new Map(previous.map((x) => [x.minutes, x]));
  for (const row of rows) result.set(row.minutes, row);
  return [...result.values()].sort((a, b) => a.minutes - b.minutes);
}

export function codexFailure(
  error: Wire,
  limits: Pick<Limit, "used" | "reset">[] = [],
  now = Date.now(),
): string | undefined {
  const code = error?.codexErrorInfo ?? error?.codex_error_info;
  switch (code) {
    case "context_window_exceeded":
    case "contextWindowExceeded":
      return "Окно контекста заполнено. Попробуй /compact или открой новый чат.";
    case "model_not_found":
    case "modelNotFound":
      return "Эта модель Codex недоступна. Выбери другую в настройках чата.";
    case "usage_limit_exceeded":
    case "usageLimitExceeded": {
      const exhausted = limits.filter(
        (x) => x.used >= 100 && (!Number.isFinite(x.reset) || x.reset! * 1000 > now),
      );
      const last = Math.max(...exhausted.map((x) => x.reset!)) * 1000;
      if (!Number.isFinite(new Date(last).getTime())) return "Лимит Codex исчерпан. Проверь Usage.";
      const formatted = new Date(last).toLocaleString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      return "Лимит Codex исчерпан. Сброс " + formatted + ".";
    }
    default:
      return error?.message;
  }
}
export function tokenUsage(data: Wire): Usage | undefined {
  const last = data?.last ?? data?.last_token_usage;
  if (!last) return;
  const total = data.total ?? data.total_token_usage;
  return {
    used: last.totalTokens ?? last.total_tokens,
    window: data.modelContextWindow ?? data.model_context_window,
    input: last.inputTokens ?? last.input_tokens,
    cached: last.cachedInputTokens ?? last.cached_input_tokens,
    output: last.outputTokens ?? last.output_tokens,
    outputTotal: total?.outputTokens ?? total?.output_tokens,
    reasoning: last.reasoningOutputTokens ?? last.reasoning_output_tokens,
    total: total?.totalTokens ?? total?.total_tokens,
  };
}
export async function modelsFrom(rpc: Rpc): Promise<ModelInfo[]> {
  const out: ModelInfo[] = [];
  const visited = new Set<string | undefined>();
  let cursor: string | undefined;
  do {
    if (visited.has(cursor)) throw Error("Codex повторил страницу моделей");
    visited.add(cursor);
    const page: Wire = await rpc("model/list", {
      limit: 100,
      includeHidden: false,
      cursor,
    });
    for (const m of page.data)
      if (!m.hidden)
        out.push({
          id: m.model,
          name: m.displayName || m.model,
          default: m.isDefault,
          effort: m.defaultReasoningEffort,
          efforts: m.supportedReasoningEfforts.map((e: Wire) => e.reasoningEffort),
          images: !m.inputModalities || m.inputModalities.includes("image"),
          fast:
            m.serviceTiers?.some((t: Wire) => t.id === "priority") ||
            m.additionalSpeedTiers?.includes("fast"),
          tier: m.defaultServiceTier,
        });
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

// model/list describes the catalog. A fresh thread also inherits the
// local Codex config. Expose only choices that the model actually offers.
export async function configuredModels(rpc: Rpc): Promise<ModelInfo[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const [list, config] = await Promise.all([
      modelsFrom(rpc),
      Promise.race([
        Promise.resolve()
          .then(() => rpc("config/read", { includeLayers: false }))
          .then((result) => result?.config)
          .catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 1800);
        }),
      ]),
    ]);
    if (!config) return list;
    const preferred = list.find((m) => m.id === config.model);
    for (const model of list) {
      if (preferred) model.default = model === preferred;
      if (model.default && model.efforts.includes(config.model_reasoning_effort))
        model.effort = config.model_reasoning_effort;
      if (!model.fast) continue;
      if (["fast", "priority"].includes(config.service_tier)) model.tier = "priority";
      else if (config.service_tier === "default") model.tier = "default";
    }
    return list;
  } finally {
    clearTimeout(timer);
  }
}

export async function preferences(
  rpc: Rpc,
  prefs: Settings | undefined,
  images: string[],
  nativeModel?: string,
): Promise<Settings> {
  if (!prefs && !images.length) return {};
  const selected = prefs?.model ?? nativeModel;
  const list = selected ? await modelsFrom(rpc) : await configuredModels(rpc);
  const current = selected ? list.find((m) => m.id === selected) : list.find((m) => m.default);
  if (
    !current ||
    (prefs &&
      (!current.efforts.includes(prefs.effort!) ||
        ![undefined, "default", ...(current.fast ? ["priority"] : [])].includes(prefs.serviceTier)))
  )
    throw Error("Проверь модель и уровень размышления");
  if (images.length && !current.images) throw Error("Модель не принимает изображения");
  if (!prefs) return {};
  return {
    model: current.id,
    effort: prefs.effort,
    serviceTier: prefs.serviceTier,
  };
}
export function checkImages(images: unknown = []): string[] {
  if (!Array.isArray(images) || images.length > 6) throw Error("Можно приложить до 6 изображений");
  let size = 0;
  return images.map((url) => {
    if (
      typeof url !== "string" ||
      !/^data:image\/(?:png|jpeg|webp|gif);base64,[\w+/]+={0,2}$/.test(url)
    )
      throw Error("Поддерживаются PNG, JPEG, WebP и GIF");
    const [prefix, data] = url.split(","),
      bytes = Buffer.from(data, "base64");
    const mime = prefix.slice(5, -7);
    if (
      bytes.toString("base64") !== data ||
      !(
        {
          "image/png": bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
          "image/jpeg": bytes.subarray(0, 3).toString("hex") === "ffd8ff",
          "image/webp":
            bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP",
          "image/gif": ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)),
        } as Record<string, boolean>
      )[mime]
    )
      throw Error("Неверный формат изображения");
    size += bytes.length;
    if (size > 12 * 1024 * 1024) throw Error("Общий объём изображений — до 12 МБ");
    return url;
  });
}
