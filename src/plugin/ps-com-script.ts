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
function descNum(d, key, dflt) {
  var k = s2t(key);
  if (!d.hasKey(k)) return dflt;
  try { return d.getUnitDoubleValue(k); } catch (eA) {}
  try { return d.getDouble(k); } catch (eB) {}
  try { return d.getInteger(k); } catch (eC) {}
  return dflt;
}
function getToolDesc() {
  var ar = new ActionReference();
  ar.putProperty(s2t("property"), s2t("tool"));
  ar.putEnumerated(c2t("capp"), c2t("Ordn"), c2t("Trgt"));
  return executeActionGet(ar);
}
function currentToolOptions(g) {
  if (g && g.hasKey(s2t("currentToolOptions"))) {
    return g.getObjectValue(s2t("currentToolOptions"));
  }
  try {
    var oref = new ActionReference();
    oref.putProperty(s2t("property"), s2t("currentToolOptions"));
    oref.putEnumerated(c2t("capp"), c2t("Ordn"), c2t("Trgt"));
    var od = executeActionGet(oref);
    if (od.hasKey(s2t("currentToolOptions"))) {
      return od.getObjectValue(s2t("currentToolOptions"));
    }
    return od;
  } catch (eOpt) {
    return null;
  }
}
function readZoomPercent() {
  var z = 100;
  try {
    if (app.documents.length > 0) {
      var zref = new ActionReference();
      zref.putProperty(s2t("property"), s2t("zoom"));
      zref.putEnumerated(s2t("document"), s2t("ordinal"), s2t("targetEnum"));
      var zd = executeActionGet(zref);
      z = zd.getUnitDoubleValue(s2t("zoom"));
      if (z > 0 && z <= 16) z = z * 100;
    }
  } catch (eZ) {}
  return z;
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
  var g = null;
  try { g = getToolDesc(); } catch (eG) {}
  try {
    if (g && g.hasKey(s2t("tool"))) {
      st.tool = mapTool(typeIDToStringID(g.getEnumerationType(s2t("tool"))));
    } else if (typeof app.currentTool === "string" && app.currentTool.length) {
      st.tool = mapTool(app.currentTool);
    }
  } catch (e1) {
    try {
      if (typeof app.currentTool === "string" && app.currentTool.length) {
        st.tool = mapTool(app.currentTool);
      }
    } catch (e0) {}
  }
  try {
    var od = currentToolOptions(g);
    if (od) {
      if (od.hasKey(s2t("brush"))) {
        var br = od.getObjectValue(s2t("brush"));
        st.brushSize = descNum(br, "diameter", st.brushSize);
        st.brushHardness = descNum(br, "hardness", st.brushHardness);
      }
      st.opacity = descNum(od, "opacity", st.opacity);
      st.flow = descNum(od, "flow", st.flow);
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
      st.zoom = readZoomPercent();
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
function selectMenu(item) {
  var d = new ActionDescriptor();
  var r = new ActionReference();
  r.putEnumerated(s2t("menuItemClass"), s2t("menuItemType"), s2t(item));
  putTarget(d, r);
  exec("select", d);
}
function closestZoom(target) {
  var ladder = [0.5, 0.7, 1, 1.5, 2, 3, 4, 5, 6.25, 8.33, 12.5, 16.67, 25, 33.33, 50, 66.67, 100, 200, 300, 400, 500, 600, 700, 800, 1200, 1600, 3200, 6400, 12800];
  var best = ladder[0];
  var bestD = Math.abs(ladder[0] - target);
  var i, d;
  for (i = 1; i < ladder.length; i++) {
    d = Math.abs(ladder[i] - target);
    if (d < bestD) {
      best = ladder[i];
      bestD = d;
    }
  }
  return best;
}
function zoomTo(target) {
  target = num(target, 100);
  if (Math.abs(target - 100) < 0.05) {
    selectMenu("actualPixels");
    return;
  }
  var goal = closestZoom(target);
  var i, cur, next, dist, dir;
  cur = readZoomPercent();
  for (i = 0; i < 40; i++) {
    dist = Math.abs(cur - goal);
    if (dist < 0.05) return;
    dir = cur < goal ? "zoomIn" : "zoomOut";
    selectMenu(dir);
    next = readZoomPercent();
    if (Math.abs(next - cur) < 0.01) return;
    if (Math.abs(next - goal) > dist) {
      selectMenu(dir === "zoomIn" ? "zoomOut" : "zoomIn");
      return;
    }
    cur = next;
  }
}
function setBrushShape(size, hard) {
  var g = getToolDesc();
  var o = currentToolOptions(g);
  var brushType = s2t("computedBrush");
  var brush = new ActionDescriptor();
  var had = false;
  if (o && o.hasKey(s2t("brush"))) {
    brushType = o.getObjectType(s2t("brush"));
    brush = o.getObjectValue(s2t("brush"));
    had = true;
  }
  if (size !== null) brush.putUnitDouble(s2t("diameter"), s2t("pixelsUnit"), size);
  else if (!had) brush.putUnitDouble(s2t("diameter"), s2t("pixelsUnit"), 20);
  if (hard !== null) brush.putUnitDouble(s2t("hardness"), s2t("percentUnit"), hard);
  else if (!had) brush.putUnitDouble(s2t("hardness"), s2t("percentUnit"), 100);
  var ad = new ActionDescriptor();
  var ar2 = new ActionReference();
  ar2.putEnumerated(c2t("Brsh"), c2t("Ordn"), c2t("Trgt"));
  ad.putReference(c2t("null"), ar2);
  ad.putObject(c2t("T   "), brushType, brush);
  executeAction(s2t("set"), ad, DialogModes.NO);
}
function setToolPaint(field, value) {
  var g = getToolDesc();
  var o = currentToolOptions(g);
  if (!o) throw new Error("current tool options not available");
  var tr = g.getEnumerationType(s2t("tool"));
  o.putUnitDouble(s2t(field), s2t("percentUnit"), value);
  var ad = new ActionDescriptor();
  var ar2 = new ActionReference();
  ar2.putClass(tr);
  ad.putReference(c2t("null"), ar2);
  ad.putObject(c2t("T   "), c2t("Ordn"), o);
  executeAction(s2t("set"), ad, DialogModes.NO);
}
function applyBrushField(field, mode, ticks, value) {
  var st = collectState();
  ticks = num(ticks, 0);
  value = num(value, 0);
  if (field === "size") {
    var size = mode === "set" ? value : st.brushSize + ticks;
    size = clamp(size, ${BRUSH_SIZE_MIN}, ${BRUSH_SIZE_MAX});
    setBrushShape(size, null);
    return;
  }
  if (field === "hardness") {
    var hard = mode === "set" ? value : st.brushHardness + ticks;
    hard = clamp(hard, ${BRUSH_PERCENT_MIN}, ${BRUSH_PERCENT_MAX});
    setBrushShape(null, hard);
    return;
  }
  if (field === "opacity") {
    var op = mode === "set" ? value : st.opacity + ticks;
    op = clamp(op, ${BRUSH_PERCENT_MIN}, ${BRUSH_PERCENT_MAX});
    setToolPaint("opacity", op);
    return;
  }
  if (field === "flow") {
    var fl = mode === "set" ? value : st.flow + ticks;
    fl = clamp(fl, ${BRUSH_PERCENT_MIN}, ${BRUSH_PERCENT_MAX});
    setToolPaint("flow", fl);
  }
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
      return commandBody("ps.history.step", { ticks: -1 });
    case "ps.redo":
      return commandBody("ps.history.step", { ticks: 1 });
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
try {
  var d = new ActionDescriptor();
  var r = new ActionReference();
  r.putClass(s2t("view"));
  putTarget(d, r);
  d.putUnitDouble(s2t("angle"), s2t("angleUnit"), ${delta});
  exec("rotate", d);
} catch (eRot) {
  throw "view rotate is not available";
}`;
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
      return `zoomTo(${value});`;
    }
    case "ps.zoom.adjust": {
      const ticks = numParam(p.ticks, 0);
      const n = Math.abs(ticks) || 1;
      const obj = ticks >= 0 ? "zoomIn" : "zoomOut";
      return `
var _zi, _zn = ${n};
for (_zi = 0; _zi < _zn; _zi++) selectMenu(${jsString(obj)});`;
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
