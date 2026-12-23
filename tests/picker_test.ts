import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  canonicalFnId,
  defaultListForUuid,
  dotsDataUrl,
  emptyPickerSession,
  encoderPickerSettings,
  functionListFromSettings,
  glyphWindow,
  loadStripState,
  menuFeedbackPayload,
  nativeFnId,
  normalizeMenuTimeout,
  normalizeStripState,
  parseFunctionList,
  pickerFn,
  pickerPersistenceKey,
  reducePicker,
  resolveSelection,
  saveStripState,
  scrollHighlight,
  type SlotInfo,
  wrapIndex,
} from "../src/shared/picker.ts";
import { ACTION_PREFIX } from "../src/shared/catalog.ts";

function slot(
  context: string,
  list: string[],
  key: string,
  pickerEnabled = true,
): SlotInfo {
  return { context, key, list, pickerEnabled };
}

Deno.test("invalid list entries are ignored; empty falls back", () => {
  assertEquals(canonicalFnId("temp"), "temperature");
  assertEquals(canonicalFnId("brushSize"), "size");
  assertEquals(canonicalFnId("nope"), undefined);
  assertEquals(
    parseFunctionList("size,nope,hardness,size,??", ["zoom"]),
    ["size", "hardness"],
  );
  assertEquals(parseFunctionList("nope,also-bad", ["size", "flow"]), [
    "size",
    "flow",
  ]);
  assertEquals(parseFunctionList("", ["opacity"]), ["opacity"]);
  assertEquals(
    functionListFromSettings(
      { functionList: "bogus" },
      `${ACTION_PREFIX}.ps.dial.size`,
    ),
    defaultListForUuid(`${ACTION_PREFIX}.ps.dial.size`),
  );
});

Deno.test("default lists per Photoshop and Lightroom knobs", () => {
  assertEquals(nativeFnId(`${ACTION_PREFIX}.ps.dial.size`), "size");
  assertEquals(nativeFnId(`${ACTION_PREFIX}.ps.view.rotate`), "rotate");
  assertEquals(nativeFnId(`${ACTION_PREFIX}.lr.dial.0`), "exposure");
  assertEquals(defaultListForUuid(`${ACTION_PREFIX}.ps.dial.size`), [
    "size",
    "hardness",
    "opacity",
    "flow",
  ]);
  assertEquals(defaultListForUuid(`${ACTION_PREFIX}.ps.dial.zoom`), [
    "zoom",
    "rotate",
    "history",
  ]);
  assertEquals(defaultListForUuid(`${ACTION_PREFIX}.lr.dial.2`), [
    "temperature",
    "tint",
    "vibrance",
    "saturation",
  ]);
  const shipped = encoderPickerSettings(`${ACTION_PREFIX}.ps.dial.size`);
  assertEquals(shipped.tapAction, "picker");
  assertEquals(shipped.functionList.includes("size"), true);
});

Deno.test("highlight scroll wraps", () => {
  assertEquals(wrapIndex(-1, 4), 3);
  assertEquals(scrollHighlight(0, -1, 4), 3);
  assertEquals(scrollHighlight(3, 1, 4), 0);
  assertEquals(scrollHighlight(1, 5, 4), 2);
  const w = glyphWindow(["size", "hardness", "opacity", "flow"], 0);
  assertEquals(w.left, "flow");
  assertEquals(w.center, "size");
  assertEquals(w.right, "hardness");
});

Deno.test("menu state machine: open, scroll, pick, timeout, reset", () => {
  const a = slot("enc0", ["size", "hardness", "opacity", "flow"], "ps:size:0");
  const b = slot("enc1", ["zoom", "rotate", "history"], "ps:zoom:3");
  let session = emptyPickerSession();

  let r = reducePicker(session, { type: "tap", context: "enc0" }, [a, b]);
  assertEquals(r.actions[0], { kind: "open", context: "enc0" });
  assertEquals(r.session.openContext, "enc0");
  assertEquals(r.session.highlight, 0);
  session = r.session;

  r = reducePicker(session, { type: "turn", context: "enc0", ticks: 1 }, [
    a,
    b,
  ]);
  assertEquals(r.actions[0]?.kind, "scroll");
  assertEquals(r.session.highlight, 1);
  session = r.session;

  r = reducePicker(session, { type: "swipe", direction: "left" }, [a, b]);
  assertEquals(r.session.highlight, 0);
  session = r.session;

  r = reducePicker(session, { type: "swipe", direction: "right" }, [a, b]);
  assertEquals(r.session.highlight, 1);
  session = r.session;

  r = reducePicker(session, { type: "tap", context: "enc0" }, [a, b]);
  assertEquals(r.session.openContext, null);
  assertEquals(r.session.selections["ps:size:0"], "hardness");
  assertEquals(
    r.actions.some((x) => x.kind === "pick" && x.id === "hardness"),
    true,
  );
  session = r.session;

  r = reducePicker(session, { type: "press", context: "enc0" }, [a, b]);
  assertEquals(r.actions, [{ kind: "reset", context: "enc0" }]);
  assertEquals(r.session.selections["ps:size:0"], "hardness");
});

Deno.test("timeout cancels without changing selection; wrap pick via press", () => {
  const a = slot("enc0", ["size", "hardness", "opacity"], "k");
  let session = emptyPickerSession({ k: "size" });
  session = reducePicker(session, { type: "tap", context: "enc0" }, [a])
    .session;
  session = reducePicker(session, { type: "turn", context: "enc0", ticks: 2 }, [
    a,
  ]).session;
  assertEquals(session.highlight, 2);
  const timed = reducePicker(session, { type: "timeout" }, [a]);
  assertEquals(timed.session.openContext, null);
  assertEquals(timed.session.selections.k, "size");
  assertEquals(timed.actions[0]?.kind, "close");

  session = emptyPickerSession({ k: "size" });
  session = reducePicker(session, { type: "tap", context: "enc0" }, [a])
    .session;
  session =
    reducePicker(session, { type: "turn", context: "enc0", ticks: -1 }, [
      a,
    ]).session;
  const picked = reducePicker(session, { type: "press", context: "enc0" }, [a]);
  assertEquals(picked.session.selections.k, "opacity");
});

Deno.test("opening another segment closes the previous; hold cancels", () => {
  const a = slot("enc0", ["size", "hardness"], "a");
  const b = slot("enc1", ["zoom", "history"], "b");
  let session = emptyPickerSession();
  session = reducePicker(session, { type: "tap", context: "enc0" }, [a, b])
    .session;
  session = reducePicker(session, { type: "turn", context: "enc0", ticks: 1 }, [
    a,
    b,
  ]).session;
  const switched = reducePicker(session, { type: "tap", context: "enc1" }, [
    a,
    b,
  ]);
  assertEquals(
    switched.actions.some((x) => x.kind === "close" && x.reason === "switch"),
    true,
  );
  assertEquals(switched.session.openContext, "enc1");
  assertEquals(switched.session.selections.a, undefined);

  const held = reducePicker(switched.session, {
    type: "tap",
    context: "enc1",
    hold: true,
  }, [a, b]);
  assertEquals(held.session.openContext, null);
  assertEquals(held.actions[0], { kind: "close", reason: "cancel" });
});

Deno.test("legacy tap when picker disabled; swipe with no menu is none", () => {
  const a = slot("enc0", ["size"], "k", false);
  const r = reducePicker(
    emptyPickerSession(),
    { type: "tap", context: "enc0" },
    [
      a,
    ],
  );
  assertEquals(r.actions[0], { kind: "legacy-tap", context: "enc0" });
  const s = reducePicker(emptyPickerSession(), {
    type: "swipe",
    direction: "left",
  }, [a]);
  assertEquals(s.actions[0], { kind: "none" });
  const t = reducePicker(emptyPickerSession(), {
    type: "turn",
    context: "enc0",
    ticks: 3,
  }, [a]);
  assertEquals(t.actions[0], { kind: "adjust", context: "enc0", ticks: 3 });
});

Deno.test("persistence save/load drops invalid ids", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-strip-state-"));
  saveStripState({
    selections: {
      "photoshop:ps.dial.size:0": "opacity",
      "bad": "nope",
      "lightroom-classic:lr.dial.0:0": "temp",
    },
  }, dir);
  const loaded = loadStripState(dir);
  assertEquals(loaded.selections["photoshop:ps.dial.size:0"], "opacity");
  assertEquals(
    loaded.selections["lightroom-classic:lr.dial.0:0"],
    "temperature",
  );
  assertEquals(loaded.selections.bad, undefined);
  assertEquals(normalizeStripState({ selections: { x: 1 } }).selections, {});
  assertEquals(
    pickerPersistenceKey("photoshop", `${ACTION_PREFIX}.ps.dial.size`, 0),
    "photoshop:ps.dial.size:0",
  );
  assertEquals(
    resolveSelection(["size", "flow"], "nope", "size"),
    "size",
  );
});

Deno.test("menu timeout clamps 1-30; dots png and menu payload", () => {
  assertEquals(normalizeMenuTimeout(undefined), 5);
  assertEquals(normalizeMenuTimeout(0), 1);
  assertEquals(normalizeMenuTimeout(99), 30);
  assertEquals(normalizeMenuTimeout("3.2"), 3);
  const url = dotsDataUrl(4, 1);
  assertEquals(url.startsWith("data:image/png;base64,"), true);
  const payload = menuFeedbackPayload(
    ["size", "hardness", "opacity"],
    1,
    "photoshop",
  );
  assertEquals(payload.center, pickerFn("hardness")?.icon);
  assertEquals(payload.left, pickerFn("size")?.icon);
  assertEquals(payload.right, pickerFn("opacity")?.icon);
  assertEquals(String(payload.dots).startsWith("data:image/png;base64,"), true);
  assertEquals(payload.background, undefined);
  const withBg = menuFeedbackPayload(
    ["size", "hardness", "opacity"],
    1,
    "photoshop",
    {
      layout: "picker",
      textColor: "",
      barFillColor: "",
      barBackgroundColor: "",
      backgroundColor: "#14161a",
      backgroundImage: "",
    },
  );
  assertEquals(
    String(withBg.background).startsWith("data:image/png;base64,"),
    true,
  );
});
