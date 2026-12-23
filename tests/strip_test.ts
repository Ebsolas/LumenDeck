import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  appearanceFromSettings,
  encoderFeedbackPayload,
  normalizeBackgroundImage,
  normalizeHexColor,
  normalizeLongPressAction,
  normalizePressAction,
  normalizeStripLayout,
  normalizeSwipeAction,
  parseSwipeDatagram,
  solidColorDataUrl,
  stripLayoutPath,
  swipeActionFromSettings,
  swipeDelta,
  tapActionFromSettings,
} from "../src/shared/strip.ts";
import { type LumenConfig, normalizeConfig } from "../src/shared/config.ts";
import { percentOf, psDialById, sliderById } from "../src/shared/clamp.ts";
import {
  stripClassicMockSvg,
  stripIconMockSvg,
  stripPickerMenuMockSvg,
  stripPickerMockSvg,
  stripPickerPickedMockSvg,
} from "../scripts/generate_icons.ts";

const LAYOUT_DIR = path.join(
  import.meta.dirname ?? ".",
  "../src/plugin/layouts",
);

Deno.test("strip layout ids map to plugin JSON files", () => {
  assertEquals(normalizeStripLayout(undefined), "picker");
  assertEquals(normalizeStripLayout("nope"), "picker");
  assertEquals(normalizeStripLayout("bar"), "bar");
  assertEquals(normalizeStripLayout("icon"), "icon");
  assertEquals(normalizeStripLayout("classic"), "classic");
  assertEquals(normalizeStripLayout("picker"), "picker");
  assertEquals(stripLayoutPath("picker"), "layouts/picker.json");
  assertEquals(stripLayoutPath("classic"), "layouts/classic.json");
  assertEquals(stripLayoutPath("bar"), "layouts/bar.json");
  assertEquals(stripLayoutPath("icon"), "layouts/icon.json");
});

type LayoutFile = {
  id: string;
  items: { key: string; type: string; rect?: number[] }[];
};

function readLayout(name: string): LayoutFile {
  return JSON.parse(
    fs.readFileSync(path.join(LAYOUT_DIR, name), "utf8"),
  ) as LayoutFile;
}

Deno.test("shipped encoder layouts have expected keys", () => {
  const classic = readLayout("classic.json");
  const bar = readLayout("bar.json");
  const icon = readLayout("icon.json");
  const picker = readLayout("picker.json");
  const menu = readLayout("menu.json");
  assertEquals(classic.id, "classic");
  assertEquals(bar.id, "bar");
  assertEquals(icon.id, "icon");
  assertEquals(picker.id, "picker");
  assertEquals(menu.id, "menu");
  const keys = (layout: { items: { key: string }[] }) =>
    layout.items.map((i) => i.key).sort();
  // classic: label + value only. An empty icon item would make OpenDeck
  // paste the encoder state image (glyph + label stacked).
  assertEquals(keys(classic), ["background", "title", "value"]);
  assertEquals(keys(bar), ["background", "indicator", "title", "value"]);
  // icon: glyph only. An empty title item would fall back to the action name.
  assertEquals(keys(icon), ["background", "icon"]);
  // picker: glyph + live value, no title (no doubled function name).
  assertEquals(keys(picker), ["background", "icon", "value"]);
  assertEquals(picker.items.find((i) => i.key === "title"), undefined);
  // menu: three glyphs + dots, no text.
  assertEquals(keys(menu), ["background", "center", "dots", "left", "right"]);
  assertEquals(menu.items.find((i) => i.type === "text"), undefined);
  assertEquals(classic.items.find((i) => i.key === "icon"), undefined);
  assertEquals(icon.items.find((i) => i.key === "title"), undefined);
  assertEquals(icon.items.find((i) => i.key === "value"), undefined);
  assertEquals(
    bar.items.find((i) => i.key === "indicator")?.type,
    "bar",
  );
  for (
    const item of [
      ...classic.items,
      ...icon.items,
      ...picker.items,
      ...menu.items,
    ]
  ) {
    const r = item.rect;
    if (!r) continue;
    assertEquals(r.length, 4);
    assertEquals(r[0] >= 0 && r[1] >= 0, true, item.key);
    assertEquals(r[0] + r[2] <= 200, true, item.key);
    assertEquals(r[1] + r[3] <= 100, true, item.key);
  }
});

Deno.test("hex colors clamp to #rrggbb or empty", () => {
  assertEquals(normalizeHexColor(""), "");
  assertEquals(normalizeHexColor(undefined), "");
  assertEquals(normalizeHexColor("not-a-color"), "");
  assertEquals(normalizeHexColor("#fff"), "#ffffff");
  assertEquals(normalizeHexColor("ABC"), "#aabbcc");
  assertEquals(normalizeHexColor("#AABBCC"), "#aabbcc");
  assertEquals(normalizeHexColor("#aabbccdd"), "#aabbcc");
  assertEquals(normalizeHexColor("  #00FF00  "), "#00ff00");
});

Deno.test("background image rejects empty, newlines, and oversize", () => {
  assertEquals(normalizeBackgroundImage(""), "");
  assertEquals(normalizeBackgroundImage("icons/bg.png"), "icons/bg.png");
  assertEquals(normalizeBackgroundImage("a\nb"), "");
  assertEquals(normalizeBackgroundImage("x".repeat(2049)), "");
});

Deno.test("press action defaults to reset", () => {
  assertEquals(normalizePressAction(undefined), "reset");
  assertEquals(normalizePressAction("reset"), "reset");
  assertEquals(normalizePressAction("none"), "none");
  assertEquals(normalizePressAction("NONE"), "reset");
  assertEquals(normalizePressAction(""), "reset");
});

Deno.test("tapAction falls back to legacy pressAction", () => {
  assertEquals(tapActionFromSettings({}), "picker");
  assertEquals(tapActionFromSettings({ pressAction: "none" }), "none");
  assertEquals(tapActionFromSettings({ tapAction: "toggle" }), "toggle");
  assertEquals(tapActionFromSettings({ tapAction: "picker" }), "picker");
  assertEquals(
    tapActionFromSettings({ tapAction: "none", pressAction: "reset" }),
    "none",
  );
});

Deno.test("per-encoder swipe falls back to global", () => {
  assertEquals(
    swipeActionFromSettings({}, "left", "page.prev"),
    "page.prev",
  );
  assertEquals(
    swipeActionFromSettings(
      { swipeLeftAction: "ps.undo" },
      "left",
      "page.prev",
    ),
    "ps.undo",
  );
  assertEquals(
    swipeActionFromSettings({ swipeLeftAction: "" }, "left", "page.prev"),
    "page.prev",
  );
});

Deno.test("long press and swipe actions clamp", () => {
  assertEquals(normalizeLongPressAction(undefined), "page.cycle");
  assertEquals(normalizeLongPressAction("none"), "none");
  assertEquals(normalizeLongPressAction("nope"), "page.cycle");
  assertEquals(normalizeSwipeAction("page.prev", "page.next"), "page.prev");
  assertEquals(normalizeSwipeAction("nope", "page.next"), "page.next");
  assertEquals(normalizeSwipeAction("ps.undo", "page.prev"), "ps.undo");
  assertEquals(
    normalizeSwipeAction("lr.photo.next", "page.next"),
    "lr.photo.next",
  );
  assertEquals(swipeDelta("page.prev"), -1);
  assertEquals(swipeDelta("page.next"), 1);
  assertEquals(swipeDelta("none"), 0);
  assertEquals(swipeDelta("ps.undo"), 0);
});

Deno.test("swipe datagram parser", () => {
  const ok = parseSwipeDatagram(
    '{"v":1,"src":"opendeck-akp05","type":"swipe","device":"n4x","direction":"left"}',
  );
  assertEquals(ok, { direction: "left", device: "n4x" });
  assertEquals(parseSwipeDatagram("not json"), null);
  assertEquals(
    parseSwipeDatagram('{"v":1,"type":"swipe","direction":"up"}'),
    null,
  );
});

const EMPTY_APPEARANCE = {
  textColor: "",
  barFillColor: "",
  barBackgroundColor: "",
  backgroundColor: "",
  backgroundImage: "",
};

Deno.test("classic feedback omits indicator and uses string fields", () => {
  const payload = encoderFeedbackPayload(
    { ...EMPTY_APPEARANCE, layout: "classic" },
    "Exposure",
    "+0.05",
    50,
  );
  assertEquals(payload.title, "Exposure");
  assertEquals(payload.value, "+0.05");
  assertEquals(payload.indicator, undefined);
  assertEquals(payload.background, undefined);
  assertEquals(payload.icon, undefined);
});

Deno.test("icon feedback is glyph-only: no title, value, or extra pixmap", () => {
  const live = encoderFeedbackPayload(
    { ...EMPTY_APPEARANCE, layout: "icon" },
    "Size",
    "20",
    50,
  );
  assertEquals(live.title, undefined);
  assertEquals(live.value, undefined);
  assertEquals(live.icon, undefined);
  assertEquals(live.indicator, undefined);
  const flash = encoderFeedbackPayload(
    { ...EMPTY_APPEARANCE, layout: "icon" },
    "Undo",
    "",
    undefined,
  );
  assertEquals(flash.title, undefined);
  assertEquals(flash.value, undefined);
});

Deno.test("bar feedback sends percent and optional colors", () => {
  const plain = encoderFeedbackPayload(
    {
      layout: "bar",
      textColor: "",
      barFillColor: "",
      barBackgroundColor: "",
      backgroundColor: "",
      backgroundImage: "",
    },
    "Opacity",
    "80",
    80,
  );
  assertEquals(plain.indicator, 80);
  const colored = encoderFeedbackPayload(
    {
      layout: "bar",
      textColor: "#ffffff",
      barFillColor: "#3d8bfd",
      barBackgroundColor: "#222222",
      backgroundColor: "",
      backgroundImage: "",
    },
    "Opacity",
    "80",
    80,
  );
  assertEquals(colored.title, { value: "Opacity", color: "#ffffff" });
  assertEquals(colored.indicator, {
    value: 80,
    bar_fill_c: "#3d8bfd",
    bar_bg_c: "#222222",
  });
});

Deno.test("background color becomes a png data URL", () => {
  const payload = encoderFeedbackPayload(
    {
      layout: "classic",
      textColor: "",
      barFillColor: "",
      barBackgroundColor: "",
      backgroundColor: "#010203",
      backgroundImage: "",
    },
    "A",
    "1",
    undefined,
  );
  const url = String(payload.background);
  assertEquals(url.startsWith("data:image/png;base64,"), true);
  const generated = solidColorDataUrl("#010203");
  assertEquals(url, generated);
});

Deno.test("picker feedback is glyph + value, never a title", () => {
  const payload = encoderFeedbackPayload(
    { ...EMPTY_APPEARANCE, layout: "picker" },
    "Size",
    "20",
    50,
    "icons/ps-size.png",
  );
  assertEquals(payload.title, undefined);
  assertEquals(payload.value, "20");
  assertEquals(payload.icon, "icons/ps-size.png");
});

Deno.test("normalizeConfig keeps strip defaults on old files", () => {
  const cfg = normalizeConfig({
    token: "a".repeat(32),
    photoshopPort: 19841,
    lightroomPort: 19842,
    lightroomListenPort: 19843,
  });
  assertEquals(cfg.stripLayout, "picker");
  assertEquals(cfg.stripTextColor, "");
  assertEquals(cfg.stripBarFillColor, "");
  assertEquals(cfg.stripBarBackgroundColor, "");
  assertEquals(cfg.stripBackgroundColor, "#14161a");
  assertEquals(cfg.stripBackgroundImage, "");
  assertEquals(cfg.stripSwipePort, 19844);
  assertEquals(cfg.swipeLeftAction, "page.prev");
  assertEquals(cfg.swipeRightAction, "page.next");
  const off = normalizeConfig({
    token: "a".repeat(32),
    stripSwipePort: 0,
  });
  assertEquals(off.stripSwipePort, 0);
});

Deno.test("normalizeConfig clamps strip fields", () => {
  const cfg = normalizeConfig({
    token: "a".repeat(32),
    stripLayout: "bar",
    stripTextColor: "#FFF",
    stripBarFillColor: "not-hex",
    stripBarBackgroundColor: "#11223344",
    stripBackgroundColor: "00ff00",
    stripBackgroundImage: " layouts/bg.png ",
  });
  assertEquals(cfg.stripLayout, "bar");
  assertEquals(cfg.stripTextColor, "#ffffff");
  assertEquals(cfg.stripBarFillColor, "");
  assertEquals(cfg.stripBarBackgroundColor, "#112233");
  assertEquals(cfg.stripBackgroundColor, "#00ff00");
  assertEquals(cfg.stripBackgroundImage, "layouts/bg.png");
  const invalid = normalizeConfig({
    token: "a".repeat(32),
    stripLayout: "nope",
  } as unknown as Partial<LumenConfig>);
  assertEquals(invalid.stripLayout, "picker");
});

Deno.test("percentOf maps range onto 0-100", () => {
  const opacity = psDialById("opacity");
  assertEquals(percentOf(opacity, 0), 0);
  assertEquals(percentOf(opacity, 100), 100);
  assertEquals(percentOf(opacity, 50), 50);
  const exposure = sliderById("exposure");
  assertEquals(percentOf(exposure, -5), 0);
  assertEquals(percentOf(exposure, 5), 100);
  assertEquals(percentOf(exposure, 0), 50);
  assertEquals(percentOf(opacity, 1000), 100);
});

Deno.test("per-encoder strip background overrides global", () => {
  const global = {
    ...EMPTY_APPEARANCE,
    layout: "picker" as const,
    backgroundColor: "#14161a",
  };
  const none = appearanceFromSettings(global, {});
  assertEquals(none.backgroundColor, "#14161a");
  const color = appearanceFromSettings(global, {
    stripBackgroundColor: "#ff0000",
  });
  assertEquals(color.backgroundColor, "#ff0000");
  const img = appearanceFromSettings(global, {
    stripBackgroundImage: "icons/bg.png",
  });
  assertEquals(img.backgroundImage, "icons/bg.png");
  const payload = encoderFeedbackPayload(color, "A", "1", undefined);
  assertEquals(payload.background, solidColorDataUrl("#ff0000"));
});

Deno.test("strip mocks are title+value or glyph, never both", () => {
  const classic = stripClassicMockSvg();
  assertEquals(classic.includes(">Size<"), true);
  assertEquals(classic.includes(">Hardness<"), true);
  assertEquals(classic.includes(">Opacity<"), true);
  assertEquals(classic.includes(">Zoom<"), true);
  assertEquals(classic.includes(`viewBox="0 0 ${112} ${112}"`), false);
  const icon = stripIconMockSvg();
  assertEquals(icon.includes(">Size<"), false);
  assertEquals(icon.includes(">Hardness<"), false);
  assertEquals(icon.includes(`viewBox="0 0 ${112} ${112}"`), true);
  const picker = stripPickerMockSvg();
  assertEquals(picker.includes(">Size<"), false);
  assertEquals(picker.includes(">Hardness<"), false);
  assertEquals(picker.includes(">20<"), true);
  const menu = stripPickerMenuMockSvg();
  assertEquals(menu.includes(">Size<"), false);
  assertEquals(menu.includes(">Hardness<"), false);
  const picked = stripPickerPickedMockSvg();
  assertEquals(picked.includes(">Size<"), false);
  assertEquals(picked.includes(">100<"), true);
});
