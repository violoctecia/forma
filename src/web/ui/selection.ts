// Safari and Forma.app fill the whole width of selected paragraphs and the space
// between them. In the chat the page paints only the text, as Chrome does.
export function mountSelection(): void {
  if (!("GestureEvent" in window) || !CSS.highlights) return;
  const selected = new Highlight();
  CSS.highlights.set("forma-text", selected);
  document.documentElement.classList.add("own-selection");
  document.addEventListener("selectionchange", () => {
    selected.clear();
    const selection = document.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed) selected.add(selection.getRangeAt(0));
  });
}
