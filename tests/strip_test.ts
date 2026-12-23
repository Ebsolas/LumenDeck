import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as path from "node:path";
import {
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

const LAYOUT_DIR = path.join(
  import.meta.dirname ?? ".",
  "../src/plugin/layouts",
);

Deno.test("strip layout ids map to plugin JSON files", () => {
  assertEquals(normalizeStripLayout(undefined), "classic");
  assertEquals(normalizeStripLayout("nope"), "classic");
  assertEquals(normalizeStripLayout("bar"), "bar");
  assertEquals(normalizeStripLayout("icon"), "icon");
  assertEquals(normalizeStripLayout("classic"), "classic");
  assertEquals(stripLayoutPath("classic"), "layouts/classic.json");
  assertEquals(stripLayoutPath("bar"), "layouts/bar.json");
  assertEquals(stripLayoutPath("icon"), "layouts/icon.json");
});

Deno.test("shipped encoder layouts have expected keys", () => {
  const classic = JSON.parse(
    fs.readFileSync(path.join(LAYOUT_DIR, "classic.json"), "utf8"),
  ) as { id: string; items: { key: string; type: string }[] };
  const bar = JSON.parse(
    fs.readFileSync(path.join(LAYOUT_DIR, "bar.json"), "utf8"),
  ) as { id: string; items: { key: string; type: string }[] };
  const icon = JSON.parse(
    fs.readFileSync(path.join(LAYOUT_DIR, "icon.json"), "utf8"),
  ) as { id: string; items: { key: string; type: string }[] };
  assertEquals(classic.id, "classic");
  assertEquals(bar.id, "bar");
  assertEquals(icon.id, "icon");
  const keys = (layout: { items: { key: string }[] }) =>
    layout.items.map((i) => i.key).sort();
  assertEquals(keys(classic), ["background", "icon", "title", "value"]);
  assertEquals(keys(bar), ["background", "indicator", "title", "value"]);
  assertEquals(keys(icon), ["background", "icon", "title"]);
  assertEquals(
    bar.items.find((i) => i.key === "indicator")?.type,
    "bar",
  );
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
  assertEquals(tapActionFromSettings({}), "reset");
  assertEquals(tapActionFromSettings({ pressAction: "none" }), "none");
  assertEquals(tapActionFromSettings({ tapAction: "toggle" }), "toggle");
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

Deno.test("classic feedback omits indicator and uses string fields", () => {
  const payload = encoderFeedbackPayload(
    {
      layout: "classic",
      textColor: "",
      barFillColor: "",
      barBackgroundColor: "",
      backgroundColor: "",
      backgroundImage: "",
    },
    "Exposure",
    "+0.05",
    50,
  );
  assertEquals(payload.title, "Exposure");
  assertEquals(payload.value, "+0.05");
  assertEquals(payload.indicator, undefined);
  assertEquals(payload.background, undefined);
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

Deno.test("normalizeConfig keeps strip defaults on old files", () => {
  const cfg = normalizeConfig({
    token: "a".repeat(32),
    photoshopPort: 19841,
    lightroomPort: 19842,
    lightroomListenPort: 19843,
  });
  assertEquals(cfg.stripLayout, "classic");
  assertEquals(cfg.stripTextColor, "");
  assertEquals(cfg.stripBarFillColor, "");
  assertEquals(cfg.stripBarBackgroundColor, "");
  assertEquals(cfg.stripBackgroundColor, "");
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
  assertEquals(invalid.stripLayout, "classic");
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
