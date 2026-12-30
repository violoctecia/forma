// npm start  — start the local server if needed and open the Forma window
// npm stop   — stop the server, with any answer it is still running
// npm run app — put Forma.app into ~/Applications for Spotlight and the Dock
import { execFile, spawn } from "node:child_process";
import { cp, mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = join(import.meta.dirname, "..");
const port = Number(process.env.FORMA_PORT || 5194);
const address = "http://127.0.0.1:" + port + "/";
const log = join(homedir(), "Library", "Logs", "Forma.log");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The process on our port, and whether it runs from this folder.
async function owner() {
  const { stdout } = await exec("/usr/sbin/lsof", [
    "-nP",
    "-t",
    "-iTCP:" + port,
    "-sTCP:LISTEN",
  ]).catch(() => ({ stdout: "" }));
  const pid = Number(stdout.split("\n")[0]);
  if (!pid) return;
  const { stdout: command } = await exec("/bin/ps", ["-p", String(pid), "-o", "command="]).catch(
    () => ({ stdout: "" }),
  );
  return { pid, ours: command.includes(join(root, "node_modules") + "/") };
}
async function ready() {
  try {
    const res = await fetch(address, { signal: AbortSignal.timeout(2000) });
    return res.ok && (await res.text()).includes("<title>Forma");
  } catch {
    return false;
  }
}

async function start() {
  const running = await owner();
  if (running && !running.ours)
    throw Error("Порт " + port + " занят другой программой. Закрой её и попробуй ещё раз.");
  let exited = false;
  if (!running) {
    const output = await open(log, "w", 0o600);
    // Its own session, so closing the terminal or the launcher leaves it running.
    const server = spawn(
      process.execPath,
      [
        join(root, "node_modules/vite/bin/vite.js"),
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--strictPort",
      ],
      { cwd: root, detached: true, stdio: ["ignore", output.fd, output.fd] },
    );
    server.once("error", () => (exited = true));
    server.once("exit", () => (exited = true));
    server.unref();
    await output.close();
  }
  const until = Date.now() + 20000;
  while (!(await ready())) {
    if (exited || Date.now() > until) {
      // A second launch can lose the race for the port to the first one.
      await wait(500);
      if (await ready()) break;
      const tail = (await readFile(log, "utf8").catch(() => "")).trim().slice(-400);
      throw Error("Forma не запустилась. Журнал: " + log + (tail ? "\n\n" + tail : ""));
    }
    await wait(120);
  }
}
async function show() {
  if (process.env.FORMA_NO_WINDOW) return;
  // The user's normal Chrome profile: drafts and layout live in its storage.
  await exec("/usr/bin/open", ["-na", "Google Chrome", "--args", "--app=" + address]).catch(() =>
    exec("/usr/bin/open", [address]),
  );
}

async function stop() {
  const running = await owner();
  if (!running) return console.log("Forma не запущена");
  if (!running.ours) throw Error("Порт " + port + " занят другой программой, её не трогаю");
  process.kill(running.pid, "SIGTERM");
  for (let i = 0; i < 50 && (await owner()); i++) await wait(100);
  if (await owner()) throw Error("Forma не остановилась, процесс " + running.pid);
  console.log("Forma остановлена");
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
async function app() {
  const target = join(process.env.FORMA_APPS || join(homedir(), "Applications"), "Forma.app");
  const plist = join(target, "Contents", "Info.plist");
  const known = await readFile(plist, "utf8").catch((e) =>
    e.code === "ENOENT" ? "" : Promise.reject(e),
  );
  if (known && !known.includes("<string>local.forma.launcher</string>"))
    throw Error(target + " — другое приложение, не заменяю");
  if (known) await rm(target, { recursive: true });
  await mkdir(join(target, "Contents", "MacOS"), { recursive: true });
  await mkdir(join(target, "Contents", "Resources"));
  await cp(join(root, "assets", "forma.icns"), join(target, "Contents", "Resources", "forma.icns"));
  await writeFile(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>local.forma.launcher</string>
  <key>CFBundleName</key><string>Forma</string>
  <key>CFBundleExecutable</key><string>Forma</string>
  <key>CFBundleIconFile</key><string>forma</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSUIElement</key><true/>
  <key>NSDesktopFolderUsageDescription</key><string>Здесь лежат Forma и твои проекты.</string>
</dict></plist>
`,
  );
  // An app gets a bare PATH. The login shell knows where node, codex and claude are.
  await writeFile(
    join(target, "Contents", "MacOS", "Forma"),
    `#!/bin/zsh
out=$(/bin/zsh -lic 'cd "$1" && exec node scripts/launch.ts' forma ${quote(root)} 2>&1) && exit 0
/usr/bin/osascript -e 'on run argv' -e 'display alert "Forma не запустилась" message (item 1 of argv)' -e 'end run' -- "\${out: -600}"
exit 1
`,
    { mode: 0o755 },
  );
  console.log("Готово: " + target);
}

const command = process.argv[2] || "start";
try {
  if (command === "start") {
    await start();
    await show();
    console.log("Forma открыта: " + address);
  } else if (command === "stop") await stop();
  else if (command === "app") await app();
  else throw Error("Неизвестная команда: " + command);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
