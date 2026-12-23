import { assertEquals, assertThrows } from "@std/assert";
import {
  ALL_PS_DIAL_IDS,
  ALL_SLIDER_IDS,
  applyDelta,
  applySet,
  formatValue,
  KNOB_PAGES,
  pageIndexWrap,
  paramForSlot,
  percentOf,
  psDialById,
  sliderById,
} from "../src/shared/clamp.ts";

Deno.test("every Lightroom slider clamps and steps", () => {
  for (const id of ALL_SLIDER_IDS) {
    const spec = sliderById(id);
    assertEquals(applySet(spec, spec.min - 1000), spec.min);
    assertEquals(applySet(spec, spec.max + 1000), spec.max);
    const up = applyDelta(spec, spec.reset, 1);
    const down = applyDelta(spec, spec.reset, -1);
    if (spec.reset < spec.max) {
      assertEquals(up, applySet(spec, spec.reset + spec.step));
    }
    if (spec.reset > spec.min) {
      assertEquals(down, applySet(spec, spec.reset - spec.step));
    }
    formatValue(spec, spec.reset);
  }
});

Deno.test("every Photoshop dial clamps", () => {
  for (const id of ALL_PS_DIAL_IDS) {
    const spec = psDialById(id);
    assertEquals(applySet(spec, spec.min - 1), spec.min);
    assertEquals(applySet(spec, spec.max + 1), spec.max);
    applyDelta(spec, spec.reset, 3);
  }
});

Deno.test("knob pages wrap and cover sliders", () => {
  assertEquals(KNOB_PAGES.length, 4);
  assertEquals(pageIndexWrap(-1), KNOB_PAGES.length - 1);
  assertEquals(pageIndexWrap(KNOB_PAGES.length), 0);
  assertEquals(paramForSlot(0, 0), "exposure");
  assertThrows(() => paramForSlot(0, 9));
});

Deno.test("exposure step is 0.05", () => {
  const spec = sliderById("exposure");
  assertEquals(applyDelta(spec, 0, 1), 0.05);
  assertEquals(applyDelta(spec, 0, -2), -0.1);
  assertEquals(formatValue(spec, 0.05), "+0.05");
});

Deno.test("percentOf clamps to 0-100", () => {
  const spec = sliderById("contrast");
  assertEquals(percentOf(spec, spec.min), 0);
  assertEquals(percentOf(spec, spec.max), 100);
  assertEquals(percentOf(spec, spec.reset), 50);
});
