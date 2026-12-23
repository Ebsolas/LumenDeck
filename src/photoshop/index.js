/* LumenDeck Photoshop UXP bridge. Runs under Photoshop UXP (Chromium). */
const { app, action, core } = require("photoshop");
const { storage, entrypoints } = require("uxp");
const desc = require("./descriptors.js");

const DEFAULT_PORT = 19841;
const DEFAULT_URL = "ws://127.0.0.1:19841";
const TOKEN_KEY = "lumendeck.token";

let token = "";
let socket = null;
let reconnectTimer = null;
let closed = false;
let lastState = {};
let started = false;
let uiBound = false;

function log(msg) {
  console.log("[LumenDeck] " + msg);
}

function setStatus(text) {
  try {
    const el = document.getElementById("status");
    if (el) el.textContent = text;
  } catch (_) {
    /* panel DOM not ready */
  }
}

async function loadPairing() {
  try {
    if (typeof localStorage !== "undefined") {
      const t = localStorage.getItem(TOKEN_KEY);
      if (t) token = t;
    }
  } catch (_) {
    /* localStorage may be unavailable */
  }
  try {
    const dataFolder = await storage.localFileSystem.getDataFolder();
    const file = await dataFolder.getEntry("pairing.json");
    const text = await file.read();
    const cfg = JSON.parse(text);
    if (cfg.token) token = cfg.token;
    if (cfg.photoshopPort) return "ws://127.0.0.1:" + cfg.photoshopPort;
  } catch (_) {
    /* token comes from the panel field or pairing.json */
  }
  try {
    const input = document.getElementById("token");
    if (input && input.value) token = String(input.value).trim();
  } catch (_) {
    /* no panel */
  }
  return DEFAULT_URL;
}

async function saveToken(next) {
  token = String(next || "").trim();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TOKEN_KEY, token);
    }
  } catch (_) {
    /* ignore */
  }
  try {
    const dataFolder = await storage.localFileSystem.getDataFolder();
    const file = await dataFolder.createFile("pairing.json", {
      overwrite: true,
    });
    await file.write(JSON.stringify({
      token: token,
      photoshopPort: DEFAULT_PORT,
      host: "127.0.0.1",
    }));
  } catch (_) {
    /* data folder write is best-effort */
  }
}

function connect(url) {
  if (closed) return;
  try {
    socket = new WebSocket(url);
  } catch (err) {
    setStatus("Connect failed; retrying");
    schedule(url);
    return;
  }
  socket.onopen = function () {
    setStatus(token ? "Authenticating…" : "Connected, no token yet");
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
      setStatus("Connected");
      pushState();
      return;
    }
    if (msg.type === "auth_error") {
      log("auth failed: " + msg.error);
      setStatus("Auth failed: " + (msg.error || "unauthorized"));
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
    setStatus("Disconnected; retrying");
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

async function handleCmd(msg) {
  const cmd = msg.cmd;
  const p = msg.params || {};
  try {
    await execute(async () => {
      const built = desc.commandDescriptors(cmd, p);
      if (built) {
        await action.batchPlay(built, {});
        return;
      }
      switch (cmd) {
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
          await action.batchPlay(desc.zoomDescriptors(cmd, p), {});
          break;
        case "ps.blendMode.cycle":
          await cycleBlend(Number(p.delta || 1));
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
  await action.batchPlay([desc.brushDescriptor(size, hard, op, flow)], {});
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
  await action.batchPlay([desc.blendDescriptor(next)], {});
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
    const r = await action.batchPlay([desc.getToolOptionsDescriptor()], {});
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

async function startBridge(force) {
  closed = false;
  if (started && !force) return;
  if (force && socket) {
    try {
      socket.close();
    } catch (_) {
      /* ignore */
    }
    socket = null;
  }
  started = true;
  const url = await loadPairing();
  try {
    const input = document.getElementById("token");
    if (input && token && !input.value) input.value = token;
  } catch (_) {
    /* no panel */
  }
  if (!token) {
    log("no token; paste it in the LumenDeck panel");
    setStatus("Paste pairing token, then Save & Connect");
  } else {
    setStatus("Connecting…");
  }
  connect(url);
  if (!startBridge._pulse) {
    startBridge._pulse = setInterval(function () {
      if (socket && socket.readyState === 1) pushState();
    }, 1000);
  }
}

function bindUi() {
  if (uiBound) return;
  try {
    if (typeof document === "undefined") return;
    const input = document.getElementById("token");
    const save = document.getElementById("save");
    const recon = document.getElementById("reconnect");
    if (!input || !save || !recon) return;
    uiBound = true;
    if (token) input.value = token;
    save.addEventListener("click", function () {
      saveToken(input.value).then(function () {
        startBridge(true);
      });
    });
    recon.addEventListener("click", function () {
      startBridge(true);
    });
  } catch (_) {
    /* command entry has no DOM */
  }
}

try {
  entrypoints.setup({
    plugin: {
      create() {
        startBridge(false);
      },
    },
    panels: {
      "lumendeck.panel": {
        show() {
          bindUi();
          startBridge(false);
        },
      },
    },
    commands: {
      "lumendeck.reconnect": function () {
        bindUi();
        startBridge(true);
      },
    },
  });
} catch (_) {
  bindUi();
  startBridge(false);
}

bindUi();
