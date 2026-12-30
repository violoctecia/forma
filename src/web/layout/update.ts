import { t } from "../language.ts";
import { compact } from "../sidebar/chat-list.ts";
import { Download } from "../ui/icons.ts";
import { $, action } from "../ui/ui.ts";

// Forma.app finds and downloads new versions itself. The page only offers the
// restart, so nobody is interrupted in the middle of an answer.
declare global {
  interface Window {
    // The version that is ready. The app sets it and sends the event.
    formaUpdate?: string;
  }
}
export function mountUpdate(): void {
  let button: HTMLButtonElement | undefined;
  function offer() {
    const version = window.formaUpdate;
    if (!version) return;
    button?.remove();
    button = action(
      Download,
      t("Update to {version}", { version }),
      () => window.webkit?.messageHandlers?.update?.postMessage("install"),
      "",
      "update",
    );
    if (compact()) button.dataset.tip = button.ariaLabel!;
    $(".shortcuts").append(button);
  }
  window.addEventListener("forma-update", offer);
  offer();
}
