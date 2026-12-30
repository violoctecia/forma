import type { Wire } from "../../shared/types.ts";
import type { AnswerStream } from "../sessions/turn-stream.ts";
import { connect } from "./codex-connection.ts";
import { refuseCodex, unavailable } from "./codex-requests.ts";
import { spawnCodex, type Rpc } from "./codex-spare.ts";
import { msg } from "../../shared/i18n/text.ts";

// Uses the connection instead of starting a turn. The second argument takes
// what to call when the connection closes.
export type Query<T> = (rpc: Rpc, onClose: (release: () => void) => void) => Promise<T>;

export async function codexQuery<T>(
  root: string,
  query: Query<T>,
  { persistent = false, res }: { persistent?: boolean; res?: AnswerStream } = {},
): Promise<T> {
  let release: (() => void) | undefined;
  const connection = connect(spawnCodex(root), {
    patience: persistent ? 600000 : 20000,
    res,
    onMessage({ id, method, params }: Wire) {
      if (id == null) return;
      refuseCodex(method, params, root).then(
        (result) =>
          !connection.closed && connection.send(result ? { id, result } : unavailable(id)),
        () => {},
      );
    },
    onClose: () => release?.(),
  });
  try {
    await connection.greet();
    return await query(connection.rpc, (fn) => {
      release = fn;
    });
  } finally {
    connection.close(Error(msg("The request is finished")));
  }
}

export async function checkCodex(root: string, res: AnswerStream): Promise<void> {
  if (res.destroyed) return;
  await codexQuery(
    root,
    async (rpc) => {
      await assertAccount(rpc);
      if (!res.destroyed && !res.writableEnded)
        res.write(JSON.stringify({ connected: true, sessions: true }) + "\n");
    },
    { res },
  );
}
export async function assertAccount(rpc: Rpc): Promise<void> {
  const { account } = await rpc("account/read", { refreshToken: false });
  if (account?.type !== "chatgpt") throw Error(msg("Sign in to Codex with ChatGPT"));
}

interface Channel {
  ready?: Promise<Rpc>;
  end?: () => void;
  timer?: NodeJS.Timeout;
}
// Share one CLI connection across visible panes. Release it on idle.
export function codexChannel(root: string) {
  let channel: Channel | null | undefined;
  function rpc(): Promise<Rpc> {
    if (!channel) {
      const ch: Channel = (channel = {});
      ch.ready = new Promise((resolve, reject) => {
        codexQuery(
          root,
          (rpc, onClose) =>
            new Promise<void>((end) => {
              ch.end = end;
              onClose(end);
              resolve(rpc);
            }),
          { persistent: true },
        )
          .catch(reject)
          .finally(() => {
            clearTimeout(ch.timer);
            if (channel === ch) channel = null;
          });
      });
    }
    const ch = channel;
    clearTimeout(ch.timer);
    ch.timer = setTimeout(() => ch.end?.(), 30000);
    ch.timer.unref();
    return ch.ready!;
  }
  return { rpc, close: () => channel?.end?.() };
}
