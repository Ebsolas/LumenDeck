import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ACTIONS, KEY_OPENDECK_TITLES } from "../src/shared/catalog.ts";
import { contactSheetSvg, ICON_SPECS, svgFor, TILE_SIZE } from "./icon_svgs.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SVG_DIR = path.join(ROOT, "assets", "icons-src");
const CONTACT_DIR = "<local-path>/polish-1";

function rsvg(): string {
  for (const c of ["rsvg-convert", "/usr/bin/rsvg-convert"]) {
    const r = spawnSync(c, ["--version"], { encoding: "utf8" });
    if (r.status === 0) return c;
  }
  throw new Error("rsvg-convert not found");
}

function renderSvg(
  bin: string,
  svgPath: string,
  pngPath: string,
  size: number,
): void {
  const r = spawnSync(bin, [
    "-w",
    String(size),
    "-h",
    String(size),
    "-o",
    pngPath,
    svgPath,
  ], {
    encoding: "utf8",
  });
  if (r.status !== 0) {
    throw new Error(
      `rsvg-convert failed for ${svgPath}: ${r.stderr || r.stdout || r.status}`,
    );
  }
}

export function writeSvgSources(dir = SVG_DIR): string[] {
  fs.mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const spec of ICON_SPECS) {
    const file = path.join(dir, `${spec.file}.svg`);
    fs.writeFileSync(file, svgFor(spec));
    written.push(file);
  }
  return written;
}

export function writeIcons(dir: string): string[] {
  const bin = rsvg();
  writeSvgSources();
  fs.mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const spec of ICON_SPECS) {
    const svg = path.join(SVG_DIR, `${spec.file}.svg`);
    const png = path.join(dir, `${spec.file}.png`);
    renderSvg(bin, svg, png, TILE_SIZE);
    written.push(png);
  }
  return written;
}

export function writeUxpIcon(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, "icon.png");
  const plugin = path.join(SVG_DIR, "plugin.svg");
  if (!fs.existsSync(plugin)) writeSvgSources();
  renderSvg(rsvg(), plugin, dest, TILE_SIZE);
  return dest;
}

export function writePluginAssets(pluginRoot: string): string[] {
  const written = writeIcons(path.join(pluginRoot, "icons"));
  const def = path.join(pluginRoot, "actionDefaultImage.png");
  fs.copyFileSync(path.join(pluginRoot, "icons", "plugin.png"), def);
  written.push(def);
  if (fs.existsSync(CONTACT_DIR)) {
    written.push(...writeContactSheets(CONTACT_DIR));
  }
  return written;
}

function titleByFile(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of ACTIONS) {
    const file = a.icon.split("/").pop() ?? "";
    const title =
      KEY_OPENDECK_TITLES[a.uuid.replace(/^com\.lumendeck\.adobe\./, "")];
    if (title) out[file] = title;
  }
  return out;
}

export function writeContactSheets(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  writeSvgSources();
  const bin = rsvg();
  const titles = titleByFile();
  const tmp = path.join(os.tmpdir(), "lumendeck-contact");
  fs.mkdirSync(tmp, { recursive: true });
  const written: string[] = [];
  const jobs: Array<{ name: string; cell: number; captions: boolean }> = [
    { name: "icon-contact-sheet.png", cell: 112, captions: true },
    { name: "icon-contact-sheet-112.png", cell: 112, captions: false },
  ];
  for (const job of jobs) {
    const svgPath = path.join(tmp, `${job.name}.svg`);
    fs.writeFileSync(
      svgPath,
      contactSheetSvg(ICON_SPECS, {
        cell: job.cell,
        captions: job.captions,
        titles,
      }),
    );
    const pngPath = path.join(outDir, job.name);
    const r = spawnSync(bin, ["-o", pngPath, svgPath], { encoding: "utf8" });
    if (r.status !== 0) {
      throw new Error(`contact sheet ${job.name}: ${r.stderr || r.stdout}`);
    }
    written.push(pngPath);
  }
  return written;
}

if ((import.meta as { main?: boolean }).main) {
  const out = process.argv[2] ?? "build/plugin/icons";
  writeIcons(out);
  if (fs.existsSync(CONTACT_DIR)) writeContactSheets(CONTACT_DIR);
}
