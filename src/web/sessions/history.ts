import { t } from "../language.ts";
import { question } from "../../shared/reply-format.ts";
import type { Message, Reference, Step } from "../../shared/types.ts";
import { save } from "../state.ts";
import type { Chat, TurnInfo, UserInfo } from "../types.ts";
import { displayModel, effortNames } from "./connection.ts";

// Adapt a native message timeline to the existing turn view. A follow-up
// while an agent is working is its own message, even without an answer.
export function installHistory(chat: Chat, messages: Message[]) {
  const history: (string | null)[] = [],
    models: (TurnInfo | null)[] = [],
    userInfo: Record<number, UserInfo> = {},
    sent: Record<number, Reference[]> = {};
  const oldRefs = new Map(
    Object.values(chat.sent || {})
      .flat()
      .filter((r) => r?.id)
      .map((r) => [r.id!, r]),
  );
  // Some App Server versions don't journal public hook warnings or plan
  // updates. Keep these rows in this open view across a native refresh.
  const liveDetails = new Map<string, NonNullable<Step["details"]>>();
  const liveByTurn = new Map<string, Step[]>(),
    partialPlans = new Map<string, { text: string; id?: string }>();
  if (chat.model === "Codex") {
    for (const [i, row] of (chat.models || []).entries()) {
      const text = chat.history?.[i * 2 + 1];
      if (row?.proposal && row.turnId && text)
        partialPlans.set(row.turnId, { text, id: row.messageId });
      if (!row?.turnId || !row.work?.steps?.length) continue;
      const details = row.work.steps.flatMap((s) => s.details || []);
      if (details.length) liveDetails.set(row.turnId, details);
      const extras = row.work.steps.filter((s) => ["notice", "plan"].includes(s.kind));
      if (extras.length) liveByTurn.set(row.turnId, extras);
    }
  }
  delete chat.liveSteps;
  const sources = new Map(
    messages.filter((m) => m.role === "assistant").map((m) => [m.id, m.turnId || m.id]),
  );
  let hasQuestion = false,
    saved = false;
  for (const m of messages) {
    if (m.progress && m.work?.steps?.length) {
      chat.liveSteps = m.work.steps;
      continue;
    }
    if (m.role === "user") {
      const q = question(m.text);
      const index = history.length / 2;
      userInfo[index] = { id: m.id };
      if (q.refs)
        sent[index] = q.refs.map((r, i) => {
          if (r.id || !r.source?.messageId)
            return oldRefs.get(r.id!) || chat.localQuotes?.[r.id!] || r;
          // The journal needs only the answer ID. Rejoin exact DOM
          // positions by the stable user message and quote ordinal locally.
          const id = "reply:" + (m.clientId || m.id) + ":" + i;
          const messageId = r.source.messageId;
          const prior =
            chat.localQuotes?.[id] || chat.sent?.[index]?.filter((x) => x.kind === "quote")[i];
          if (
            prior?.source?.messageId === messageId &&
            prior.text === r.text &&
            (prior.annotation || "") === r.annotation
          ) {
            if (!chat.localQuotes?.[id]) {
              (chat.localQuotes ??= {})[id] = prior;
              saved = true;
            }
            return prior;
          }
          return { ...r, id, source: { messageId, turnId: sources.get(messageId) } };
        });
      for (const label of [...(q.files || []), ...(m.files || [])])
        (sent[index] ??= []).push({ kind: "file", label });
      if (m.before || m.images)
        Object.assign(userInfo[index], {
          before: m.before,
          time: m.images ? m.receivedAt : undefined,
        });
      if (m.images) {
        for (let i = 0; i < m.images; i++)
          (sent[index] ??= []).push({
            kind: "image",
            label: m.images > 1 ? t("Image {n}", { n: i + 1 }) : t("Image"),
            imageKey: m.imageKey,
            position: i,
            session: chat.session,
          });
      }
      if (m.clientId && chat.queued?.some((q) => q.id === m.clientId)) {
        chat.queued = chat.queued.filter((q) => q.id !== m.clientId);
        if (!chat.queued.length) delete chat.queued;
        save();
      }
      history.push(m.images && q.text === t("Image") ? "" : q.text, null);
      models.push(null);
      hasQuestion = true;
    } else if (m.role === "assistant") {
      if (!hasQuestion) {
        history.push(null, null);
        models.push(null);
      }
      const index = history.length / 2 - 1;
      const proposal = m.workOnly && !m.text ? partialPlans.get(m.turnId!) : undefined;
      history[index * 2 + 1] = proposal?.text || m.text;
      const extras = (liveByTurn.get(m.turnId!) || []).filter(
        (step) =>
          !m.work?.steps?.some(
            (s) => s.kind === step.kind && (step.kind === "plan" || s.text === step.text),
          ),
      );
      const links = liveDetails.get(m.turnId!);
      if (links) extras.push({ kind: "artifacts", text: t("Output and changes"), details: links });
      models[index] = {
        agent: chat.model,
        messageId: proposal?.id || m.id,
        turnId: m.turnId || m.id,
        model: displayModel(m.model),
        effort: effortNames[m.effort!] || m.effort,
        progress: m.progress,
        workOnly: proposal ? false : m.workOnly,
        proposal: m.proposal || (proposal ? true : undefined),
        work: extras?.length ? { ...m.work, steps: [...(m.work?.steps || []), ...extras] } : m.work,
        receivedAt: m.receivedAt,
      };
      hasQuestion = false;
    }
  }
  Object.assign(chat, { history, models, sent, userInfo });
  if (saved) save();
}
