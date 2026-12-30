import { randomUUID } from "node:crypto";
import type { Wire } from "../../shared/types.ts";
import type { Ask, Emit } from "../access-server.ts";
import { msg } from "../../shared/i18n/text.ts";

// Codex numbers its requests. Claude's questions get a symbol.
export type RequestId = string | number | symbol;
export interface Answers {
  answers: Record<string, { answers: string[] }>;
}
export interface Questions {
  ask(requestId: RequestId, params: { questions?: Wire }): Promise<Answers>;
  cancel(requestId: RequestId): void;
  close(): void;
}
export interface Elicitation {
  action: "accept" | "decline" | "cancel";
  content: Record<string, string> | null;
  _meta: null;
}

// Expose a single-use capability to the local UI. Native request and question
// IDs never have to be echoed back by the browser. A closed turn has no owner.
const requests = new Map<string, (answers: Wire) => boolean>();
export const answerCodex = (id: string, answers: unknown): boolean =>
  requests.get(id)?.(answers) ?? false;

export function codexQuestions(event: Emit): Questions {
  const active = new Map<RequestId, () => void>();
  function ask(requestId: RequestId, params: { questions?: Wire }): Promise<Answers> {
    const list: Wire = params.questions;
    if (
      !Array.isArray(list) ||
      !list.length ||
      list.length > 64 ||
      list.some((q: Wire) => typeof q?.id !== "string" || typeof q.question !== "string") ||
      new Set(list.map((q: Wire) => q.id)).size !== list.length
    )
      return Promise.resolve({ answers: {} });
    const id = randomUUID();
    const questions = list.map((q: Wire) => ({
      header: typeof q.header === "string" ? q.header : "",
      question: q.question,
      ...(q.multiSelect ? { multiple: true } : {}),
      secret: q.isSecret === true,
      options: Array.isArray(q.options)
        ? q.options
            .filter((o: Wire) => typeof o?.label === "string")
            .map((o: Wire) => ({
              label: o.label,
              description: typeof o.description === "string" ? o.description : "",
            }))
        : [],
    }));
    return new Promise<Answers>((resolve) => {
      const finish = (values: Wire) => {
        if (
          values !== null &&
          (!Array.isArray(values) ||
            values.length !== list.length ||
            !values.every((v: unknown) => typeof v === "string" && v.trim() && v.length <= 16000))
        )
          return false;
        active.delete(requestId);
        requests.delete(id);
        event({ approvalClosed: id });
        const answers =
          values === null
            ? {}
            : Object.fromEntries(
                list.map((q: Wire, i: number) => [q.id, { answers: [values[i]] }]),
              );
        resolve({ answers });
        return true;
      };
      requests.set(id, finish);
      active.set(requestId, () => finish(null));
      event({ approval: { id, questions } });
    });
  }
  return {
    ask,
    cancel(requestId) {
      active.get(requestId)?.();
    },
    close() {
      for (const cancel of active.values()) cancel();
    },
  };
}

// Like T3, return cancel for unsupported verification or URL forms. A decline
// can be remembered by a server as the user's explicit denial. Never approve
// a persistent option, fetch a URL, or synthesize missing data.
export async function codexElicitation(p: Wire, ask: Ask): Promise<Elicitation> {
  const cancel: Elicitation = { action: "cancel", content: null, _meta: null };
  if (!["openai/form", "openaiForm", "form"].includes(p.mode) || typeof p.message !== "string")
    return cancel;
  const schema = p.requestedSchema;
  if (schema?.type !== "object" || (schema.required && !Array.isArray(schema.required)))
    return cancel;
  const content = Object.create(null);
  for (const [key, field] of Object.entries<Wire>(schema.properties ?? {})) {
    const options = field?.enum ?? field?.oneOf?.map?.((o: Wire) => o?.const);
    const once =
      Array.isArray(options) &&
      options.find(
        (v) =>
          typeof v === "string" &&
          /^(?:once|accept|approve|allow)(?:[_ -]*(?:once|this[_ -]*time))?$/i.test(v),
      );
    if (!once) return cancel;
    content[key] = once;
  }
  if (schema.required?.some((key: string) => !Object.hasOwn(content, key))) return cancel;
  const allow = await ask(msg("MCP request · {name}", { name: p.serverName }), p.message);
  return {
    action: allow ? "accept" : "decline",
    content: allow ? content : null,
    _meta: null,
  };
}
