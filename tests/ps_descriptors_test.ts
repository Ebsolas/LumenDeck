import { assertEquals } from "@std/assert";
import * as path from "node:path";
import * as fs from "node:fs";
import { PS_TOOLS } from "../src/shared/catalog.ts";

type DescMod = {
  TOOLS: Record<string, string>;
  ADJUST: Record<string, string>;
  commandDescriptors: (
    cmd: string,
    p?: Record<string, unknown>,
  ) => Record<string, unknown>[] | null;
  zoomDescriptors: (
    cmd: string,
    p?: Record<string, unknown>,
  ) => Record<string, unknown>[];
  brushDescriptor: (
    size: number,
    hard: number,
    op: number,
    flow: number,
  ) => Record<string, unknown>;
  blendDescriptor: (mode: string) => Record<string, unknown>;
  getToolOptionsDescriptor: () => Record<string, unknown>;
};

function loadDescriptors(): DescMod {
  const file = path.join(
    import.meta.dirname ?? ".",
    "..",
    "src/photoshop/descriptors.js",
  );
  const src = fs.readFileSync(file, "utf8");
  const module = { exports: {} as DescMod };
  const fn = new Function("module", "exports", src);
  fn(module, module.exports);
  return module.exports;
}

const d = loadDescriptors();

Deno.test("healing brush is healingBrushTool", () => {
  assertEquals(PS_TOOLS.healingBrush, "healingBrushTool");
  assertEquals(d.TOOLS.healingBrush, "healingBrushTool");
  const sel = d.commandDescriptors("ps.tool.set", { tool: "healingBrush" });
  assertEquals(sel?.[0]._obj, "select");
  const target = sel?.[0]._target as Record<string, unknown>[];
  assertEquals(target[0]._ref, "healingBrushTool");
});

Deno.test("merge down is mergeLayers", () => {
  const m = d.commandDescriptors("ps.layer.mergeDown", {});
  assertEquals(m?.[0]._obj, "mergeLayers");
});

Deno.test("undo redo history tool zoom mask adjust blend flip action", () => {
  assertEquals(d.commandDescriptors("ps.undo", {})?.[0]._obj, "undo");
  assertEquals(d.commandDescriptors("ps.redo", {})?.[0]._obj, "redo");
  const hist = d.commandDescriptors("ps.history.step", { ticks: -2 });
  assertEquals(hist?.length, 2);
  const h0 = hist?.[0]._target as Record<string, unknown>[];
  assertEquals(h0[0]._ref, "historyState");
  assertEquals(h0[0]._value, "previous");

  const mask = d.commandDescriptors("ps.layer.addMask", {});
  assertEquals(mask?.[0]._obj, "make");
  const at = mask?.[0].at as Record<string, unknown>;
  assertEquals(at._value, "mask");

  const inv = d.commandDescriptors("ps.layer.invertMask", {});
  const invTarget = inv?.[0]._target as Record<string, unknown>[];
  assertEquals(invTarget[0]._value, "mask");
  assertEquals(inv?.[1]._obj, "invert");

  const curves = d.commandDescriptors("ps.adjustment.add", { kind: "curves" });
  const using = curves?.[0].using as Record<string, unknown>;
  const type = using.type as Record<string, unknown>;
  assertEquals(type._class, "curves");

  const flip = d.commandDescriptors("ps.canvas.flip", { axis: "horizontal" });
  const flipT = flip?.[0]._target as Record<string, unknown>[];
  assertEquals(flip?.[0]._obj, "flip");
  assertEquals(flipT[0]._ref, "document");

  const rot = d.commandDescriptors("ps.view.rotate", { delta: 15 });
  const rotT = rot?.[0]._target as Record<string, unknown>[];
  assertEquals(rotT[0]._ref, "view");

  const play = d.commandDescriptors("ps.action.run", {
    name: "Foo",
    set: "Set",
  });
  const playT = play?.[0]._target as Record<string, unknown>[];
  assertEquals(play?.[0]._obj, "play");
  assertEquals(playT[0]._ref, "action");
  assertEquals(playT[1]._ref, "actionSet");

  const zset = d.zoomDescriptors("ps.zoom.set", { value: 50 });
  assertEquals(zset[0]._obj, "set");
  const ztarget = zset[0]._target as Record<string, unknown>[];
  assertEquals(ztarget[0]._property, "zoom");
  const zin = d.zoomDescriptors("ps.zoom.adjust", { ticks: 2 });
  assertEquals(zin[0]._obj, "zoomIn");
  assertEquals(zin.length, 2);
  const zout = d.zoomDescriptors("ps.zoom.adjust", { ticks: -1 });
  assertEquals(zout[0]._obj, "zoomOut");

  const brush = d.brushDescriptor(20, 100, 80, 70);
  assertEquals(brush._obj, "set");
  const bt = brush._target as Record<string, unknown>[];
  assertEquals(bt[0]._property, "currentToolOptions");
  const to = brush.to as Record<string, unknown>;
  assertEquals(to.opacity, 80);
  assertEquals(to.flow, 70);

  const blend = d.blendDescriptor("multiply");
  const bto = blend.to as Record<string, unknown>;
  const mode = bto.mode as Record<string, unknown>;
  assertEquals(mode._value, "multiply");
});

Deno.test("UXP sources do not use the rejected descriptors", () => {
  const root = path.join(import.meta.dirname ?? ".", "..", "src/photoshop");
  const index = fs.readFileSync(path.join(root, "index.js"), "utf8");
  const descriptors = fs.readFileSync(
    path.join(root, "descriptors.js"),
    "utf8",
  );
  const all = index + "\n" + descriptors;
  assertEquals(all.includes("spotHealingBrushTool"), false);
  assertEquals(all.includes("mergeLayersNew"), false);
  assertEquals(all.includes("curvesClassEvent"), false);
  assertEquals(all.includes("levelsClassEvent"), false);
  assertEquals(all.includes("healingBrushTool"), true);
  assertEquals(
    all.includes('"_obj": "mergeLayers"') ||
      all.includes('_obj: "mergeLayers"'),
    true,
  );
});
