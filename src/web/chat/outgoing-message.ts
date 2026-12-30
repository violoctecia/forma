import { language } from "../language.ts";
import { formatReply } from "../../shared/reply-format.ts";
import { fileText } from "../composer/attachments.ts";
import { get } from "../state.ts";
import type { Reference } from "../../shared/types.ts";

export const linkId = (ref: Reference) => ref.session || get(ref.id)?.session;
// The text an agent receives, with the attached references written out.
export async function message(text: string, refs: Reference[]) {
  let number = 0;
  const context = refs
    .filter((ref) => ref.kind !== "quote" && ref.kind !== "image" && !ref.upload)
    .map((ref) => {
      if (ref.kind === "chat") {
        const title = JSON.stringify(ref.label || get(ref.id)?.title || ref.id);
        return (
          "Chat " +
          title +
          (linkId(ref)
            ? ' · read_message(message_id="chat:' + ++number + '")'
            : " · history unavailable")
        );
      }
      return "Selected icon\n" + ref.label;
    });
  const other = context
    .map((part) =>
      part
        .split("\n")
        .map((line) => "> " + line)
        .join("\n"),
    )
    .join("\n\n");
  const request = [other, ...(await fileText(refs)), text].filter(Boolean).join("\n\n");
  return formatReply(refs, request, language);
}
