import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { createHash } from "node:crypto";
import { writePluginAssets, writeUxpIcon } from "./generate_icons.ts";
import { buildManifest } from "../src/plugin/manifest.ts";
import { PROFILES } from "../src/profiles/build.ts";
import {
  formatStampedVersion,
  parseBuildNumber,
} from "../src/shared/version.ts";
import defaults from "../data/defaults.json" with { type: "json" };
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = path.join(ROOT, "build");
const DIST = path.join(ROOT, "dist");
const PLUGIN_DIR_NAME = "com.lumendeck.adobe.sdPlugin";

function copyDir(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function zipDir(srcDir: string, zipPath: string, innerName?: string): void {
  const parent = path.dirname(srcDir);
  const base = innerName ?? path.basename(srcDir);
  const tmpParent = parent;
  if (innerName && innerName !== path.basename(srcDir)) {
    // zip contents under a renamed folder
  }
  void tmpParent;
  const r = spawnSync("zip", ["-r", "-q", zipPath, base], { cwd: parent });
  if (r.status !== 0) {
    const r2 = spawnSync("bsdtar", ["-a", "-cf", zipPath, base], {
      cwd: parent,
    });
    if (r2.status !== 0) throw new Error("zip failed");
  }
}

function sha256(file: string): string {
  const h = createHash("sha256");
  h.update(fs.readFileSync(file));
  return h.digest("hex");
}

function stampPluginVersion(): string {
  const file = path.join(ROOT, "data", "build-number");
  const current = parseBuildNumber(
    fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "0",
  );
  const next = current + 1;
  fs.writeFileSync(file, `${next}\n`);
  return formatStampedVersion(defaults.version, next);
}

function main(): void {
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(BUILD, PLUGIN_DIR_NAME), { recursive: true });
  fs.mkdirSync(DIST, { recursive: true });

  const pluginRoot = path.join(BUILD, PLUGIN_DIR_NAME);
  writePluginAssets(pluginRoot);
  fs.mkdirSync(path.join(pluginRoot, "pi"), { recursive: true });
  fs.copyFileSync(
    path.join(ROOT, "src/plugin/pi/index.html"),
    path.join(pluginRoot, "pi/index.html"),
  );
  copyDir(
    path.join(ROOT, "src/plugin/layouts"),
    path.join(pluginRoot, "layouts"),
  );
  fs.mkdirSync(path.join(pluginRoot, "bin"), { recursive: true });
  fs.copyFileSync(
    path.join(ROOT, "src/plugin/ps-com-helper.ps1"),
    path.join(pluginRoot, "bin", "ps-com-helper.ps1"),
  );

  const bundle = spawnSync("deno", [
    "run",
    "-A",
    "npm:esbuild@0.25.0",
    path.join(ROOT, "src/plugin/main.ts"),
    "--bundle",
    "--platform=node",
    "--format=cjs",
    "--target=node20",
    `--outfile=${path.join(pluginRoot, "bin/plugin.cjs")}`,
  ], { cwd: ROOT, encoding: "utf8" });
  if (bundle.status !== 0) {
    process.stderr.write(bundle.stderr || bundle.stdout || "esbuild failed\n");
    throw new Error("bundle failed");
  }

  let codePathWin: string | undefined;
  const winOut = path.join(pluginRoot, "bin/lumendeck.exe");
  const compileWin = spawnSync("deno", [
    "compile",
    "-A",
    "--no-check",
    "--target",
    "x86_64-pc-windows-msvc",
    "--no-terminal",
    "-o",
    winOut,
    path.join(ROOT, "src/plugin/main.ts"),
  ], { cwd: ROOT, encoding: "utf8" });
  if (compileWin.status === 0 && fs.existsSync(winOut)) {
    const hdr = fs.readFileSync(winOut).subarray(0, 2).toString("ascii");
    if (hdr === "MZ") codePathWin = "bin/lumendeck.exe";
  }

  const linuxOut = path.join(BUILD, "lumendeck-linux");
  const compileLin = spawnSync("deno", [
    "compile",
    "-A",
    "--no-check",
    "-o",
    linuxOut,
    path.join(ROOT, "src/plugin/main.ts"),
  ], { cwd: ROOT, encoding: "utf8" });
  if (compileLin.status === 0 && fs.existsSync(linuxOut)) {
    const magic = fs.readFileSync(linuxOut).subarray(0, 4);
    if (magic[0] !== 0x7f || magic.toString("ascii", 1, 4) !== "ELF") {
      throw new Error("linux compile did not produce an ELF binary");
    }
    const smoke = spawnSync(linuxOut, [], { encoding: "utf8", timeout: 8000 });
    const text = `${smoke.stderr || ""}${smoke.stdout || ""}`;
    if (!text.includes("missing -port")) {
      process.stderr.write(`linux exe smoke unexpected:\n${text}\n`);
      throw new Error("linux exe argv smoke failed");
    }
  }

  const pluginVersion = stampPluginVersion();
  const manifest = buildManifest({
    codePath: "bin/plugin.cjs",
    codePathWin,
    version: pluginVersion,
  });
  fs.writeFileSync(
    path.join(pluginRoot, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );

  const profilesDir = path.join(BUILD, "profiles");
  fs.mkdirSync(profilesDir, { recursive: true });
  for (const [name, build] of Object.entries(PROFILES)) {
    fs.writeFileSync(
      path.join(profilesDir, `${name}.json`),
      JSON.stringify(build(), null, 2) + "\n",
    );
  }
  fs.copyFileSync(
    path.join(ROOT, "src/profiles/layouts.txt"),
    path.join(profilesDir, "layouts.txt"),
  );

  const appSwitchDir = path.join(BUILD, "app-switching");
  fs.mkdirSync(appSwitchDir, { recursive: true });
  const appSwitchProfiles: Array<[string, string]> = [
    ["n4pro-photoshop-main", "LumenDeck Photoshop.json"],
    ["n4pro-lightroom-classic-main", "LumenDeck Lightroom.json"],
    ["n4pro-photoshop-layers", "LumenDeck Photoshop Layers.json"],
    ["n4pro-lightroom-classic-library", "LumenDeck Lightroom Library.json"],
  ];
  for (const [srcName, destName] of appSwitchProfiles) {
    fs.copyFileSync(
      path.join(profilesDir, `${srcName}.json`),
      path.join(appSwitchDir, destName),
    );
  }
  fs.copyFileSync(
    path.join(ROOT, "src/app-switching/setup-app-switching.ps1"),
    path.join(appSwitchDir, "setup-app-switching.ps1"),
  );
  fs.copyFileSync(
    path.join(ROOT, "src/app-switching/README.txt"),
    path.join(appSwitchDir, "README.txt"),
  );

  const uxpSrc = path.join(ROOT, "src/photoshop");
  const uxpDest = path.join(BUILD, "com.lumendeck.photoshop");
  copyDir(uxpSrc, uxpDest);
  writeUxpIcon(path.join(uxpDest, "icons"));
  const ccx = path.join(DIST, "com.lumendeck.photoshop.ccx");
  {
    const r = spawnSync("zip", ["-r", "-q", ccx, "."], { cwd: uxpDest });
    if (r.status !== 0) {
      const r2 = spawnSync("bsdtar", ["-a", "-cf", ccx, "-C", uxpDest, "."], {
        cwd: ROOT,
      });
      if (r2.status !== 0) throw new Error("ccx zip failed");
    }
  }

  const lrSrc = path.join(ROOT, "src/lightroom/LumenDeck.lrplugin");
  const lrDest = path.join(BUILD, "LumenDeck.lrplugin");
  copyDir(lrSrc, lrDest);
  const lrZip = path.join(DIST, "LumenDeck.lrplugin.zip");
  zipDir(lrDest, lrZip);

  const sdZip = path.join(DIST, "com.lumendeck.adobe.sdPlugin.zip");
  zipDir(pluginRoot, sdZip);

  fs.copyFileSync(path.join(ROOT, "README.md"), path.join(DIST, "README.md"));
  fs.writeFileSync(path.join(DIST, "VERSION"), `${pluginVersion}\n`);
  copyDir(path.join(ROOT, "n4-leds"), path.join(DIST, "n4-leds"));
  copyDir(profilesDir, path.join(DIST, "profiles"));
  copyDir(appSwitchDir, path.join(DIST, "app-switching"));
  copyDir(uxpDest, path.join(DIST, "com.lumendeck.photoshop"));
  copyDir(lrDest, path.join(DIST, "LumenDeck.lrplugin"));
  copyDir(pluginRoot, path.join(DIST, PLUGIN_DIR_NAME));

  const simWin = path.join(DIST, "LumenDeckSimulator.exe");
  const simCompile = spawnSync("deno", [
    "compile",
    "-A",
    "--no-check",
    "--target",
    "x86_64-pc-windows-msvc",
    "-o",
    simWin,
    path.join(ROOT, "src/simulator/main.ts"),
  ], { cwd: ROOT, encoding: "utf8" });
  if (simCompile.status !== 0 || !fs.existsSync(simWin)) {
    process.stderr.write(
      simCompile.stderr || simCompile.stdout || "simulator compile failed\n",
    );
    throw new Error("simulator windows compile failed");
  }
  {
    const hdr = fs.readFileSync(simWin).subarray(0, 2).toString("ascii");
    if (hdr !== "MZ") throw new Error("simulator exe is not a Windows PE");
  }

  // Device plugin zips are optional inputs. Set LUMENDECK_STOCK_AKP05_ZIP and
  // LUMENDECK_PATCHED_AKP05_ZIP, or put them at the repo-relative defaults below.
  // A zip that is not found is skipped with a warning.
  const deviceZips: Array<[string, string, string]> = [
    [
      "LUMENDECK_STOCK_AKP05_ZIP",
      path.join(ROOT, "reference", "opendeck-akp05.plugin.zip"),
      "opendeck-akp05.plugin.zip",
    ],
    [
      "LUMENDECK_PATCHED_AKP05_ZIP",
      path.join(
        ROOT,
        "device-plugin",
        "opendeck-akp05-lumen",
        "dist-lumen",
        "opendeck-akp05-lumen2.plugin.zip",
      ),
      "opendeck-akp05-lumen2.plugin.zip",
    ],
  ];
  for (const [envName, fallback, outName] of deviceZips) {
    const fromEnv = process.env[envName];
    const src = fromEnv || fallback;
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(DIST, outName));
    } else if (fromEnv) {
      throw new Error(`${envName} points to a missing file: ${fromEnv}`);
    } else {
      process.stderr.write(
        `warning: ${outName} not included; set ${envName} to its path\n`,
      );
    }
  }

  const sums: string[] = [];
  function walk(dir: string): void {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name !== "SHA256SUMS") {
        const rel = path.relative(DIST, p).replaceAll("\\", "/");
        sums.push(`${sha256(p)}  ${rel}`);
      }
    }
  }
  walk(DIST);
  sums.sort();
  fs.writeFileSync(path.join(DIST, "SHA256SUMS"), sums.join("\n") + "\n");

  const destRoot = process.env.LUMENDECK_ARTIFACT_DIR || "";
  if (!destRoot) {
    process.stdout.write(
      `build complete: ${DIST} version ${pluginVersion} (no ISO: set LUMENDECK_ARTIFACT_DIR to also write deck-adobe.iso)\n`,
    );
    return;
  }
  fs.mkdirSync(destRoot, { recursive: true });
  copyDir(DIST, destRoot);

  const iso = path.join(destRoot, "deck-adobe.iso");
  const isoTmp = path.join(destRoot, `deck-adobe.iso.tmp.${process.pid}`);
  if (fs.existsSync(isoTmp)) fs.unlinkSync(isoTmp);
  const isoR = spawnSync("xorriso", [
    "-as",
    "mkisofs",
    "-R",
    "-J",
    "-V",
    "DECK_ADOBE",
    "-o",
    isoTmp,
    DIST,
  ], { encoding: "utf8" });
  if (isoR.status !== 0) {
    process.stderr.write(isoR.stderr || "xorriso failed\n");
    try {
      fs.unlinkSync(isoTmp);
    } catch {
      // ignore
    }
    throw new Error("xorriso failed");
  }
  fs.renameSync(isoTmp, iso);
  const listing = spawnSync("xorriso", ["-indev", iso, "-ls", "/"], {
    encoding: "utf8",
  });
  fs.writeFileSync(
    path.join(BUILD, "iso-listing.txt"),
    listing.stdout || listing.stderr || "",
  );
  const isoHash = sha256(iso);
  fs.appendFileSync(
    path.join(destRoot, "SHA256SUMS"),
    `${isoHash}  deck-adobe.iso\n`,
  );

  process.stdout.write(`build complete: ${DIST} version ${pluginVersion}\n`);
  void os;
}

main();
