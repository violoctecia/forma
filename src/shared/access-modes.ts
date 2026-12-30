import type { AccessMode } from "./types.ts";

export const defaultAccess: AccessMode = "full";
export const accessLabels: Record<AccessMode, string> = {
  ask: "С подтверждением",
  edit: "Правки проекта",
  auto: "Автопроверка",
  full: "Полный доступ",
};
export const validAccess = (value: unknown): value is AccessMode =>
  typeof value === "string" && Object.hasOwn(accessLabels, value);
