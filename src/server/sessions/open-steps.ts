import type { LiveWork, OpenCall } from "../../shared/types.ts";

type OpenWork = Pick<LiveWork, "open">;
export type OpenStep = Pick<OpenCall, "start" | "command">;

// Which action the agent is waiting on right now, and since when.
// Only IDs and times are kept, never arguments or output.
export const asksPerson = (name: string) => /^(AskUserQuestion|ExitPlanMode)$/.test(name);

export function toolStart(work: OpenWork | undefined, id: string, name: string, at: number) {
  if (!work || !id || !Number.isFinite(at) || asksPerson(name)) return;
  (work.open ??= new Map()).set(id, { start: at, command: /^(Bash|commandExecution)$/.test(name) });
}
export function toolEnd(work: OpenWork | undefined, id: string) {
  work?.open?.delete(id);
}
// The model went on without a result, so what is still open runs in the background.
export function toolsAway(work: OpenWork | undefined) {
  for (const step of work?.open?.values() ?? []) step.away = true;
}
// The model came back to wait for a background command. Its time still counts from the launch.
export function toolBack(work: OpenWork | undefined, id: string) {
  const step = work?.open?.get(id);
  if (step) delete step.away;
}
// Time spent on the person's decision is not the command's time.
export async function whileAsking<T>(
  work: OpenWork | undefined,
  id: string,
  ask: () => T | Promise<T>,
  now = Date.now,
): Promise<T> {
  const held = work?.open?.get(id);
  if (held) held.away = true;
  const answer = await ask();
  const step = work?.open?.get(id);
  if (step) {
    delete step.away;
    step.start = now();
  }
  return answer;
}
export function openStep(work: OpenWork | undefined): OpenStep | undefined {
  let first: OpenCall | undefined;
  for (const step of work?.open?.values() ?? [])
    if (!step.away && (!first || step.start < first.start)) first = step;
  return first && { start: first.start, command: first.command };
}
// Send a frame only when the awaited action changes.
export function stepReporter(event: (frame: { step: OpenStep | null }) => void) {
  let sent = "null";
  return (work: OpenWork | undefined) => {
    const step = openStep(work) ?? null;
    const key = JSON.stringify(step);
    if (key === sent) return;
    sent = key;
    event({ step });
  };
}
