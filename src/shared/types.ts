// What the server and the page say to each other. Types only: Node and the
// browser drop this file when they run the code.

// Journals and RPC messages of Claude and Codex have no published schema and
// change with every release. Only the code that reads them may use this type,
// and it checks each field before trusting it.
// oxlint-disable-next-line typescript/no-explicit-any
export type Wire = any;

export type Agent = "Claude" | "Codex";
export type AccessMode = "ask" | "edit" | "auto" | "full";

export interface PlanEntry {
  text: string;
  status: "completed" | "inProgress" | "pending" | "stopped";
}

// One row of the work log above an answer.
export interface Step {
  kind: string;
  text: string;
  count?: number;
  failed?: boolean;
  description?: string;
  heading?: string;
  browserDone?: boolean;
  id?: string;
  status?: string;
  // Context size around a compaction.
  before?: number;
  after?: number;
  plan?: PlanEntry[];
  // Where the pictures or the full output of the step can be read.
  preview?: string;
  lookup?: { turn: string; group: number };
  record?: string;
  index?: number;
  added?: number;
  removed?: number;
  details?: StepDetail[];
}
export interface StepDetail {
  key: string;
  label?: string;
  kind?: string;
  [extra: string]: unknown;
}
export interface Work {
  steps: Step[];
  output?: number;
  durationMs?: number;
}
// The same log while the answer is still being written.
export interface LiveWork extends Work {
  start: number;
  beforeAnswer?: number;
  answerId?: string;
  pendingHeading?: string;
  proposal?: { id: string; text: string };
  messageCounts?: Record<string, number>;
  open?: Map<string, OpenCall>;
}
// An action that has no result yet.
export interface OpenCall {
  start: number;
  command: boolean;
  away?: boolean;
}
export interface Meter {
  start: number;
  output?: number;
  step?: { start: number; text?: string; command?: boolean } | null;
}

export type TaskKind = "terminal" | "agent" | "monitor" | "waiting";
export interface Task {
  kind: TaskKind;
  // Agents waiting in other sessions are only counted.
  label?: string;
  startedAt?: number;
  number?: string;
  count?: number;
}

export interface Usage {
  used?: number;
  window?: number;
  model?: string;
  input?: number;
  cached?: number;
  output?: number;
  outputTotal?: number;
  reasoning?: number;
  total?: number;
  autoCompact?: boolean;
}
export interface Limit {
  used: number;
  minutes: number;
  reset?: number;
  name?: string;
}
export interface Subscription {
  plan?: string | null;
  limits: Limit[];
  reason?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  default?: boolean;
  effort?: string;
  efforts: string[];
  images?: boolean;
  fast?: boolean;
  tier?: string;
  description?: string;
}
export interface Settings {
  model?: string;
  effort?: string;
  serviceTier?: string;
}

// A message as the session index gives it to the page.
export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  turnId?: string;
  clientId?: string;
  receivedAt?: string;
  model?: string;
  effort?: string;
  images?: number;
  imageKey?: string;
  files?: string[];
  before?: Step[];
  work?: Work;
  workOnly?: boolean;
  proposal?: boolean;
  progress?: boolean;
}

// Something attached to a request: a quote, a chat, a picture or a file.
export interface Reference {
  kind: string;
  id?: string;
  label?: string;
  text?: string;
  annotation?: string;
  source?: QuoteSource;
  session?: string;
  upload?: boolean;
  pdf?: boolean;
  video?: boolean;
  size?: number;
  imageKey?: string;
  position?: number;
  // A demo picture.
  index?: number;
  // The words around a quote. They stay in this browser.
  prefix?: string;
  suffix?: string;
}
export interface QuoteOffsets {
  startOffset?: number;
  endOffset?: number;
}
export interface QuoteSource extends QuoteOffsets {
  // Offsets in the visible text, and in the text without code toolbars.
  bodyOffsets?: QuoteOffsets;
  contentOffsets?: QuoteOffsets;
  messageId?: string;
  turnId?: string;
  chatId?: string;
  start?: number;
  end?: number;
  [extra: string]: unknown;
}
export interface Question {
  text: string;
  refs?: Reference[];
  files?: string[];
}

export interface SessionEntry {
  agent: Agent;
  id: string;
  title: string;
  project: string;
  projectKey?: string;
  link?: string;
  updated: number;
  canSend?: boolean;
}
export interface Folder {
  project: string;
  projectKey: string;
  added: number;
}
// A folder on disk, the way up to it and the folders inside.
export interface FolderView {
  path: string;
  up: { path: string; name: string }[];
  names: string[];
}
export interface Workspace {
  chats: string[];
  projects: string[];
  folders: Folder[];
}
export interface SearchHit {
  id: string;
  message?: string | null;
  snippet: string;
  messageId?: string;
  text?: string;
  [extra: string]: unknown;
}

export interface HistoryPatch {
  base: string;
  start: number;
  tail: number;
  rows: Message[];
}
export interface SessionView {
  rev: string;
  messages?: Message[];
  patch?: HistoryPatch;
  projectKey?: string;
  writer?: boolean;
  usage?: Usage;
  limits?: Limit[];
  model?: string;
  effort?: string;
  serviceTier?: string | null;
  busy?: boolean;
  activity?: string;
  tasks?: Task[];
  meter?: Meter;
  background?: boolean;
  interactive?: boolean;
  interrupted?: boolean;
  canSend?: boolean;
}

export interface QueueItem {
  id: string;
  key?: string;
  preview: string;
  text?: string;
  editable?: boolean;
  images?: number;
  steering?: boolean;
  delivered?: boolean;
}
export interface QueueView {
  items: QueueItem[];
  version?: string;
  canSteer?: boolean;
  turn?: string;
  [extra: string]: unknown;
}

export interface InputOption {
  label: string;
  description?: string;
}
export interface InputQuestion {
  id?: string;
  header?: string;
  question: string;
  options?: InputOption[];
  isSecret?: boolean;
  isOther?: boolean;
  multiple?: boolean;
  secret?: boolean;
}
export interface Approval {
  id: string;
  title?: string;
  detail?: string;
  questions?: InputQuestion[];
}

// A file, a skill or a command offered while a request is being typed.
export interface Suggestion {
  name: string;
  folder?: boolean;
  description?: string;
  argumentHint?: string;
  skill?: boolean;
}

// One line of the stream that carries an answer to the page.
export interface Frame {
  done?: boolean;
  error?: string;
  receipt?: string;
  accepted?: string | boolean;
  connected?: boolean;
  sessions?: boolean;
  session?: string;
  rev?: string;
  model?: string;
  effort?: string;
  serviceTier?: string | null;
  nextTurn?: boolean;
  carryPrompt?: boolean;
  followup?: string;
  queued?: string;
  queuedInput?: { clientId: string; text: string; images?: number; files?: string[] };
  turnId?: string;
  turnDone?: boolean;
  item?: string;
  proposal?: boolean;
  delta?: string;
  text?: string;
  liveSteps?: Step[];
  tasks?: Task[];
  work?: Work;
  workOnly?: boolean;
  output?: number;
  step?: Meter["step"];
  meter?: Meter;
  activity?: string;
  notice?: string;
  usage?: Usage | null;
  limits?: Limit[];
  usageChanged?: boolean;
  suggestion?: string;
  predicting?: boolean;
  claudeReady?: string;
  approval?: Approval;
  approvalClosed?: string;
}
