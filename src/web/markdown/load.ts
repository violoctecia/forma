async function serverAnswers() {
  try {
    return (await fetch("/mark.svg", { method: "HEAD", cache: "no-store" })).ok;
  } catch {
    return false;
  }
}

// Highlighting, diagrams and formulas are loaded when a message first needs
// them. While the server restarts, wait for it. The check comes first because
// Safari never asks again for a module that once failed to load.
export async function load<T>(part: () => Promise<T>): Promise<T> {
  for (let failed = false; ; failed = true) {
    for (let wait = 1000; !(await serverAnswers()); wait = Math.min(wait * 2, 30000))
      await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      return await part();
    } catch (error) {
      // The server may have gone away meanwhile. With it in place, a second failure is real.
      if (failed) throw error;
    }
  }
}

// Load a part once for all messages, but forget a failure, so the next message tries again.
export function shared<T>(part: () => Promise<T>) {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= load(part).catch((error) => {
      loading = undefined;
      throw error;
    }));
}
