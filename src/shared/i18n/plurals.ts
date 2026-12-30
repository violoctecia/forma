import { chatPlurals } from "./ru/chat.ts";
import { interfacePlurals } from "./ru/interface.ts";
import { serverPlurals } from "./ru/server.ts";

// Both languages side by side: English needs one and other, Russian one, few and many.
export const plurals = { ...interfacePlurals, ...chatPlurals, ...serverPlurals };
export type Plural = keyof typeof plurals;
