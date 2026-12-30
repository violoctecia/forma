// npm run app      build Forma.app and put it into ~/Applications
// npm run app:dmg  build dist/Forma.dmg to give to other people
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "vite";

const exec = promisify(execFile);
const root = join(import.meta.dirname, "..");
const id = "com.violoctecia.forma";
// The Node inside the app. The checksum is from nodejs.org/dist/<version>/SHASUMS256.txt
const node = {
  version: "v22.24.0",
  sha256: "3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b",
};
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const work = await mkdtemp(join(tmpdir(), "forma-app-"));

async function nodeBinary() {
  const name = `node-${node.version}-darwin-arm64`;
  const kept = join(homedir(), "Library", "Caches", "forma-build", name + ".tar.gz");
  let archive = await readFile(kept).catch(() => undefined);
  const right = (data: Buffer) => createHash("sha256").update(data).digest("hex") === node.sha256;
  if (!archive || !right(archive)) {
    console.log("Downloading Node " + node.version);
    const response = await fetch(`https://nodejs.org/dist/${node.version}/${name}.tar.gz`);
    if (!response.ok) throw Error("nodejs.org answered " + response.status);
    archive = Buffer.from(await response.arrayBuffer());
    if (!right(archive)) throw Error("The downloaded Node does not match its checksum");
    await mkdir(join(kept, ".."), { recursive: true });
    await writeFile(kept, archive);
  }
  await exec("/usr/bin/tar", ["-xzf", kept, "-C", work, name + "/bin/node", name + "/LICENSE"]);
  return { binary: join(work, name, "bin", "node"), license: join(work, name, "LICENSE") };
}
const buildPage = (outDir: string) =>
  build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
const buildServer = (outDir: string) =>
  build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    // One file, so the app carries no node_modules.
    ssr: { noExternal: true },
    build: {
      outDir,
      ssr: "src/server/main.ts",
      target: "node22",
      minify: true,
      rollupOptions: { output: { codeSplitting: false, entryFileNames: "server.js" } },
    },
  });
const buildWindow = (out: string) =>
  exec("/usr/bin/swiftc", [
    ...["-O", "-swift-version", "5", "-target", "arm64-apple-macosx15.0"],
    ...[join(root, "src/mac/Forma.swift"), "-o", out],
  ]).catch((e) => {
    throw e.code === "ENOENT" ? Error("Install the tools first: xcode-select --install") : e;
  });

// The page and the server carry this code inside, and its authors ask to be named.
async function licenses() {
  const { stdout } = await exec("npm", ["ls", "--omit=dev", "--all", "--parseable"], { cwd: root });
  const texts = [await readFile(join(root, "assets", "fluent-license.txt"), "utf8")];
  for (const folder of stdout.trim().split("\n").slice(1)) {
    const { name, version, license } = JSON.parse(
      await readFile(join(folder, "package.json"), "utf8"),
    );
    const files = (await readdir(folder)).filter((x) => /^(licen[sc]e|copying|notice)/i.test(x));
    const parts = await Promise.all(files.map((x) => readFile(join(folder, x), "utf8")));
    texts.push([`${name} ${version} (${license})`, ...parts].join("\n\n"));
  }
  return texts.join("\n\n" + "-".repeat(72) + "\n\n");
}

const plist = (values: Record<string, string | boolean | string[]>) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${Object.entries(values)
  .map(([key, value]) => {
    const text =
      typeof value === "string"
        ? `<string>${value}</string>`
        : Array.isArray(value)
          ? `<array>${value.map((x) => `<string>${x}</string>`).join("")}</array>`
          : `<${value}/>`;
    return `  <key>${key}</key>${text}`;
  })
  .join("\n")}
</dict></plist>
`;
// The questions macOS asks on Forma's behalf.
const questions = {
  en: {
    NSMicrophoneUsageDescription: "Forma turns your speech into text on this Mac.",
    NSDesktopFolderUsageDescription: "Your projects can be here.",
    NSDocumentsFolderUsageDescription: "Your projects can be here.",
    NSDownloadsFolderUsageDescription: "Your projects can be here.",
    NSRemovableVolumesUsageDescription: "Your projects can be here.",
  },
  ru: {
    NSMicrophoneUsageDescription: "Forma превращает твою речь в текст на этом компьютере.",
    NSDesktopFolderUsageDescription: "Здесь могут быть твои проекты.",
    NSDocumentsFolderUsageDescription: "Здесь могут быть твои проекты.",
    NSDownloadsFolderUsageDescription: "Здесь могут быть твои проекты.",
    NSRemovableVolumesUsageDescription: "Здесь могут быть твои проекты.",
  },
};

async function buildApp() {
  const app = join(work, "Forma.app"),
    contents = join(app, "Contents"),
    resources = join(contents, "Resources");
  await mkdir(join(contents, "MacOS"), { recursive: true });
  await mkdir(resources);
  const [{ binary, license }] = await Promise.all([
    nodeBinary(),
    buildPage(join(resources, "page")),
    buildServer(join(resources, "server")),
    buildWindow(join(contents, "MacOS", "Forma")),
  ]);
  const server = join(contents, "MacOS", "forma-server");
  await copyFile(binary, server);
  await chmod(server, 0o755);
  await copyFile(license, join(resources, "node-license.txt"));
  await copyFile(join(root, "LICENSE"), join(resources, "license.txt"));
  await writeFile(join(resources, "third-party-licenses.txt"), await licenses());
  await copyFile(join(root, "assets", "forma.icns"), join(resources, "forma.icns"));
  await writeFile(join(resources, "server", "package.json"), '{"type":"module"}\n');
  await writeFile(
    join(contents, "Info.plist"),
    plist({
      CFBundleIdentifier: id,
      CFBundleName: "Forma",
      CFBundleExecutable: "Forma",
      CFBundleIconFile: "forma",
      CFBundlePackageType: "APPL",
      CFBundleShortVersionString: version,
      CFBundleVersion: version,
      CFBundleDevelopmentRegion: "en",
      CFBundleLocalizations: ["en", "ru"],
      LSMinimumSystemVersion: "15.0",
      LSApplicationCategoryType: "public.app-category.developer-tools",
      LSMultipleInstancesProhibited: true,
      NSHighResolutionCapable: true,
      ...questions.en,
    }),
  );
  for (const [language, texts] of Object.entries(questions)) {
    const folder = join(resources, language + ".lproj");
    await mkdir(folder);
    await writeFile(
      join(folder, "InfoPlist.strings"),
      Object.entries(texts)
        .map(([key, text]) => `${key} = ${JSON.stringify(text)};\n`)
        .join(""),
    );
  }
  // Without a paid Apple account the signature names nobody, so macOS warns once.
  // Node keeps its own: it carries the permissions the engine needs.
  await exec("/usr/bin/codesign", ["--force", "--sign", process.env.FORMA_SIGN || "-", app]);
  await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  return app;
}

async function install(app: string) {
  const folder = process.env.FORMA_APPS || join(homedir(), "Applications"),
    target = join(folder, "Forma.app");
  const known = await readFile(join(target, "Contents", "Info.plist"), "utf8").catch((e) =>
    e.code === "ENOENT" ? "" : Promise.reject(e),
  );
  // The second one only opened Forma in Chrome.
  if (known && ![id, "local.forma.launcher"].some((x) => known.includes(`<string>${x}</string>`)))
    throw Error(target + " is another app, not replacing it");
  await mkdir(folder, { recursive: true });
  const next = join(folder, ".Forma.app.new");
  await rm(next, { recursive: true, force: true });
  await cp(app, next, { recursive: true, verbatimSymlinks: true });
  if (known) await rm(target, { recursive: true });
  await rename(next, target);
  console.log("Done: " + target);
}
async function image(app: string) {
  const folder = join(work, "dmg"),
    target = join(root, "dist", "Forma.dmg");
  await mkdir(folder);
  await rename(app, join(folder, "Forma.app"));
  await symlink("/Applications", join(folder, "Applications"));
  await mkdir(join(root, "dist"), { recursive: true });
  await exec("/usr/bin/hdiutil", [
    ...["create", "-volname", "Forma", "-srcfolder", folder],
    ...["-format", "ULMO", "-ov", target],
  ]);
  console.log("Done: " + target);
}

try {
  const app = await buildApp();
  await (process.argv.includes("--dmg") ? image(app) : install(app));
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await rm(work, { recursive: true, force: true });
}
