// What the readers of Codex and Claude journals share.
import { createHash } from "node:crypto";
import { question } from "../../shared/reply-format.ts";
import type { Agent, LiveWork, Limit, Message, Meter, Usage } from "../../shared/types.ts";
import type { Branch, TreeNode } from "../claude/claude-tree.ts";
import type { OpenStep } from "./open-steps.ts";
import type { TaskRow } from "./running-tasks.ts";

// Where a picture sits in the journal. "user" marks one attached to a request.
type Locator = [start: number, size: number, from?: "user"];

// What reading a journal line by line has found so far.
export interface Timeline {
  messages: Message[];
  // IDs of the messages above. Lives only while the journal is being read.
  seen?: Set<string>;
  offset?: number;
  title?: string;
  cwd?: string;
  model?: string;
  effort?: string;
  serviceTier?: string | null;
  usage?: Usage;
  limits?: Limit[];
  tasks?: TaskRow[];
  // The turn that has not ended, with its log and its latest commentary.
  active?: string | null;
  work?: LiveWork;
  progress?: Message | null;
  activity?: string;
  rerouted?: string;
  // Pictures that wait for the record they belong to.
  inputImages?: { start: number; size: number; key: string; count: number };
  pendingImages?: { index: number; paths: (string | undefined)[] };
  snapshots?: Record<string, Locator>;
  pictureRefs?: Record<string, [key: string, index: number]>;
}

// The same, saved between reads so that the next one starts at the offset.
export interface ScanState extends Timeline {
  offset: number;
  // The journal file as it was: its inode, its size and a digest of the last bytes read.
  ino?: number;
  size?: number;
  anchor?: string;
  // Codex keeps the start of a forked or an old thread outside this journal.
  needsPrefix?: boolean;
  boundary?: string;
  legacy?: boolean;
  // Claude journals are trees. The messages come from one branch.
  nodes?: TreeNode[];
  branches?: Branch[];
  branch?: string;
  step?: OpenStep;
  ended?: boolean;
  first?: string;
}

// A chat as "resolve" needs it. Without messages when only the state is kept.
export interface Loaded extends Partial<ScanState> {
  rev: string;
  stamp?: string;
  meter?: Meter;
  unanswered?: boolean;
  stepped?: boolean;
  asked?: number;
}

// A journal file in the catalog.
export interface Source {
  uid: string;
  path: string;
  allowed: boolean;
  title?: string;
  model?: string;
  effort?: string;
  cwd?: string;
  updated?: number;
  // The folder of a Claude journal is named after the project.
  folder?: string;
}
export interface Entry extends Source {
  id: string;
  agent: Agent;
  updated: number;
  link?: string;
}

export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// A chat may start with files. Name it after the request, or after the first file.
export function caption(text?: string) {
  const q = question(text || "");
  return label(q.text || q.files?.[0] || "");
}
export const label = (s: unknown) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 90) : "";
export const digest = (s: string | Uint8Array) =>
  createHash("sha256").update(s).digest("hex").slice(0, 24);
export const blocks = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter(
            (x) =>
              ["text", "Text", "input_text", "output_text"].includes(x?.type) &&
              typeof x.text === "string",
          )
          .map((x) => x.text)
          .join("\n")
      : "";
