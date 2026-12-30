import type { Text } from "./i18n/text.ts";
import type { AccessMode } from "./types.ts";

export const defaultAccess: AccessMode = "full";
// Keys of the dictionary: the page translates them.
export const accessLabels: Record<AccessMode, Text> = {
  ask: "Ask for approval",
  edit: "Project edits",
  auto: "Auto review",
  full: "Full access",
};
export const validAccess = (value: unknown): value is AccessMode =>
  typeof value === "string" && Object.hasOwn(accessLabels, value);
