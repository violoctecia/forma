import type { SerializedDockview } from "dockview-core";
import type {
  AccessMode,
  Agent,
  Folder,
  Limit,
  Meter,
  Reference,
  Settings,
  Step,
  Task,
  Usage,
  Work,
} from "../shared/types.ts";

// Who wrote an answer and how it went. Sits next to the text in chat.models.
export interface TurnInfo {
  agent?: Agent;
  model?: string;
  effort?: string;
  messageId?: string;
  turnId?: string;
  pending?: boolean;
  accepted?: boolean;
  error?: string;
  work?: Work;
  workOnly?: boolean;
  progress?: boolean;
  proposal?: boolean;
  receivedAt?: string;
}
export interface UserInfo {
  id?: string;
  before?: Step[];
  time?: string;
}

export interface Chat {
  id: string;
  title: string;
  project: string;
  model: Agent;
  projectKey?: string;
  // The native session. A chat without one was never sent.
  session?: string;
  codexKey?: string;
  updated?: number;
  discovered?: boolean;
  renamed?: boolean;
  missing?: boolean;

  // The demo chats keep one question and answer here.
  q?: string;
  a?: string;
  answerInfo?: TurnInfo;

  // Questions and answers in turn. A turn without one of them holds null.
  history?: (string | null)[];
  models?: (TurnInfo | null)[];
  userInfo?: Record<number, UserInfo>;
  sent?: Record<number, Reference[]>;

  draft?: string;
  context?: Reference[];
  localQuotes?: Record<string, Reference>;
  loadingImages?: number;
  queued?: { id: string; preview: string }[];
  queueing?: boolean;
  forking?: boolean;

  settings?: Settings;
  claudeSettings?: Settings;
  access?: AccessMode;

  // The state of the native session, as of its revision.
  rev?: string;
  busy?: boolean;
  writer?: boolean;
  background?: boolean;
  interactive?: boolean;
  interrupted?: boolean;
  canSend?: boolean;
  syncError?: boolean;
  activity?: string;
  liveSteps?: Step[];
  tasks?: Task[];
  meter?: Meter;
  usage?: Usage;
  limits?: Limit[];
  nativeModel?: string;
  nativeEffort?: string;
  nativeTier?: string | null;
  branches?: unknown;
  branch?: unknown;
}

// Everything the page keeps in this browser.
export interface Store {
  chats: Chat[];
  closed: Record<string, boolean>;
  pin: string[];
  light: boolean;
  hide?: boolean;
  sideWidth?: number;
  linen?: boolean;
  archived: string[];
  archivedProjects: string[];
  archiveShared?: boolean;
  folders: Folder[];
  projectAccess?: Record<string, AccessMode>;
  layout?: SerializedDockview;
}

export type Change = "history" | "state" | "restore" | "reveal";
