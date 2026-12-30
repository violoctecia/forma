import { t } from "../language.ts";
import { query } from "../sessions/query.ts";
import { Image } from "../ui/icons.ts";
import { btn, dlg, modal, note } from "../ui/ui.ts";
import "./markdown.css";

function zoomable(img: HTMLImageElement) {
  const button = btn(
    null,
    img.alt || t("Open image"),
    () => {
      modal(img.alt || t("Image"), "image-view");
      dlg.append(img.cloneNode());
    },
    "md-zoom",
  );
  delete button.dataset.tip;
  button.dataset.mdSkip = "";
  button.append(img);
  return button;
}

export function showPictures(prose: HTMLElement, session: string) {
  for (const link of prose.querySelectorAll<HTMLElement>("a.md-path[data-picture]")) {
    const path = link.dataset.picture!;
    if (!path.startsWith("/") || !/\.(png|jpe?g|gif|webp)$/i.test(path)) continue;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        query({
          action: "picture",
          id: session,
          path,
          turn: prose.closest<HTMLElement>(".answer")?.dataset.turnId,
        })
          .then(async ({ image }) => {
            if (!image || !link.isConnected) return;
            const img = new window.Image();
            img.alt = link.textContent;
            img.src = image;
            await img.decode();
            link.replaceWith(zoomable(img));
          })
          .catch(() => {}); // Keep the original file link when unavailable.
      },
      { rootMargin: "300px" },
    );
    observer.observe(link);
  }
}

export function picture(a: HTMLAnchorElement, url: URL) {
  const text = a.textContent;
  const b = btn(
    Image,
    t("Load image from {host}", { host: url.host }),
    () => {
      const img = new window.Image();
      img.alt = text;
      img.referrerPolicy = "no-referrer";
      img.className = "md-picture";
      img.onload = () => {
        b.replaceWith(zoomable(img));
      };
      img.onerror = () => {
        b.disabled = false;
        note(t("Image unavailable"), false);
      };
      img.src = url.href;
      b.disabled = true;
    },
    "md-load",
  );
  b.append(text);
  b.dataset.mdSkip = "";
  a.replaceWith(b);
}
