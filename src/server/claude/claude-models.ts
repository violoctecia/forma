import { query, resolveSettings } from "@anthropic-ai/claude-agent-sdk";
import type {
  ModelInfo as ClaudeModel,
  Options,
  Query,
  SDKControlInitializeResponse,
  Settings as ClaudeSettings,
} from "@anthropic-ai/claude-agent-sdk";
import type { ModelInfo, Settings } from "../../shared/types.ts";
import { msg } from "../../shared/i18n/text.ts";

type Catalog = Pick<SDKControlInitializeResponse, "fast_mode_disabled_reason"> & {
  models?: (Pick<ClaudeModel, "value"> & Partial<ClaudeModel>)[];
};
type Defaults = Pick<
  ClaudeSettings,
  "model" | "modelSettings" | "effortLevel" | "maxEffortLevel" | "fastMode"
>;

const levels: NonNullable<Options["effort"]>[] = ["low", "medium", "high", "xhigh", "max"];
const catalogs = new Map<string | undefined, { promise: Promise<ModelInfo[]>; expires: number }>();

export function claudeModelsFrom(info: Catalog, defaults: Defaults = {}): ModelInfo[] {
  const rows = info.models || [];
  const fallback = rows.find((x) => x.value === "default")?.resolvedModel;
  const configured = rows.find((x) => x.value === defaults.model)?.resolvedModel || defaults.model;
  const models = new Map<string | undefined, ModelInfo>();
  for (const row of rows) {
    if (row.value === "default") continue;
    const id = row.resolvedModel || row.value;
    if (!id || models.has(id)) continue;
    const local = defaults.modelSettings?.[id] || defaults.modelSettings?.[row.value];
    const cap = levels.indexOf((local?.maxEffortLevel ?? defaults.maxEffortLevel)!);
    const efforts = levels.filter(
      (x, i) =>
        row.supportsEffort && row.supportedEffortLevels?.includes(x) && (cap < 0 || i <= cap),
    );
    const effort = local?.effortLevel ?? defaults.effortLevel;
    const fast =
      !!row.supportsFastMode &&
      (!info.fast_mode_disabled_reason || info.fast_mode_disabled_reason === "sdk_opt_in_required");
    models.set(id, {
      id,
      name: row.displayName || id,
      efforts,
      effort: efforts.includes(effort!) ? effort : undefined,
      fast,
      tier: fast && defaults.fastMode === true ? "priority" : "default",
    });
  }
  const preferred = models.get(configured) || models.get(fallback);
  if (preferred) preferred.default = true;
  return [...models.values()];
}

// No prompt, session history, project hooks or MCP processes for discovery.
async function discover(options: Options) {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), 12000);
  async function* idle() {
    await new Promise((resolve) =>
      abortController.signal.addEventListener("abort", resolve, { once: true }),
    );
  }
  let sdk: Query | undefined;
  try {
    sdk = query({
      prompt: idle(),
      options: {
        ...options,
        abortController,
        persistSession: false,
        strictMcpConfig: true,
        settings: { disableAllHooks: true },
        tools: [],
      },
    });
    const [info, settings] = await Promise.all([
      sdk.initializationResult(),
      resolveSettings({ cwd: options.cwd, settingSources: options.settingSources }),
    ]);
    const models = claudeModelsFrom(info, settings.effective);
    if (!models.length) throw Error(msg("Claude Code did not return a list of models"));
    return models;
  } finally {
    clearTimeout(timer);
    abortController.abort();
    sdk?.close();
  }
}

export function claudeModels(options: Options) {
  const key = options.cwd;
  const cached = catalogs.get(key);
  if ((cached?.expires as number) > Date.now()) return cached!.promise;
  const promise = discover(options).catch((error) => {
    catalogs.delete(key);
    throw error;
  });
  catalogs.set(key, { promise, expires: Date.now() + 60000 });
  return promise;
}

export function claudeSelection(models: ModelInfo[], settings?: Settings) {
  if (!settings) return {};
  const m = models.find((x) => x.id === settings.model);
  if (!m) throw Error(msg("This Claude model is unavailable. Choose another model."));
  const { effort, serviceTier } = settings;
  if (effort != null && !m.efforts.includes(effort))
    throw Error(msg("This reasoning effort is unavailable for the selected Claude model."));
  if (serviceTier != null && (!m.fast || !["default", "priority"].includes(serviceTier)))
    throw Error(msg("This speed is unavailable for the selected Claude model."));
  return {
    model: m.id,
    ...(effort ? { effort } : {}),
    ...(serviceTier != null ? { settings: { fastMode: serviceTier === "priority" } } : {}),
  };
}
