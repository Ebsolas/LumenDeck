import { assertEquals } from "@std/assert";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  resolveIconRenderSource,
  writeSvgSources,
} from "../scripts/generate_icons.ts";
import { ICON_SPECS, svgFor } from "../scripts/icon_svgs.ts";
import { decodePng } from "../src/shared/png.ts";

Deno.test("assets/icons-src SVGs have no baked tile", () => {
  const dir = path.join(import.meta.dirname ?? ".", "../assets/icons-src");
  for (const spec of ICON_SPECS) {
    const file = path.join(dir, `${spec.file}.svg`);
    assertEquals(fs.existsSync(file), true, file);
    const svg = fs.readFileSync(file, "utf8");
    assertEquals(svg.includes('fill="#14161a"'), false, spec.file);
    assertEquals(svg.includes('y="103"'), false, spec.file);
  }
});

Deno.test("writeSvgSources skips existing files unless overwrite", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-svg-"));
  const marker = path.join(dir, `${ICON_SPECS[0].file}.svg`);
  fs.writeFileSync(marker, "KEEP\n");
  const skipped = writeSvgSources(dir, false);
  assertEquals(skipped.includes(marker), false);
  assertEquals(fs.readFileSync(marker, "utf8"), "KEEP\n");
  const written = writeSvgSources(dir, true);
  assertEquals(written.includes(marker), true);
  assertEquals(fs.readFileSync(marker, "utf8"), svgFor(ICON_SPECS[0]));
});

Deno.test("custom PNG wins over SVG source", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-icon-src-"));
  const svgDir = path.join(tmp, "svg");
  const customDir = path.join(tmp, "custom");
  fs.mkdirSync(svgDir);
  fs.mkdirSync(customDir);
  fs.writeFileSync(path.join(svgDir, "ps-brush.svg"), "<svg/>");
  fs.writeFileSync(path.join(customDir, "ps-brush.png"), "PNG");
  const custom = resolveIconRenderSource("ps-brush", svgDir, customDir);
  assertEquals(custom.kind, "custom-png");
  assertEquals(custom.path, path.join(customDir, "ps-brush.png"));
  const src = resolveIconRenderSource("ps-size", svgDir, customDir);
  assertEquals(src.kind, "src-svg");
  fs.writeFileSync(path.join(customDir, "ps-size.svg"), "<svg/>");
  const csvg = resolveIconRenderSource("ps-size", svgDir, customDir);
  assertEquals(csvg.kind, "custom-svg");
});

Deno.test("rsvg glyph PNG has transparent pixels", () => {
  const spec = ICON_SPECS.find((s) => s.file === "ps-brush");
  if (!spec) throw new Error("ps-brush");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-glyph-"));
  const svg = path.join(dir, "ps-brush.svg");
  const png = path.join(dir, "ps-brush.png");
  fs.writeFileSync(svg, svgFor(spec));
  const r = spawnSync("rsvg-convert", [
    "-w",
    "112",
    "-h",
    "112",
    "-o",
    png,
    svg,
  ], { encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(`rsvg-convert: ${r.stderr || r.stdout || r.status}`);
  }
  const decoded = decodePng(fs.readFileSync(png));
  assertEquals(decoded.width, 112);
  let transparent = 0;
  let opaque = 0;
  for (let i = 3; i < decoded.rgba.length; i += 4) {
    if (decoded.rgba[i] < 128) transparent++;
    else opaque++;
  }
  assertEquals(transparent > 1000, true, `transparent=${transparent}`);
  assertEquals(opaque > 100, true, `opaque=${opaque}`);
});
