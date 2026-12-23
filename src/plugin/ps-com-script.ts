/** ExtendScript plans for the Photoshop COM helper. Spec: descriptors.js + UXP index.js. */

export const PS_TOOLS_COM: Record<string, string> = {
  brush: "paintbrushTool",
  eraser: "eraserTool",
  cloneStamp: "cloneStampTool",
  healingBrush: "healingBrushTool",
  lasso: "lassoTool",
  move: "moveTool",
  crop: "cropTool",
};

export const PS_ADJUST_COM: Record<string, string> = {
  curves: "curves",
  levels: "levels",
  hueSaturation: "hueSaturation",
};

/** Same cycle list as the UXP panel (src/photoshop/index.js). */
export const PS_BLENDS_COM = [
  "normal",
  "dissolve",
  "darken",
  "multiply",
  "colorBurn",
  "linearBurn",
  "lighten",
  "screen",
  "colorDodge",
  "linearDodge",
  "overlay",
  "softLight",
  "hardLight",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

export const BRUSH_SIZE_MIN = 1;
export const BRUSH_SIZE_MAX = 5000;
export const BRUSH_PERCENT_MIN = 0;
export const BRUSH_PERCENT_MAX = 100;

export type PsCommandPlan = {
  ok: true;
  cmd: string;
  script: string;
} | {
  ok: false;
  error: string;
};

const LIB = String.raw`
var s2t = stringIDToTypeID;
var c2t = charIDToTypeID;
function esc(s) {
  s = String(s);
  var o = "";
  var i, ch;
  for (i = 0; i < s.length; i++) {
    ch = s.charAt(i);
    if (ch === String.fromCharCode(92)) o += String.fromCharCode(92, 92);
    else if (ch === String.fromCharCode(34)) o += String.fromCharCode(92, 34);
    else if (ch === String.fromCharCode(10)) o += String.fromCharCode(92) + "n";
    else if (ch === String.fromCharCode(13)) o += String.fromCharCode(92) + "r";
    else o += ch;
  }
  return o;
}
function num(v, d) {
  v = Number(v);
  if (isNaN(v)) return d;
  return v;
}
function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
function stateJSON(st) {
  return '{"tool":"' + esc(st.tool) +
    '","brushSize":' + num(st.brushSize, 20) +
    ',"brushHardness":' + num(st.brushHardness, 100) +
    ',"opacity":' + num(st.opacity, 100) +
    ',"flow":' + num(st.flow, 100) +
    ',"zoom":' + num(st.zoom, 100) +
    ',"layerName":"' + esc(st.layerName) +
    '","blendMode":"' + esc(st.blendMode) +
    '","historyIndex":' + num(st.historyIndex, 0) +
    ',"viewRotation":' + num(st.viewRotation, 0) + "}";
}
function mapTool(id) {
  if (id === "paintbrushTool") return "brush";
  if (id === "eraserTool") return "eraser";
  if (id === "cloneStampTool") return "cloneStamp";
  if (id === "healingBrushTool") return "healingBrush";
  if (id === "lassoTool") return "lasso";
  if (id === "moveTool") return "move";
  if (id === "cropTool") return "crop";
  return id;
}
function collectState() {
  var st = {
    tool: "brush",
    brushSize: 20,
    brushHardness: 100,
    opacity: 100,
    flow: 100,
    zoom: 100,
    layerName: "",
    blendMode: "normal",
    historyIndex: 0,
    viewRotation: 0
  };
  try {
    if (typeof app.currentTool === "string" && app.currentTool.length) {
      st.tool = mapTool(app.currentTool);
    }
  } catch (e0) {}
  try {
    var tref = new ActionReference();
    tref.putProperty(s2t("property"), s2t("tool"));
    tref.putEnumerated(s2t("application"), s2t("ordinal"), s2t("targetEnum"));
    var td = executeActionGet(tref);
    if (td.hasKey(s2t("tool"))) {
      st.tool = mapTool(typeIDToStringID(td.getEnumerationValue(s2t("tool"))));
    }
  } catch (e1) {}
  try {
    var oref = new ActionReference();
    oref.putProperty(s2t("property"), s2t("currentToolOptions"));
    oref.putEnumerated(s2t("application"), s2t("ordinal"), s2t("targetEnum"));
    var od = executeActionGet(oref);
    if (od.hasKey(s2t("brush"))) {
      var br = od.getObjectValue(s2t("brush"));
      if (br.hasKey(s2t("diameter"))) st.brushSize = br.getUnitDoubleValue(s2t("diameter"));
      if (br.hasKey(s2t("hardness"))) st.brushHardness = br.getUnitDoubleValue(s2t("hardness"));
    }
    if (od.hasKey(s2t("opacity"))) {
      try { st.opacity = od.getDouble(s2t("opacity")); }
      catch (eOp) {
        try { st.opacity = od.getInteger(s2t("opacity")); }
        catch (eOp2) { st.opacity = od.getUnitDoubleValue(s2t("opacity")); }
      }
    }
    if (od.hasKey(s2t("flow"))) {
      try { st.flow = od.getDouble(s2t("flow")); }
      catch (eFl) {
        try { st.flow = od.getInteger(s2t("flow")); }
        catch (eFl2) { st.flow = od.getUnitDoubleValue(s2t("flow")); }
      }
    }
  } catch (e2) {}
  try {
    if (app.documents.length > 0) {
      var doc = app.activeDocument;
      try { st.layerName = String(doc.activeLayer.name); } catch (eLn) {}
      try {
        var lref = new ActionReference();
        lref.putEnumerated(s2t("layer"), s2t("ordinal"), s2t("targetEnum"));
        var ld = executeActionGet(lref);
        if (ld.hasKey(s2t("mode"))) {
          st.blendMode = typeIDToStringID(ld.getEnumerationValue(s2t("mode")));
        }
      } catch (eBm) {}
      try {
        var zref = new ActionReference();
        zref.putProperty(s2t("property"), s2t("zoom"));
        zref.putEnumerated(s2t("document"), s2t("ordinal"), s2t("targetEnum"));
        var zd = executeActionGet(zref);
        var z = zd.getUnitDoubleValue(s2t("zoom"));
        if (z > 0 && z <= 16) z = z * 100;
        st.zoom = z;
      } catch (eZ) {}
    }
  } catch (e3) {}
  return st;
}
function exec(id, desc) {
  executeAction(s2t(id), desc || new ActionDescriptor(), DialogModes.NO);
}
function targetRef(klass) {
  var ref = new ActionReference();
  ref.putEnumerated(s2t(klass), s2t("ordinal"), s2t("targetEnum"));
  return ref;
}
function putTarget(desc, ref) {
  desc.putReference(c2t("null"), ref);
}
function setBrush(size, hard, op, flow) {
  var desc = new ActionDescriptor();
  var ref = new ActionReference();
  ref.putProperty(s2t("property"), s2t("currentToolOptions"));
  ref.putEnumerated(s2t("application"), s2t("ordinal"), s2t("targetEnum"));
  putTarget(desc, ref);
  var to = new ActionDescriptor();
  var brush = new ActionDescriptor();
  brush.putUnitDouble(s2t("diameter"), s2t("pixelsUnit"), size);
  brush.putUnitDouble(s2t("hardness"), s2t("percentUnit"), hard);
  to.putObject(s2t("brush"), s2t("computedBrush"), brush);
  to.putDouble(s2t("opacity"), op);
  to.putDouble(s2t("flow"), flow);
  desc.putObject(s2t("to"), s2t("currentToolOptions"), to);
  exec("set", desc);
}
function applyBrushField(field, mode, ticks, value) {
  var st = collectState();
  var size = st.brushSize;
  var hard = st.brushHardness;
  var op = st.opacity;
  var fl = st.flow;
  ticks = num(ticks, 0);
  value = num(value, 0);
  if (field === "size") {
    size = mode === "set" ? value : size + ticks;
    size = clamp(size, ${BRUSH_SIZE_MIN}, ${BRUSH_SIZE_MAX});
  }
  if (field === "hardness") {
    hard = mode === "set" ? value : hard + ticks;
    hard = clamp(hard, ${BRUSH_PERCENT_MIN}, ${BRUSH_PERCENT_MAX});
  }
  if (field === "opacity") {
    op = mode === "set" ? value : op + ticks;
    op = clamp(op, ${BRUSH_PERCENT_MIN}, ${BRUSH_PERCENT_MAX});
  }
  if (field === "flow") {
    fl = mode === "set" ? value : fl + ticks;
    fl = clamp(fl, ${BRUSH_PERCENT_MIN}, ${BRUSH_PERCENT_MAX});
  }
  setBrush(size, hard, op, fl);
}
`;

function wrap(body: string): string {
  return `(function(){\n${LIB}\n${body}\nreturn stateJSON(collectState());\n})();`;
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

function numParam(v: unknown, d: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.length) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return d;
}

export function photoshopStateScript(): string {
  return wrap("");
}

export function photoshopCommandPlan(
  cmd: string,
  params: Record<string, unknown> = {},
): PsCommandPlan {
  try {
    const body = commandBody(cmd, params);
    return { ok: true, cmd, script: wrap(body) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function commandBody(cmd: string, p: Record<string, unknown>): string {
  switch (cmd) {
    case "ps.undo":
      return 'exec("undo", new ActionDescriptor());';
    case "ps.redo":
      return 'exec("redo", new ActionDescriptor());';
    case "ps.history.step": {
      const ticks = numParam(p.ticks, 0);
      const n = Math.abs(ticks) || 1;
      const which = ticks < 0 ? "previous" : "next";
      return `
var _hi, _hn = ${n};
for (_hi = 0; _hi < _hn; _hi++) {
  var hd = new ActionDescriptor();
  var href = new ActionReference();
  href.putEnumerated(s2t("historyState"), s2t("ordinal"), s2t(${
        jsString(which)
      }));
  putTarget(hd, href);
  exec("select", hd);
}`;
    }
    case "ps.tool.set": {
      const tool = String(p.tool ?? "");
      const id = PS_TOOLS_COM[tool];
      if (!id) throw new Error("unknown tool");
      return `
var td = new ActionDescriptor();
var tr = new ActionReference();
tr.putClass(s2t(${jsString(id)}));
putTarget(td, tr);
exec("select", td);`;
    }
    case "ps.layer.new":
      return `
var d = new ActionDescriptor();
var r = new ActionReference();
r.putClass(s2t("layer"));
putTarget(d, r);
exec("make", d);`;
    case "ps.layer.duplicate":
      return `
var d = new ActionDescriptor();
putTarget(d, targetRef("layer"));
exec("duplicate", d);`;
    case "ps.layer.mergeDown":
      return 'exec("mergeLayers", new ActionDescriptor());';
    case "ps.layer.mergeVisible":
      return 'exec("mergeVisible", new ActionDescriptor());';
    case "ps.layer.addMask":
    case "ps.mask.add":
      return `
var d = new ActionDescriptor();
d.putClass(s2t("new"), s2t("channel"));
var at = new ActionReference();
at.putEnumerated(s2t("channel"), s2t("channel"), s2t("mask"));
d.putReference(s2t("at"), at);
d.putEnumerated(s2t("using"), s2t("userMaskEnabled"), s2t("revealAll"));
exec("make", d);`;
    case "ps.layer.invertMask":
    case "ps.mask.invert":
      return `
var d1 = new ActionDescriptor();
var r1 = new ActionReference();
r1.putEnumerated(s2t("channel"), s2t("channel"), s2t("mask"));
putTarget(d1, r1);
d1.putBoolean(s2t("makeVisible"), false);
exec("select", d1);
exec("invert", new ActionDescriptor());
var d2 = new ActionDescriptor();
var r2 = new ActionReference();
r2.putEnumerated(s2t("channel"), s2t("channel"), s2t("RGB"));
putTarget(d2, r2);
exec("select", d2);`;
    case "ps.adjustment.add": {
      const kind = String(p.kind ?? "");
      const id = PS_ADJUST_COM[kind];
      if (!id) throw new Error("unknown adjustment");
      return `
var d = new ActionDescriptor();
var r = new ActionReference();
r.putClass(s2t("adjustmentLayer"));
putTarget(d, r);
var using = new ActionDescriptor();
using.putClass(s2t("type"), s2t(${jsString(id)}));
d.putObject(s2t("using"), s2t("adjustmentLayer"), using);
exec("make", d);`;
    }
    case "ps.canvas.flip": {
      const axis = String(p.axis ?? "horizontal");
      if (axis !== "horizontal" && axis !== "vertical") {
        throw new Error("axis must be horizontal|vertical");
      }
      return `
var d = new ActionDescriptor();
putTarget(d, targetRef("document"));
d.putEnumerated(s2t("axis"), s2t("orientation"), s2t(${jsString(axis)}));
exec("flip", d);`;
    }
    case "ps.view.rotate": {
      const delta = numParam(p.delta, numParam(p.ticks, 15));
      return `
var d = new ActionDescriptor();
var r = new ActionReference();
r.putClass(s2t("view"));
putTarget(d, r);
d.putUnitDouble(s2t("angle"), s2t("angleUnit"), ${delta});
exec("rotate", d);`;
    }
    case "ps.action.run": {
      const name = String(p.name ?? "");
      if (!name) throw new Error("action name required");
      const set = String(p.set ?? "Default Actions");
      return `
var d = new ActionDescriptor();
var r = new ActionReference();
r.putName(s2t("action"), ${jsString(name)});
r.putName(s2t("actionSet"), ${jsString(set)});
putTarget(d, r);
exec("play", d);`;
    }
    case "ps.zoom.set": {
      const value = numParam(p.value, 100);
      return `
var d = new ActionDescriptor();
var r = new ActionReference();
r.putProperty(s2t("property"), s2t("zoom"));
r.putEnumerated(s2t("document"), s2t("ordinal"), s2t("targetEnum"));
putTarget(d, r);
d.putUnitDouble(s2t("to"), s2t("percentUnit"), ${value});
exec("set", d);`;
    }
    case "ps.zoom.adjust": {
      const ticks = numParam(p.ticks, 0);
      const n = Math.abs(ticks) || 1;
      const obj = ticks >= 0 ? "zoomIn" : "zoomOut";
      return `
var _zi, _zn = ${n};
for (_zi = 0; _zi < _zn; _zi++) exec(${
        jsString(obj)
      }, new ActionDescriptor());`;
    }
    case "ps.brush.size.adjust":
      return `applyBrushField("size", "adjust", ${numParam(p.ticks, 0)}, 0);`;
    case "ps.brush.size.set":
      return `applyBrushField("size", "set", 0, ${numParam(p.value, 20)});`;
    case "ps.brush.hardness.adjust":
      return `applyBrushField("hardness", "adjust", ${
        numParam(p.ticks, 0)
      }, 0);`;
    case "ps.brush.hardness.set":
      return `applyBrushField("hardness", "set", 0, ${
        numParam(p.value, 100)
      });`;
    case "ps.brush.opacity.adjust":
      return `applyBrushField("opacity", "adjust", ${
        numParam(p.ticks, 0)
      }, 0);`;
    case "ps.brush.opacity.set":
      return `applyBrushField("opacity", "set", 0, ${numParam(p.value, 100)});`;
    case "ps.brush.flow.adjust":
      return `applyBrushField("flow", "adjust", ${numParam(p.ticks, 0)}, 0);`;
    case "ps.brush.flow.set":
      return `applyBrushField("flow", "set", 0, ${numParam(p.value, 100)});`;
    case "ps.blendMode.cycle": {
      const delta = numParam(p.delta, numParam(p.ticks, 1));
      const list = PS_BLENDS_COM.map((m) => jsString(m)).join(",");
      return `
var blends = [${list}];
var st = collectState();
var i = -1, b;
for (b = 0; b < blends.length; b++) if (blends[b] === st.blendMode) i = b;
if (i < 0) i = 0;
var next = blends[(i + (${delta}) + blends.length * 8) % blends.length];
var d = new ActionDescriptor();
putTarget(d, targetRef("layer"));
var to = new ActionDescriptor();
to.putEnumerated(s2t("mode"), s2t("blendMode"), s2t(next));
d.putObject(s2t("to"), s2t("layer"), to);
exec("set", d);`;
    }
    default:
      throw new Error("unknown command " + cmd);
  }
}

export const PS_COM_COMMANDS = [
  "ps.undo",
  "ps.redo",
  "ps.history.step",
  "ps.tool.set",
  "ps.layer.new",
  "ps.layer.duplicate",
  "ps.layer.mergeDown",
  "ps.layer.mergeVisible",
  "ps.layer.addMask",
  "ps.mask.add",
  "ps.layer.invertMask",
  "ps.mask.invert",
  "ps.adjustment.add",
  "ps.canvas.flip",
  "ps.view.rotate",
  "ps.action.run",
  "ps.zoom.set",
  "ps.zoom.adjust",
  "ps.brush.size.adjust",
  "ps.brush.size.set",
  "ps.brush.hardness.adjust",
  "ps.brush.hardness.set",
  "ps.brush.opacity.adjust",
  "ps.brush.opacity.set",
  "ps.brush.flow.adjust",
  "ps.brush.flow.set",
  "ps.blendMode.cycle",
] as const;
