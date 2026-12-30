// Keeps a copy of the page's own data on the server, for a window that has none:
// Forma.app after Chrome, or another browser. The state and the language read the
// storage as soon as they load, so they import this file and it imports nothing.
const demo = new URLSearchParams(location.search).get("demo") === "1";
const samples = "forma.samples.v1";

function collect() {
  const page: Record<string, string> = {};
  for (const name of Object.keys(localStorage))
    if (name.startsWith("forma.") && name !== samples) page[name] = localStorage.getItem(name)!;
  return page;
}
const address = "/__forma/sessions",
  headers = { "Content-Type": "application/json", "X-Forma": "1" };

// Happens once in the life of a window, so waiting right here is simpler than
// holding back every module that reads the storage as it loads.
function restore() {
  try {
    if (demo || Object.keys(collect()).length) return;
    const request = new XMLHttpRequest();
    request.open("POST", address, false);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.send('{"action":"page"}');
    const { page } = JSON.parse(request.responseText);
    for (const [name, value] of Object.entries(page || {}))
      localStorage.setItem(name, value as string);
  } catch {
    /* The page starts empty. */
  }
}
restore();

let timer: ReturnType<typeof setTimeout> | undefined, sent: string | undefined;
async function send() {
  timer = undefined;
  const page = collect(),
    next = JSON.stringify(page);
  if (next === sent) return;
  try {
    const response = await fetch(address, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "page", save: page }),
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) sent = next;
  } catch {
    /* The next change tries again. */
  }
}
export function keepPage(): void {
  if (!demo) timer ??= setTimeout(send, 1500);
}
