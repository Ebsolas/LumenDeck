/* LumenDeck Photoshop UXP bridge. Runs under Photoshop UXP (Chromium). */
const { app, action, core } = require("photoshop");
const { storage } = require("uxp");

const DEFAULT_PORT = 19841;
const DEFAULT_URL = "ws://127.0.0.1:19841";
let token = "";
let socket = null;
let reconnectTimer = null;
let closed = false;
let lastState = {};

function log(msg) {
  console.log("[LumenDeck] " + msg);
}

async function loadPairing() {
  try {
    const dataFolder = await storage.localFileSystem.getDataFolder();
    const file = await dataFolder.getEntry("pairing.json");
    const text = await file.read();
    const cfg = JSON.parse(text);
    if (cfg.token) token = cfg.token;
    if (cfg.photoshopPort) return "ws://127.0.0.1:" + cfg.photoshopPort;
  } catch (_) {
    /* user copies token into plugin data or we wait for settings */
  }
  return DEFAULT_URL;
}

function connect(url) {
  if (closed) return;
  try {
    socket = new WebSocket(url);
  } catch (err) {
    schedule(url);
    return;
  }
  socket.onopen = function () {
    socket.send(
      JSON.stringify({ v: 1, type: "auth", token: token, app: "photoshop" }),
    );
  };
  socket.onmessage = function (ev) {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (_) {
      return;
    }
    if (msg.type === "auth_ok") {
      log("authenticated");
      pushState();
      return;
    }
    if (msg.type === "auth_error") {
      log("auth failed: " + msg.error);
      socket.close();
      return;
    }
    if (msg.type === "ping") {
      socket.send(JSON.stringify({ v: 1, type: "pong" }));
      return;
    }
    if (msg.type === "cmd") handleCmd(msg);
  };
  socket.onclose = function () {
    socket = null;
    schedule(url);
  };
  socket.onerror = function () {
    try {
      socket.close();
    } catch (_) {
      /* ignore */
    }
  };
}

function schedule(url) {
  if (closed) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(function () {
    connect(url);
  }, 1500);
}

function reply(id, ok, data, error) {
  if (!socket) return;
  socket.send(
    JSON.stringify({
      v: 1,
      type: "result",
      id: id,
      ok: ok,
      data: data,
      error: error,
    }),
  );
}

function sendState(data) {
  lastState = data;
  if (!socket) return;
  socket.send(
    JSON.stringify({ v: 1, type: "state", app: "photoshop", data: data }),
  );
}

async function execute(fn) {
  return core.executeAsModal(fn, { commandName: "LumenDeck" });
}

const TOOLS = {
  brush: "paintbrushTool",
  eraser: "eraserTool",
  cloneStamp: "cloneStampTool",
  healingBrush: "spotHealingBrushTool",
  lasso: "lassoTool",
  move: "moveTool",
  crop: "cropTool",
};

const ADJUST = {
  curves: "curvesClassEvent",
  levels: "levelsClassEvent",
  hueSaturation: "hueSaturation",
};

async function handleCmd(msg) {
  const cmd = msg.cmd;
  const p = msg.params || {};
  try {
    await execute(async () => {
      switch (cmd) {
        case "ps.undo":
          await action.batchPlay([{ _obj: "undo" }], {});
          break;
        case "ps.redo":
          await action.batchPlay([{ _obj: "redo" }], {});
          break;
        case "ps.history.step": {
          const ticks = Number(p.ticks || 0);
          const obj = ticks < 0 ? "previous" : "next";
          const n = Math.abs(ticks) || 1;
          for (let i = 0; i < n; i++) {
            await action.batchPlay([{ _obj: obj }], {});
          }
          break;
        }
        case "ps.tool.set": {
          const id = TOOLS[p.tool];
          if (!id) throw new Error("unknown tool");
          await action.batchPlay(
            [{ _obj: "select", _target: [{ _ref: id }] }],
            {},
          );
          break;
        }
        case "ps.brush.size.adjust":
        case "ps.brush.size.set":
        case "ps.brush.hardness.adjust":
        case "ps.brush.hardness.set":
        case "ps.brush.opacity.adjust":
        case "ps.brush.opacity.set":
        case "ps.brush.flow.adjust":
        case "ps.brush.flow.set":
          await applyBrush(cmd, p);
          break;
        case "ps.zoom.adjust":
        case "ps.zoom.set":
          await action.batchPlay(
            [{
              _obj: ticksToZoom(cmd, p),
              _target: [{
                _ref: "document",
                _enum: "ordinal",
                _value: "targetEnum",
              }],
            }],
            {},
          );
          break;
        case "ps.layer.new":
          await action.batchPlay([{
            _obj: "make",
            _target: [{ _ref: "layer" }],
          }], {});
          break;
        case "ps.layer.duplicate":
          await action.batchPlay([{
            _obj: "duplicate",
            _target: [{
              _ref: "layer",
              _enum: "ordinal",
              _value: "targetEnum",
            }],
          }], {});
          break;
        case "ps.layer.mergeDown":
          await action.batchPlay([{ _obj: "mergeLayersNew" }], {});
          break;
        case "ps.layer.mergeVisible":
          await action.batchPlay([{ _obj: "mergeVisible" }], {});
          break;
        case "ps.layer.addMask":
          await action.batchPlay([{
            _obj: "make",
            new: { _class: "channel" },
            at: { _ref: "channel", _enum: "channel", _value: "mask" },
          }], {});
          break;
        case "ps.layer.invertMask":
          await action.batchPlay([{ _obj: "invert" }], {});
          break;
        case "ps.adjustment.add": {
          const kind = ADJUST[p.kind];
          if (!kind) throw new Error("unknown adjustment");
          await action.batchPlay([{
            _obj: "make",
            _target: [{ _ref: "adjustmentLayer" }],
            using: { _obj: kind },
          }], {});
          break;
        }
        case "ps.blendMode.cycle":
          await cycleBlend(Number(p.delta || 1));
          break;
        case "ps.canvas.flip":
          await action.batchPlay(
            [{
              _obj: p.axis === "vertical" ? "flip" : "flip",
              axis: {
                _enum: "orientation",
                _value: p.axis === "vertical" ? "vertical" : "horizontal",
              },
            }],
            {},
          );
          break;
        case "ps.view.rotate":
          await action.batchPlay(
            [{
              _obj: "rotate",
              _target: [{ _ref: "view" }],
              angle: { _unit: "angleUnit", _value: Number(p.delta || 15) },
            }],
            {},
          );
          break;
        case "ps.action.run":
          await action.batchPlay(
            [{
              _obj: "play",
              _target: [{ _ref: "action", _name: String(p.name) }, {
                _ref: "actionSet",
                _name: String(p.set || "Default Actions"),
              }],
            }],
            {},
          );
          break;
        default:
          throw new Error("unknown command " + cmd);
      }
    });
    const state = await collectState();
    reply(msg.id, true, state);
    sendState(state);
  } catch (err) {
    reply(
      msg.id,
      false,
      undefined,
      String(err && err.message ? err.message : err),
    );
  }
}

function ticksToZoom(cmd, p) {
  if (cmd === "ps.zoom.set") return "zoom";
  return Number(p.ticks || 0) >= 0 ? "zoomIn" : "zoomOut";
}

async function applyBrush(cmd, p) {
  const state = await collectState();
  let size = Number(state.brushSize || 20);
  let hard = Number(state.brushHardness || 100);
  let op = Number(state.opacity || 100);
  let flow = Number(state.flow || 100);
  const ticks = Number(p.ticks || 0);
  if (cmd.indexOf("size") >= 0) {
    size = clamp(
      cmd.indexOf("set") >= 0 ? Number(p.value) : size + ticks,
      1,
      5000,
    );
  }
  if (cmd.indexOf("hardness") >= 0) {
    hard = clamp(
      cmd.indexOf("set") >= 0 ? Number(p.value) : hard + ticks,
      0,
      100,
    );
  }
  if (cmd.indexOf("opacity") >= 0) {
    op = clamp(cmd.indexOf("set") >= 0 ? Number(p.value) : op + ticks, 0, 100);
  }
  if (cmd.indexOf("flow") >= 0) {
    flow = clamp(
      cmd.indexOf("set") >= 0 ? Number(p.value) : flow + ticks,
      0,
      100,
    );
  }
  await action.batchPlay(
    [
      {
        _obj: "set",
        _target: [{ _ref: "property", _property: "currentToolOptions" }, {
          _ref: "application",
          _enum: "ordinal",
          _value: "targetEnum",
        }],
        to: {
          _obj: "currentToolOptions",
          brush: {
            _obj: "computedBrush",
            diameter: { _unit: "pixelsUnit", _value: size },
            hardness: { _unit: "percentUnit", _value: hard },
          },
          opacity: op,
          flow: flow,
        },
      },
    ],
    {},
  );
}

function clamp(v, min, max) {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

const BLENDS = [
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
];

async function cycleBlend(delta) {
  const st = await collectState();
  let i = BLENDS.indexOf(st.blendMode || "normal");
  if (i < 0) i = 0;
  const next = BLENDS[(i + delta + BLENDS.length * 8) % BLENDS.length];
  await action.batchPlay(
    [
      {
        _obj: "set",
        _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
        to: { _obj: "layer", mode: { _enum: "blendMode", _value: next } },
      },
    ],
    {},
  );
}

async function collectState() {
  const doc = app.activeDocument;
  const tool = String(app.currentTool || "brush");
  let brushSize = 20,
    brushHardness = 100,
    opacity = 100,
    flow = 100,
    zoom = 100,
    layerName = "",
    blendMode = "normal";
  try {
    const r = await action.batchPlay(
      [{
        _obj: "get",
        _target: [{ _property: "currentToolOptions" }, { _ref: "application" }],
      }],
      {},
    );
    const opt = r && r[0] ? r[0] : {};
    const brush = opt.brush || {};
    if (brush.diameter && brush.diameter._value) {
      brushSize = brush.diameter._value;
    }
    if (brush.hardness && brush.hardness._value != null) {
      brushHardness = brush.hardness._value;
    }
    if (opt.opacity != null) opacity = opt.opacity;
    if (opt.flow != null) flow = opt.flow;
  } catch (_) {
    /* tool options not available for every tool */
  }
  try {
    if (doc) {
      zoom = doc.zoom || 100;
      const layer = doc.activeLayers && doc.activeLayers[0];
      if (layer) {
        layerName = layer.name || "";
        blendMode = layer.blendMode || "normal";
      }
    }
  } catch (_) {
    /* no document */
  }
  return {
    tool: tool,
    brushSize: brushSize,
    brushHardness: brushHardness,
    opacity: opacity,
    flow: flow,
    zoom: zoom,
    layerName: layerName,
    blendMode: String(blendMode),
    historyIndex: 0,
    viewRotation: 0,
  };
}

async function pushState() {
  try {
    sendState(await collectState());
  } catch (_) {
    sendState(lastState);
  }
}

async function pluginMain() {
  const url = await loadPairing();
  if (!token) {
    log(
      "no token in plugin data pairing.json; copy %APPDATA%\\LumenDeck\\config.json token",
    );
  }
  connect(url);
  setInterval(function () {
    if (socket && socket.readyState === 1) pushState();
  }, 1000);
}

pluginMain();

module.exports = {
  commands: {
    "lumendeck.reconnect": pluginMain,
  },
};
