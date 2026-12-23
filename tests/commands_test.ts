import { assertEquals } from "@std/assert";
import {
  ACTIONS,
  ALL_COMMANDS,
  BLEND_MODES,
  paramsForAction,
  PS_TOOLS,
} from "../src/shared/catalog.ts";
import {
  defaultLrState,
  defaultPsState,
  dispatchLightroom,
  dispatchPhotoshop,
} from "../src/shared/commands.ts";

Deno.test("every catalog command maps", () => {
  const ps = defaultPsState();
  const lr = defaultLrState();
  for (const def of ACTIONS) {
    const params = paramsForAction(def, {
      actionName: "Foo",
      actionSet: "Set",
      presetName: "Bar",
    }, 1);
    const result = def.app === "photoshop"
      ? dispatchPhotoshop(ps, def.cmd, params)
      : dispatchLightroom(lr, def.cmd, params);
    assertEquals(
      result.ok,
      true,
      `${def.uuid} ${def.cmd} ${result.ok === false ? result.error : ""}`,
    );
  }
});

Deno.test("unknown commands fail", () => {
  assertEquals(dispatchPhotoshop(defaultPsState(), "ps.nope", {}).ok, false);
  assertEquals(dispatchLightroom(defaultLrState(), "lr.nope", {}).ok, false);
});

Deno.test("photoshop tools and blend cycle", () => {
  const s = defaultPsState();
  for (const tool of Object.keys(PS_TOOLS)) {
    const r = dispatchPhotoshop(s, "ps.tool.set", { tool });
    assertEquals(r.ok, true);
    assertEquals(s.tool, tool);
  }
  s.blendMode = "normal";
  dispatchPhotoshop(s, "ps.blendMode.cycle", { delta: 1 });
  assertEquals(s.blendMode, BLEND_MODES[1]);
});

Deno.test("lightroom page switch and slider reset", () => {
  const s = defaultLrState();
  dispatchLightroom(s, "lr.slider.adjust", { slot: 0, ticks: 4 });
  assertEquals(s.values.exposure, 0.2);
  dispatchLightroom(s, "lr.slider.reset", { slot: 0 });
  assertEquals(s.values.exposure, 0);
  dispatchLightroom(s, "lr.page.cycle", { delta: 1 });
  assertEquals(s.page, 1);
  dispatchLightroom(s, "lr.slider.adjust", { slot: 0, ticks: 1 });
  assertEquals(s.values.whites, 1);
  dispatchLightroom(s, "lr.rating.set", { stars: 5 });
  assertEquals(s.rating, 5);
  assertEquals(dispatchLightroom(s, "lr.rating.set", { stars: 9 }).ok, false);
});

Deno.test("command id list includes extras", () => {
  assertEquals(ALL_COMMANDS.includes("ps.undo"), true);
});

Deno.test("healing brush catalog id is healingBrushTool", () => {
  assertEquals(PS_TOOLS.healingBrush, "healingBrushTool");
});

Deno.test("auto tone does not fake slider values", () => {
  const s = defaultLrState();
  s.values.exposure = 1.25;
  s.values.contrast = 40;
  const r = dispatchLightroom(s, "lr.autoTone", {});
  assertEquals(r.ok, true);
  assertEquals(s.values.exposure, 1.25);
  assertEquals(s.values.contrast, 40);
});
