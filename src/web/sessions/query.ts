import { parseAnswer, t } from "../language.ts";
import type {
  Agent,
  FolderView,
  Limit,
  ModelInfo,
  QueueView,
  SearchHit,
  SessionEntry,
  SessionView,
  Subscription,
  Wire,
  Workspace,
} from "../../shared/types.ts";

export const live = new URLSearchParams(location.search).get("demo") !== "1";

// What the server answers to each question.
interface Answers {
  list: {
    sessions: SessionEntry[];
    ready: Record<Agent, boolean>;
    warming?: boolean;
    workspace?: Workspace;
  };
  read: SessionView;
  search: { hits: SearchHit[] };
  queue: QueueView;
  credentials: {
    claude: boolean;
    codex: boolean;
    claudePicker?: boolean;
    queue?: boolean;
    models?: ModelInfo[];
    limits?: Limit[];
  };
  usage: Subscription;
  previews: { images?: string[] };
  "claude-models": { models: ModelInfo[] };
  folders: FolderView;
  picture: { image?: string | null };
  "add-folder": { project: string; projectKey: string };
  archive: { ok: boolean };
  approval: { ok: boolean };
  "codex-answer": { ok: boolean };
}
type Asked<A extends string> = A extends keyof Answers ? Answers[A] : Wire;

export async function query<A extends string>(
  data: { action: A } & Record<string, unknown>,
): Promise<Asked<A>> {
  const res = await fetch("/__forma/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forma": "1" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok)
    throw Error(
      res.status === 409
        ? t("The chat has changed. Check the latest messages.")
        : t("Could not reach the chat history"),
    );
  const result = parseAnswer(await res.text());
  if (result.error) throw Error(result.error);
  return result;
}
