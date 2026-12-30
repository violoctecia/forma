import { chat } from "./ru/chat.ts";
import { interfaceText } from "./ru/interface.ts";
import { server } from "./ru/server.ts";
import { demo } from "./ru/demo.ts";
import { launcher } from "./ru/launcher.ts";
import { settings } from "./ru/settings.ts";

// English text of the interface → Russian. {name} is replaced with a value.
export const ru = { ...interfaceText, ...chat, ...demo, ...launcher, ...settings, ...server };
export type Text = keyof typeof ru;
