import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { Step, StepDetail, Wire } from "../../shared/types.ts";
import { msg } from "../../shared/i18n/text.ts";

interface Row {
  text: string;
  truncated: boolean;
  at: number;
  active: boolean;
}

// Handles are capabilities. Never send raw diffs/output in a history or progress frame.
const store = new Map<string, Row>(),
  max = 32768,
  ttl = 30 * 60 * 1000;
export function detail(key: string) {
  const row = store.get(key);
  if (!row || Date.now() - row.at >= ttl) return null;
  return { text: stripVTControlCharacters(row.text), truncated: row.truncated, active: row.active };
}
export function workDetails() {
  const handles = new Map<string, string>();
  function put(id: string, text: unknown, append = false) {
    if (typeof text !== "string" || !text) return;
    const key = handles.get(id) || randomUUID();
    handles.set(id, key);
    const old = (append && store.get(key)) as Row | undefined;
    const value = (old?.text || "") + text;
    if (!store.has(key)) {
      if (store.size >= 96) store.delete(store.keys().next().value!);
      setTimeout(() => store.delete(key), ttl).unref();
    }
    store.set(key, {
      text: value.slice(-max),
      truncated: !!old?.truncated || value.length > max,
      at: Date.now(),
      active: append,
    });
    return key;
  }
  return {
    chunk(id: string | undefined, text: unknown) {
      if (id) return put(id, text, true);
    },
    close() {
      for (const key of handles.values()) {
        const row = store.get(key);
        if (row) row.active = false;
      }
    },
    attach(step: Pick<Step, "details"> | undefined, item: Wire, changes?: Wire) {
      if (!step || !item?.id) return;
      const links: StepDetail[] = [];
      if (item.type === "commandExecution") {
        const key = put(item.id, item.aggregatedOutput) || handles.get(item.id);
        if (store.has(key!)) store.get(key!)!.active = false;
        if (key) links.push({ key, label: msg("Command output") });
      } else if (item.type === "fileChange") {
        for (const [i, file] of (item.changes?.length ? item.changes : changes || [])
          .slice(0, 32)
          .entries()) {
          const key = put(item.id + "." + i, file.diff);
          if (key)
            links.push({ key, label: file.path ? String(file.path).slice(-180) : msg("Changes") });
        }
      }
      if (links.length) step.details = [...(step.details || []), ...links].slice(-32);
    },
  };
}
