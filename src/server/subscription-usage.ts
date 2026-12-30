import type { Limit, Subscription, Wire } from "../shared/types.ts";
import { claudeEnvironment } from "./claude/claude-account.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";

export function claudeLimits(response: Wire): Limit[] {
  const rates = response?.rate_limits;
  if (!response?.rate_limits_available || !rates) return [];
  const limits: Limit[] = [];
  function add(row: Wire, minutes: number, name?: string) {
    if (!Number.isFinite(row?.utilization)) return;
    const reset = Date.parse(row.resets_at);
    limits.push({
      used: row.utilization,
      minutes,
      name,
      reset: Number.isFinite(reset) ? reset / 1000 : undefined,
    });
  }
  add(rates.five_hour, 300);
  add(rates.seven_day, 10080);
  for (const row of rates.model_scoped || []) {
    if (typeof row.display_name === "string") add(row, 10080, row.display_name);
  }
  for (const [key, label] of [
    ["seven_day_opus", "Opus"],
    ["seven_day_sonnet", "Sonnet"],
    ["seven_day_oauth_apps", "OAuth"],
  ]) {
    if (!limits.some((x) => x.name?.toLowerCase().includes(label.toLowerCase())))
      add(rates[key], 10080, label);
  }
  return limits;
}

// Only a control request. No conversation, tool access, MCP or transcript scan.
export async function claudeSubscription(): Promise<Subscription> {
  const { stdout } = await promisify(execFile)("/usr/bin/which", ["claude"]);
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), 12000);
  async function* idle() {
    await new Promise((resolve) =>
      abortController.signal.addEventListener("abort", resolve, { once: true }),
    );
  }
  const env = claudeEnvironment();
  let sdk;
  try {
    sdk = query({
      prompt: idle(),
      options: {
        env,
        abortController,
        pathToClaudeCodeExecutable: stdout.trim(),
        persistSession: false,
        settingSources: [],
        tools: [],
        permissionMode: "dontAsk",
        extraArgs: { "safe-mode": null, "strict-mcp-config": null, "no-chrome": null },
      },
    });
    await sdk.initializationResult();
    if (typeof sdk.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== "function")
      return { limits: [], reason: "unsupported" };
    const data = await sdk.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
      skipBehaviors: true,
    });
    return { plan: data.subscription_type, limits: claudeLimits(data) };
  } finally {
    clearTimeout(timer);
    abortController.abort();
    sdk?.close();
  }
}

export function cachedSubscription(read: () => Promise<Subscription>): () => Promise<Subscription> {
  let current: Promise<Subscription> | undefined,
    expires = 0;
  return () => {
    if (!current || Date.now() >= expires) {
      expires = Infinity;
      current = Promise.resolve()
        .then(read)
        .catch((): Subscription => ({ limits: [], reason: "temporary" }))
        .then((data) => {
          expires = Date.now() + (data.limits.length ? 60000 : 10000);
          for (const row of data.limits)
            if (row.reset! * 1000 > Date.now()) expires = Math.min(expires, row.reset! * 1000);
          return data;
        });
    }
    return current;
  };
}
