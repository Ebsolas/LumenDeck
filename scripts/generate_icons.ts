import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ACTIONS, KEY_OPENDECK_TITLES } from "../src/shared/catalog.ts";
import {
  contactSheetSvg,
  ICON_SPECS,
  svgFor,
  TILE_SIZE,
  transparencyProofSheetSvg,
} from "./icon_svgs.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SVG_DIR = path.join(ROOT, "assets", "icons-src");
const CUSTOM_DIR = path.join(ROOT, "assets", "icons-custom");
// Optional preview sheets (contact sheets, strip mock-ups, SVG zip) are only
// written when LUMENDECK_PREVIEW_DIR is set. Subfolders keep the old names.
const PREVIEW_DIR = process.env.LUMENDECK_PREVIEW_DIR ?? "";
function previewDir(name: string): string {
  return PREVIEW_DIR ? path.join(PREVIEW_DIR, name) : "";
}
const CONTACT_DIR = previewDir("polish-1");
const STRIP_MOCK_DIR = previewDir("polish-1b");
const PICKER_MOCK_DIR = previewDir("polish-2");
const POLISH3_DIR = previewDir("polish-3");

const PS_STRIP_SECTIONS: Array<{ file: string; title: string; value: string }> =
  [
    { file: "ps-size", title: "Size", value: "20" },
    { file: "ps-hard", title: "Hardness", value: "100" },
    { file: "ps-opacity", title: "Opacity", value: "100" },
    { file: "ps-zoom", title: "Zoom", value: "100" },
  ];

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

export type IconWriteOpts = {
  svgDir?: string;
  customDir?: string;
  overwriteSvgs?: boolean;
};

export function overwriteSvgsRequested(env = process.env): boolean {
  return env.LUMENDECK_OVERWRITE_SVGS === "1";
}

export function writeSvgSources(
  dir = SVG_DIR,
  overwrite = overwriteSvgsRequested(),
): string[] {
  fs.mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const spec of ICON_SPECS) {
    const file = path.join(dir, `${spec.file}.svg`);
    if (!overwrite && fs.existsSync(file)) continue;
    fs.writeFileSync(file, svgFor(spec));
    written.push(file);
  }
  return written;
}

export function writeIcons(dir: string, opts: IconWriteOpts = {}): string[] {
  const bin = rsvg();
  const svgDir = opts.svgDir ?? SVG_DIR;
  const customDir = opts.customDir ?? CUSTOM_DIR;
  const overwrite = opts.overwriteSvgs ?? overwriteSvgsRequested();
  writeSvgSources(svgDir, overwrite);
  fs.mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const spec of ICON_SPECS) {
    const png = path.join(dir, `${spec.file}.png`);
    const src = resolveIconRenderSource(spec.file, svgDir, customDir);
    if (src.kind === "custom-png") {
      fs.copyFileSync(src.path, png);
    } else {
      if (src.kind === "src-svg" && !fs.existsSync(src.path)) {
        const spec2 = ICON_SPECS.find((s) => s.file === spec.file);
        if (spec2) fs.writeFileSync(src.path, svgFor(spec2));
      }
      renderSvg(bin, src.path, png, TILE_SIZE);
    }
    written.push(png);
  }
  return written;
}

export function resolveIconRenderSource(
  file: string,
  svgDir: string,
  customDir: string,
): { kind: "custom-png" | "custom-svg" | "src-svg"; path: string } {
  const customPng = path.join(customDir, `${file}.png`);
  if (fs.existsSync(customPng)) {
    return { kind: "custom-png", path: customPng };
  }
  const customSvg = path.join(customDir, `${file}.svg`);
  if (fs.existsSync(customSvg)) {
    return { kind: "custom-svg", path: customSvg };
  }
  return { kind: "src-svg", path: path.join(svgDir, `${file}.svg`) };
}

export function writeUxpIcon(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, "icon.png");
  const custom = path.join(CUSTOM_DIR, "plugin.svg");
  const plugin = fs.existsSync(custom)
    ? custom
    : path.join(SVG_DIR, "plugin.svg");
  if (!fs.existsSync(plugin)) writeSvgSources();
  renderSvg(rsvg(), plugin, dest, TILE_SIZE);
  return dest;
}

export function writePluginAssets(pluginRoot: string): string[] {
  const written = writeIcons(path.join(pluginRoot, "icons"));
  const def = path.join(pluginRoot, "actionDefaultImage.png");
  fs.copyFileSync(path.join(pluginRoot, "icons", "plugin.png"), def);
  written.push(def);
  if (CONTACT_DIR && fs.existsSync(CONTACT_DIR)) {
    written.push(...writeContactSheets(CONTACT_DIR));
  }
  if (STRIP_MOCK_DIR && fs.existsSync(STRIP_MOCK_DIR)) {
    written.push(...writeStripMocks(STRIP_MOCK_DIR));
  }
  if (PICKER_MOCK_DIR && fs.existsSync(PICKER_MOCK_DIR)) {
    written.push(...writePickerMocks(PICKER_MOCK_DIR));
  }
  if (POLISH3_DIR && fs.existsSync(POLISH3_DIR)) {
    written.push(...writeTransparencyContactSheet(POLISH3_DIR));
    written.push(writeSvgZip(POLISH3_DIR));
  }
  return written;
}

export function writeTransparencyContactSheet(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  writeSvgSources();
  const bin = rsvg();
  const tmp = path.join(os.tmpdir(), "lumendeck-contact-t");
  fs.mkdirSync(tmp, { recursive: true });
  const svgPath = path.join(tmp, "icon-contact-sheet.svg");
  fs.writeFileSync(svgPath, transparencyProofSheetSvg(ICON_SPECS));
  const pngPath = path.join(outDir, "icon-contact-sheet.png");
  const r = spawnSync(bin, ["-o", pngPath, svgPath], { encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(`transparency contact sheet: ${r.stderr || r.stdout}`);
  }
  return [pngPath];
}

export function writeSvgZip(
  outDir: string,
  svgDir = SVG_DIR,
): string {
  fs.mkdirSync(outDir, { recursive: true });
  writeSvgSources(svgDir);
  const zipPath = path.join(outDir, "lumendeck-icons-svg.zip");
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const names = ICON_SPECS.map((s) => `${s.file}.svg`);
  const r = spawnSync("zip", ["-q", zipPath, ...names], {
    cwd: svgDir,
    encoding: "utf8",
  });
  if (r.status !== 0) {
    const r2 = spawnSync("bsdtar", ["-a", "-cf", zipPath, ...names], {
      cwd: svgDir,
      encoding: "utf8",
    });
    if (r2.status !== 0) {
      throw new Error(`svg zip failed: ${r.stderr || r2.stderr}`);
    }
  }
  return zipPath;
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

function tileInner(file: string): string {
  const spec = ICON_SPECS.find((s) => s.file === file);
  if (!spec) throw new Error(`unknown icon ${file}`);
  return svgFor(spec)
    .replace(/<\?xml[^>]*>/, "")
    .replace(/<\/?svg[^>]*>/g, "")
    .trim();
}

/** Approximate 800×100 classic strip: four PS knobs, title + value, no glyph. */
export function stripClassicMockSvg(): string {
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 100" width="800" height="100">`,
    `<rect width="800" height="100" fill="#000000"/>`,
  ];
  PS_STRIP_SECTIONS.forEach((cell, i) => {
    const x = i * 200;
    if (i > 0) {
      parts.push(
        `<line x1="${x}" y1="10" x2="${x}" y2="90" stroke="#2a2d33" stroke-width="1"/>`,
      );
    }
    parts.push(
      `<text x="${
        x + 100
      }" y="36" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="600">${cell.title}</text>`,
      `<text x="${
        x + 100
      }" y="78" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="28" font-weight="600">${cell.value}</text>`,
    );
  });
  parts.push(`</svg>`);
  return parts.join("\n");
}

/** Approximate 800×100 icon strip: four PS knobs, glyph only. */
export function stripIconMockSvg(): string {
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 100" width="800" height="100">`,
    `<rect width="800" height="100" fill="#000000"/>`,
  ];
  PS_STRIP_SECTIONS.forEach((cell, i) => {
    const x = i * 200;
    if (i > 0) {
      parts.push(
        `<line x1="${x}" y1="10" x2="${x}" y2="90" stroke="#2a2d33" stroke-width="1"/>`,
      );
    }
    parts.push(
      `<svg x="${
        x + 64
      }" y="14" width="72" height="72" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${
        tileInner(cell.file)
      }</svg>`,
    );
  });
  parts.push(`</svg>`);
  return parts.join("\n");
}

export function writeStripMocks(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  const bin = rsvg();
  const tmp = path.join(os.tmpdir(), "lumendeck-strip-mock");
  fs.mkdirSync(tmp, { recursive: true });
  const jobs: Array<{ name: string; svg: string }> = [
    { name: "strip-mock.png", svg: stripClassicMockSvg() },
    { name: "strip-mock-icon.png", svg: stripIconMockSvg() },
  ];
  const written: string[] = [];
  for (const job of jobs) {
    const svgPath = path.join(tmp, `${job.name}.svg`);
    fs.writeFileSync(svgPath, job.svg);
    const pngPath = path.join(outDir, job.name);
    const r = spawnSync(bin, ["-o", pngPath, svgPath], { encoding: "utf8" });
    if (r.status !== 0) {
      throw new Error(`strip mock ${job.name}: ${r.stderr || r.stdout}`);
    }
    written.push(pngPath);
  }
  return written;
}

function pickerSection(
  x: number,
  file: string,
  value: string,
): string {
  return [
    `<svg x="${
      x + 16
    }" y="18" width="64" height="64" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${
      tileInner(file)
    }</svg>`,
    `<text x="${
      x + 136
    }" y="64" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="28" font-weight="600">${value}</text>`,
  ].join("");
}

function menuSection(
  x: number,
  files: string[],
  highlight: number,
  count: number,
): string {
  const left = files[0];
  const center = files[1];
  const right = files[2];
  const parts: string[] = [];
  if (left) {
    parts.push(
      `<svg x="${
        x + 10
      }" y="28" width="40" height="40" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${
        tileInner(left)
      }</svg>`,
    );
  }
  parts.push(
    `<rect x="${x + 68}" y="14" width="64" height="64" rx="8" fill="#1c2a38"/>`,
    `<svg x="${
      x + 70
    }" y="16" width="60" height="60" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${
      tileInner(center)
    }</svg>`,
  );
  if (right) {
    parts.push(
      `<svg x="${
        x + 150
      }" y="28" width="40" height="40" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">${
        tileInner(right)
      }</svg>`,
    );
  }
  const gap = 100 / (count + 1);
  for (let i = 0; i < count; i++) {
    const cx = x + 50 + gap * (i + 1);
    const filled = i === highlight;
    parts.push(
      `<circle cx="${cx}" cy="90" r="3" fill="${
        filled ? "#31A8FF" : "none"
      }" stroke="#c8c8c8" stroke-width="1.2"/>`,
    );
  }
  return parts.join("");
}

/** Approximate 800×100 picker strip: glyph + live value, no function-name text. */
export function stripPickerMockSvg(): string {
  const cells = [
    { file: "ps-size", value: "20" },
    { file: "ps-hard", value: "100" },
    { file: "ps-opacity", value: "100" },
    { file: "ps-zoom", value: "100" },
  ];
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 100" width="800" height="100">`,
    `<rect width="800" height="100" fill="#000000"/>`,
  ];
  cells.forEach((cell, i) => {
    const x = i * 200;
    if (i > 0) {
      parts.push(
        `<line x1="${x}" y1="10" x2="${x}" y2="90" stroke="#2a2d33" stroke-width="1"/>`,
      );
    }
    parts.push(pickerSection(x, cell.file, cell.value));
  });
  parts.push(`</svg>`);
  return parts.join("\n");
}

/** Approximate: menu open on knob 1 (size list, hardness highlighted). */
export function stripPickerMenuMockSvg(): string {
  const cells = [
    { file: "ps-size", value: "20" },
    { file: "ps-hard", value: "100" },
    { file: "ps-opacity", value: "100" },
    { file: "ps-zoom", value: "100" },
  ];
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 100" width="800" height="100">`,
    `<rect width="800" height="100" fill="#000000"/>`,
  ];
  cells.forEach((cell, i) => {
    const x = i * 200;
    if (i > 0) {
      parts.push(
        `<line x1="${x}" y1="10" x2="${x}" y2="90" stroke="#2a2d33" stroke-width="1"/>`,
      );
    }
    if (i === 0) {
      parts.push(
        menuSection(x, ["ps-size", "ps-hard", "ps-opacity"], 1, 4),
      );
    } else {
      parts.push(pickerSection(x, cell.file, cell.value));
    }
  });
  parts.push(`</svg>`);
  return parts.join("\n");
}

/** Approximate: after picking hardness on knob 1. */
export function stripPickerPickedMockSvg(): string {
  const cells = [
    { file: "ps-hard", value: "100" },
    { file: "ps-hard", value: "100" },
    { file: "ps-opacity", value: "100" },
    { file: "ps-zoom", value: "100" },
  ];
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 100" width="800" height="100">`,
    `<rect width="800" height="100" fill="#000000"/>`,
  ];
  cells.forEach((cell, i) => {
    const x = i * 200;
    if (i > 0) {
      parts.push(
        `<line x1="${x}" y1="10" x2="${x}" y2="90" stroke="#2a2d33" stroke-width="1"/>`,
      );
    }
    parts.push(pickerSection(x, cell.file, cell.value));
  });
  parts.push(`</svg>`);
  return parts.join("\n");
}

export function writePickerMocks(outDir: string): string[] {
  fs.mkdirSync(outDir, { recursive: true });
  const bin = rsvg();
  const tmp = path.join(os.tmpdir(), "lumendeck-picker-mock");
  fs.mkdirSync(tmp, { recursive: true });
  const jobs: Array<{ name: string; svg: string }> = [
    { name: "strip-mock-picker.png", svg: stripPickerMockSvg() },
    { name: "strip-mock-menu.png", svg: stripPickerMenuMockSvg() },
    { name: "strip-mock-picked.png", svg: stripPickerPickedMockSvg() },
  ];
  const written: string[] = [];
  for (const job of jobs) {
    const svgPath = path.join(tmp, `${job.name}.svg`);
    fs.writeFileSync(svgPath, job.svg);
    const pngPath = path.join(outDir, job.name);
    const r = spawnSync(bin, ["-o", pngPath, svgPath], { encoding: "utf8" });
    if (r.status !== 0) {
      throw new Error(`picker mock ${job.name}: ${r.stderr || r.stdout}`);
    }
    written.push(pngPath);
  }
  return written;
}

if ((import.meta as { main?: boolean }).main) {
  const out = process.argv[2] ?? "build/plugin/icons";
  writeIcons(out);
  if (CONTACT_DIR && fs.existsSync(CONTACT_DIR)) {
    writeContactSheets(CONTACT_DIR);
  }
  if (STRIP_MOCK_DIR && fs.existsSync(STRIP_MOCK_DIR)) {
    writeStripMocks(STRIP_MOCK_DIR);
  }
  if (PICKER_MOCK_DIR && fs.existsSync(PICKER_MOCK_DIR)) {
    writePickerMocks(PICKER_MOCK_DIR);
  }
  if (POLISH3_DIR && fs.existsSync(POLISH3_DIR)) {
    writeTransparencyContactSheet(POLISH3_DIR);
    writeSvgZip(POLISH3_DIR);
  }
}
