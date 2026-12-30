import { randomUUID } from "node:crypto";
import type { AccessMode, Frame, Wire } from "../shared/types.ts";
import type { AnswerStream } from "./sessions/turn-stream.ts";
import { msg } from "../shared/i18n/text.ts";

export type Emit = (frame: Frame) => void;
export type Ask = (title: string, detail: string, signal?: AbortSignal) => Promise<boolean>;
// "locked" is for turns that another program owns.
export type Mode = AccessMode | "locked";
export interface Policy {
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  approvalPolicy: string | { granular: Record<string, boolean> };
  approvalsReviewer: "user" | "auto_review";
}
export interface ApprovalReply {
  decision?: string | { denied: { rejection: string } };
  permissions?: Wire;
  scope?: "turn";
}

const pending = new Map<string, (allow: boolean) => void>();
export function decide(id: string, allow: unknown): boolean {
  if (typeof allow !== "boolean" || !pending.has(id)) return false;
  pending.get(id)!(allow);
  return true;
}

// Each request has a single-use capability, held only by the initiating stream.
export function approvalChannel(
  res: Pick<AnswerStream, "destroyed" | "writableEnded" | "once" | "off"> | null,
  event: Emit,
  mode: Mode,
): { ask: Ask; close: () => void } {
  const active = new Set<string>();
  const close = () => {
    for (const id of active) decide(id, false);
    res?.off("close", close);
  };
  res?.once("close", close);
  function ask(title: string, detail: string, signal?: AbortSignal): Promise<boolean> {
    if (!res || res.destroyed || res.writableEnded || signal?.aborted || mode === "locked")
      return Promise.resolve(false);
    const id = randomUUID();
    return new Promise<boolean>((resolve) => {
      const deny = () => decide(id, false);
      const timer = setTimeout(() => {
        if (!res.destroyed && !res.writableEnded)
          event({ notice: msg("The approval timed out. The action was declined.") });
        deny();
      }, 180000);
      signal?.addEventListener("abort", deny, { once: true });
      active.add(id);
      pending.set(id, (allowed) => {
        pending.delete(id);
        active.delete(id);
        signal?.removeEventListener("abort", deny);
        clearTimeout(timer);
        resolve(allowed);
        if (!res.destroyed && !res.writableEnded) event({ approvalClosed: id });
      });
      event({ approval: { id, title, detail } });
    });
  }
  return { ask, close };
}

export function codexPolicy(mode: string): Policy {
  switch (mode) {
    case "locked":
      return { sandbox: "read-only", approvalPolicy: "on-request", approvalsReviewer: "user" };
    case "ask":
      return { sandbox: "read-only", approvalPolicy: "untrusted", approvalsReviewer: "user" };
    case "edit":
      return {
        sandbox: "workspace-write",
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
      };
    case "auto":
      return {
        sandbox: "workspace-write",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
      };
    case "full":
      return {
        sandbox: "danger-full-access",
        approvalsReviewer: "user",
        approvalPolicy: {
          granular: {
            mcp_elicitations: true,
            request_permissions: false,
            rules: false,
            sandbox_approval: false,
            skill_approval: false,
          },
        },
      };
    default:
      throw Error(msg("Unknown access mode"));
  }
}

export async function codexApproval(
  method: string,
  p: Wire,
  ask: Ask,
  cwd: string,
  changes?: Wire[],
): Promise<ApprovalReply> {
  if (method === "execCommandApproval" || method === "applyPatchApproval") {
    const file = method === "applyPatchApproval";
    const files = Object.entries<Wire>(p.fileChanges || {});
    if (file ? !files.length : !Array.isArray(p.command) || !p.command.length)
      return { decision: "abort" };
    const detail = [
      p.cwd || cwd,
      p.reason,
      file &&
        p.grantRoot &&
        msg("Requests write access until the end of the session: {path}", { path: p.grantRoot }),
      file
        ? files
            .map(([path, change]) =>
              [
                change?.type,
                path,
                change?.move_path && "→ " + change.move_path,
                change?.unified_diff || change?.content,
              ]
                .filter(Boolean)
                .join("\n"),
            )
            .join("\n\n")
        : JSON.stringify(p.command),
    ]
      .filter(Boolean)
      .join("\n");
    const allow = await ask(
      file ? msg("Allow file changes?") : msg("Allow this Codex command?"),
      detail,
    );
    return {
      decision: allow ? "approved" : { denied: { rejection: "User declined the request." } },
    };
  }
  if (method === "item/permissions/requestApproval") {
    const ok =
      p.permissions &&
      (await ask(
        msg("Additional permissions until the end of the answer"),
        JSON.stringify({ cwd, reason: p.reason, permissions: p.permissions }, null, 2),
      ));
    return { permissions: ok ? p.permissions : {}, scope: "turn" };
  }
  const file = method === "item/fileChange/requestApproval";
  const command = method === "item/commandExecution/requestApproval";
  const detail = [
    p.cwd || cwd,
    p.reason,
    file &&
      p.grantRoot &&
      msg("Requests write access until the end of the session: {path}", { path: p.grantRoot }),
    file && changes?.map((x) => [x.path, x.diff].filter(Boolean).join("\n")).join("\n"),
    p.command,
    p.networkApprovalContext && JSON.stringify(p.networkApprovalContext),
    p.additionalPermissions && JSON.stringify(p.additionalPermissions, null, 2),
  ]
    .filter(Boolean)
    .join("\n");
  const title = file
    ? msg("Allow file changes?")
    : p.kind === "writeStdin"
      ? msg("Allow input to a running terminal?")
      : msg("Allow this Codex action?");
  const allowed =
    (file || (command && (p.command || p.networkApprovalContext))) &&
    (!p.availableDecisions || p.availableDecisions.includes("accept")) &&
    (await ask(title, detail));
  return {
    decision: allowed
      ? "accept"
      : p.availableDecisions && !p.availableDecisions.includes("decline")
        ? "cancel"
        : "decline",
  };
}
