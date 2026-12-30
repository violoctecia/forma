import type { Frame, LiveWork, Wire } from "../../shared/types.ts";
import { codexApproval, type Ask } from "../access-server.ts";
import { whileAsking } from "../sessions/open-steps.ts";
import type { codexTasks } from "../sessions/running-tasks.ts";
import type { Connection } from "./codex-connection.ts";
import { codexElicitation, codexQuestions, type RequestId } from "./codex-input.ts";
import { msg } from "../../shared/i18n/text.ts";

// What the parts of one Codex answer share.
export interface CodexTurn {
  threadId?: string;
  turnId?: string;
  done: boolean;
  work: LiveWork;
}
interface Options {
  turn: CodexTurn;
  connection: Connection;
  event(frame: Frame): void;
  ask: Ask;
  reportStep(work: LiveWork): unknown;
  tracker: ReturnType<typeof codexTasks> | null;
  cwd: string;
  patches: Map<string, Wire[]>;
}
type Controller = AbortController & { childId?: string };

const nobody: Ask = async () => false;
const isLegacy = (method: string) =>
  method === "execCommandApproval" || method === "applyPatchApproval";
export const unavailable = (id: RequestId) => ({
  id,
  error: { code: -32601, message: "Interactive request unavailable in Forma" },
});

// The answer to a request that nobody can see. Undefined when it is unknown.
export async function refuseCodex(
  method: string,
  p: Wire,
  cwd: string,
): Promise<object | undefined> {
  if (method === "item/tool/requestUserInput") return { answers: {} };
  if (method === "mcpServer/elicitation/request")
    return { action: "cancel", content: null, _meta: null };
  if (isLegacy(method)) return { decision: "abort" };
  if (method.endsWith("/requestApproval")) return codexApproval(method, p, nobody, cwd, undefined);
}

// Everything Codex and its subagents ask the user during an answer.
export function codexRequests({
  turn,
  connection,
  event,
  ask: askUser,
  reportStep,
  tracker,
  cwd,
  patches,
}: Options) {
  const questions = codexQuestions(event);
  const requests = new Map<RequestId, Controller>();
  // Only accept descendants announced in the current, verified parent turn.
  const children = new Map<string, { parent: string; turn?: string }>();

  function forgetChild(id: string) {
    if (!children.delete(id)) return;
    tracker?.notify(
      "item/completed",
      {
        threadId: turn.threadId,
        item: { type: "subAgentActivity", kind: "completed", agentThreadId: id },
      },
      turn.threadId!,
    );
    for (const [requestId, controller] of requests)
      if (controller.childId === id) {
        controller.abort();
        questions.cancel(requestId);
        requests.delete(requestId);
      }
    for (const [key, child] of children) if (child.parent === id) forgetChild(key);
  }
  function trackChildren(method: string, p: Wire) {
    const { threadId, turnId } = turn;
    const child = children.get(p?.threadId);
    if (child && method === "turn/started" && !child.turn) child.turn = p.turn?.id;
    if (child && method === "turn/completed" && child.turn === p.turn?.id) forgetChild(p.threadId);
    if (
      ["item/started", "item/completed"].includes(method) &&
      p?.item?.type === "subAgentActivity" &&
      p.turnId &&
      (p.threadId === threadId ? p.turnId === turnId : child?.turn === p.turnId)
    ) {
      const target = p.item.agentThreadId;
      if (p.item.kind === "started" && target && target !== threadId && !children.has(target)) {
        children.set(target, { parent: p.threadId });
        if (child) tracker?.notify(method, { threadId, item: p.item }, threadId!);
      } else if (
        ["completed", "interrupted"].includes(p.item.kind) &&
        children.get(target)?.parent === p.threadId
      )
        forgetChild(target);
    }
  }
  function answer(id: RequestId, method: string, p: Wire) {
    const { threadId, turnId, work } = turn;
    const legacy = isLegacy(method);
    const target = legacy ? p?.conversationId : p?.threadId;
    const child = children.get(p?.threadId);
    const active =
      !connection.closed &&
      !turn.done &&
      threadId &&
      (target === threadId
        ? !turnId || !p.turnId || p.turnId === turnId
        : !legacy && child && p.turnId && child.turn === p.turnId);
    const controller: Controller = new AbortController();
    if (active && child) controller.childId = target;
    const ask: Ask = active
      ? (title, detail) =>
          askUser(child ? msg("Subagent · {title}", { title }) : title, detail, controller.signal)
      : nobody;
    let reply: Promise<object>;
    if (method === "item/tool/requestUserInput") {
      reply = active ? questions.ask(id, p) : Promise.resolve({ answers: {} });
    } else if (method === "mcpServer/elicitation/request") {
      reply = active
        ? codexElicitation(p, ask)
        : Promise.resolve({ action: "cancel", content: null, _meta: null });
    } else if (legacy && (!active || !turnId)) {
      reply = Promise.resolve({ decision: "abort" });
    } else if (legacy || method.endsWith("/requestApproval")) {
      reply = whileAsking(work, p.itemId, () =>
        codexApproval(method, p, ask, cwd, patches.get(p.itemId)),
      );
      reportStep(work);
      reply.then(
        () => reportStep(turn.work),
        () => {},
      );
    } else {
      connection.send(unavailable(id));
      return;
    }
    requests.set(id, controller);
    reply
      .then((result) => {
        if (!connection.closed && !turn.done && !controller.signal.aborted)
          connection.send({ id, result });
      })
      .catch(() => {
        if (!connection.closed && !turn.done)
          connection.send({ id, error: { code: -32602, message: "Invalid Codex request" } });
      })
      .finally(() => requests.delete(id));
  }
  // Somebody else has answered, or Codex no longer needs it.
  function resolved(id: RequestId) {
    requests.get(id)?.abort();
    questions.cancel(id);
  }
  function close() {
    questions.close();
    for (const signal of requests.values()) signal.abort();
    requests.clear();
  }
  return {
    trackChildren,
    answer,
    resolved,
    isFromChild: (p: Wire) =>
      children.has(p?.threadId) && requests.get(p.requestId)?.childId === p.threadId,
    close,
    reset() {
      close();
      for (const id of children.keys()) forgetChild(id);
    },
  };
}
