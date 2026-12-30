import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { msg } from "../../shared/i18n/text.ts";

export function claudeEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN|CLAUDECODE|CLAUDE_CODE_USE_|OPENAI_API_KEY|CODEX_)/.test(
        key,
      )
    )
      delete env[key];
  return env;
}

export async function claudeStatus() {
  try {
    const { stdout } = await promisify(execFile)("claude", ["auth", "status", "--json"], {
      env: claudeEnvironment(),
      timeout: 10000,
    });
    const account = JSON.parse(stdout);
    return account.loggedIn === true && account.authMethod === "claude.ai";
  } catch {
    return false;
  }
}

// Name the login or the limit only when that is what stopped the answer.
export function claudeTrouble(status: unknown, kind?: unknown) {
  if (status === 401 || (kind === "authentication_failed" && status !== 403))
    return msg("Claude Code needs you to sign in again");
  if (status === 429 || kind === "rate_limit")
    return msg("You've reached the Claude Code limit. Check when it resets.");
}
