// macOS can consume the digit (and keyup) before Chrome sees it. Remember
// the chord until the page receives input again, not for a fixed timeout.
const modifiers = new Set(["Meta", "Shift", "Control", "Alt"]);
let armed = false;

export function keepHintOnKey(event: KeyboardEvent) {
  const modifier = modifiers.has(event.key);
  armed =
    event.key === "PrintScreen" ||
    (event.metaKey &&
      event.shiftKey &&
      (modifier || /^Digit[3456]$/.test(event.code) || event.code === "KeyS"));
  return modifier || armed;
}

export function resetCapture() {
  armed = false;
}

// A real transition to another control is never a system capture.
export function captureExit(event: {
  relatedTarget: EventTarget | null;
  metaKey?: boolean;
  shiftKey?: boolean;
}) {
  return !event.relatedTarget && !document.hidden && (armed || (event.metaKey && event.shiftKey));
}
