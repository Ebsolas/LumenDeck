import { assertEquals } from "@std/assert";
import { PROFILES, validateDiskProfile } from "../src/profiles/build.ts";
import {
  ACTIONS,
  KEY_OPENDECK_TITLES,
  PROFILE_IMAGE_PREFIX,
} from "../src/shared/catalog.ts";
import { decodePng, encodePng, makeIcon } from "../src/shared/png.ts";
import { ICON_SPECS, svgFor } from "../scripts/icon_svgs.ts";
import defaults from "../data/defaults.json" with { type: "json" };
import * as fs from "node:fs";
import * as path from "node:path";

Deno.test("N4 Pro geometry", () => {
  assertEquals(defaults.n4pro.rows * defaults.n4pro.columns, 10);
  assertEquals(defaults.n4pro.encoders, 4);
  assertEquals(defaults.n4pro.touchpoints, 0);
  assertEquals(defaults.n4pro.infobars, 0);
  assertEquals(defaults.n4pro.namespace, "n4");
});

Deno.test("every shipped profile matches OpenDeck disk schema", () => {
  for (const [name, build] of Object.entries(PROFILES)) {
    const p = build();
    const errors = validateDiskProfile(p);
    assertEquals(errors, [], `${name}: ${errors.join(", ")}`);
  }
});

Deno.test("icon generator produces PNG signature", () => {
  const png = makeIcon("PS", [20, 40, 80]);
  assertEquals(png.subarray(0, 8).toString("binary"), "\x89PNG\r\n\x1a\n");
  assertEquals(png.length > 100, true);
});

Deno.test("action catalog is non-empty and unique", () => {
  const uuids = ACTIONS.map((a) => a.uuid);
  assertEquals(new Set(uuids).size, uuids.length);
  assertEquals(ACTIONS.length > 30, true);
});

Deno.test("profile state images resolve under the plugin folder", () => {
  const prefix = `${PROFILE_IMAGE_PREFIX}/`;
  const root = path.join(import.meta.dirname ?? ".", "..");
  const pluginIcons = path.join(
    root,
    "dist/com.lumendeck.adobe.sdPlugin/icons",
  );
  const built = fs.existsSync(pluginIcons);
  for (const [name, build] of Object.entries(PROFILES)) {
    const p = build();
    const slots = [...p.keys, ...p.sliders];
    for (const slot of slots) {
      if (!slot) continue;
      if (slot.action.plugin !== "com.lumendeck.adobe.sdPlugin") continue;
      for (const state of slot.states) {
        const image = String(state.image ?? "");
        if (!image) continue;
        assertEquals(
          image.startsWith(prefix),
          true,
          `${name} ${slot.action.uuid} image ${image}`,
        );
        const file = image.slice(prefix.length);
        if (built) {
          const onDisk = path.join(
            root,
            "dist/com.lumendeck.adobe.sdPlugin",
            file,
          );
          assertEquals(fs.existsSync(onDisk), true, `missing ${file}`);
        }
      }
    }
  }
});

Deno.test("glyph SVG set covers every catalog icon", () => {
  const files = new Set(ICON_SPECS.map((s) => s.file));
  for (const a of ACTIONS) {
    const name = a.icon.split("/").pop() ?? "";
    assertEquals(files.has(name), true, `no glyph for ${a.icon}`);
  }
  assertEquals(
    files.has("lr-r0"),
    true,
    "rating 0 glyph missing from ICON_SPECS",
  );
});

Deno.test("kept OpenDeck titles are one word", () => {
  for (const [id, title] of Object.entries(KEY_OPENDECK_TITLES)) {
    assertEquals(title.includes(" "), false, `${id} ${title}`);
    assertEquals(title.length > 0, true, id);
  }
});

Deno.test("every key and encoder state is bottom-aligned on #14161a", () => {
  for (const [name, build] of Object.entries(PROFILES)) {
    const p = build();
    const slots = [...p.keys, ...p.sliders];
    for (const slot of slots) {
      if (!slot) continue;
      const states = [...slot.states, ...slot.action.states];
      for (const state of states) {
        assertEquals(
          state.alignment,
          "bottom",
          `${name} ${slot.action.uuid} alignment`,
        );
        assertEquals(
          state.background_colour,
          "#14161a",
          `${name} ${slot.action.uuid} background_colour`,
        );
      }
    }
  }
});

Deno.test("glyph SVGs have no baked tile or accent bar", () => {
  for (const spec of ICON_SPECS) {
    const svg = svgFor(spec);
    assertEquals(
      svg.includes('fill="#14161a"'),
      false,
      `${spec.file} baked tile`,
    );
    assertEquals(svg.includes('y="103"'), false, `${spec.file} accent bar`);
  }
});

Deno.test("encodePng round-trip keeps transparent pixels", () => {
  const rgba = new Uint8Array(4 * 4 * 4);
  rgba[0] = 255;
  rgba[1] = 255;
  rgba[2] = 255;
  rgba[3] = 255;
  rgba[7] = 0;
  const png = encodePng(4, 4, rgba);
  const decoded = decodePng(png);
  assertEquals(decoded.width, 4);
  assertEquals(decoded.height, 4);
  assertEquals(decoded.rgba[3], 255);
  assertEquals(decoded.rgba[7], 0);
});

Deno.test("shipped encoder settings include strip tap and swipe", () => {
  const ps = PROFILES["n4pro-photoshop-main"]();
  const lr = PROFILES["n4pro-lightroom-classic-main"]();
  const psDial = ps.sliders[0];
  const lrDial = lr.sliders[0];
  if (!psDial || !lrDial) throw new Error("missing dials");
  assertEquals(psDial.settings.tapAction, "picker");
  assertEquals(psDial.settings.longPressAction, "toggle");
  assertEquals(psDial.settings.swipeLeftAction, "ps.undo");
  assertEquals(psDial.settings.swipeRightAction, "ps.redo");
  assertEquals(String(psDial.settings.functionList).startsWith("size"), true);
  assertEquals(psDial.settings.menuTimeout, 5);
  assertEquals(lrDial.settings.tapAction, "picker");
  assertEquals(lrDial.settings.longPressAction, "page.cycle");
  assertEquals(lrDial.settings.swipeLeftAction, "lr.photo.prev");
  assertEquals(lrDial.settings.swipeRightAction, "lr.photo.next");
  assertEquals(
    String(lrDial.settings.functionList).includes("exposure"),
    true,
  );
});
