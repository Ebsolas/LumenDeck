import process from "node:process";
import { pathToFileURL } from "node:url";
import dgram from "node:dgram";
import { type OdEvent, OpenDeckClient, parseArgv } from "./opendeck.ts";
import { BridgeHub } from "./bridge.ts";
import { PhotoshopComClient } from "./ps-com.ts";
import * as path from "node:path";
import {
  loadOrCreateConfig,
  type LumenConfig,
  maybeWritePairingCopy,
  normalizeConfig,
  saveConfig,
} from "../shared/config.ts";
import {
  actionByUuid,
  paramsForAction,
  PLUGIN_UUID,
} from "../shared/catalog.ts";
import {
  formatValue,
  KNOB_PAGES,
  pageIndexWrap,
  paramForSlot,
  percentOf,
  psDialById,
  sliderById,
} from "../shared/clamp.ts";
import type { AppKind } from "../shared/protocol.ts";
import { BIND_HOST, isLoopbackAddress } from "../shared/netutil.ts";
import {
  encoderFeedbackPayload,
  normalizeLongPressAction,
  normalizeStripLayout,
  normalizeSwipeAction,
  parseSwipeDatagram,
  type StripAppearance,
  stripLayoutPath,
  swipeDelta,
  tapActionFromSettings,
} from "../shared/strip.ts";

type Instance = {
  context: string;
  uuid: string;
  settings: Record<string, unknown>;
  controller: string;
};

const instances = new Map<string, Instance>();
let psState: Record<string, unknown> = {};
let lrState: Record<string, unknown> = {};
let od: OpenDeckClient;
let bridge: BridgeHub;
let psCom: PhotoshopComClient | null = null;
let config: LumenConfig;
let configFilePath = "";
let eventChain: Promise<void> = Promise.resolve();
let swipeSock: dgram.Socket | null = null;

function pushGlobalSettings(): void {
  od.setGlobalSettings({
    token: config.token,
    photoshopBackend: config.photoshopBackend,
    photoshopPort: config.photoshopPort,
    lightroomPort: config.lightroomPort,
    lightroomListenPort: config.lightroomListenPort,
    stripLayout: config.stripLayout,
    stripTextColor: config.stripTextColor,
    stripBarFillColor: config.stripBarFillColor,
    stripBarBackgroundColor: config.stripBarBackgroundColor,
    stripBackgroundColor: config.stripBackgroundColor,
    stripBackgroundImage: config.stripBackgroundImage,
    stripSwipePort: config.stripSwipePort,
    swipeLeftAction: config.swipeLeftAction,
    swipeRightAction: config.swipeRightAction,
    configPath: configFilePath,
  });
}

function stripAppearance(): StripAppearance {
  return {
    layout: config.stripLayout,
    textColor: config.stripTextColor,
    barFillColor: config.stripBarFillColor,
    barBackgroundColor: config.stripBarBackgroundColor,
    backgroundColor: config.stripBackgroundColor,
    backgroundImage: config.stripBackgroundImage,
  };
}

function applyEncoderLayout(inst: Instance): void {
  if (inst.controller !== "Encoder") return;
  const def = actionByUuid(inst.uuid);
  if (!def?.controllers.includes("Encoder")) return;
  od.setFeedbackLayout(inst.context, stripLayoutPath(config.stripLayout));
}

function applyEncoderLayouts(): void {
  for (const inst of instances.values()) {
    applyEncoderLayout(inst);
    refreshInstance(inst);
  }
}

export async function run(
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  const args = parseArgv(argv);
  const loaded = loadOrCreateConfig();
  config = loaded.config;
  configFilePath = loaded.path;
  try {
    maybeWritePairingCopy(
      config,
      process.cwd(),
      path.dirname(loaded.path),
    );
  } catch {
    // config dir or plugin dir may be read-only in some tests
  }

  od = await OpenDeckClient.connect(args);
  od.logMessage(`LumenDeck started; config ${loaded.path}`);
  pushGlobalSettings();

  bridge = new BridgeHub(config, {
    onState: (app, data) => {
      if (app === "photoshop") psState = data;
      else lrState = data;
      refreshAll();
    },
    onClient: (app, connected) => {
      od.logMessage(`${app} ${connected ? "connected" : "disconnected"}`);
      refreshAll();
    },
  });
  await bridge.start();
  await startPhotoshopBackend();
  startSwipeListener();

  od.onEvent = (ev) => {
    eventChain = eventChain.then(() => handleEvent(ev)).catch(() => {});
  };
}

function stopSwipeListener(): void {
  if (!swipeSock) return;
  try {
    swipeSock.close();
  } catch {
    // ignore
  }
  swipeSock = null;
}

function startSwipeListener(): void {
  stopSwipeListener();
  if (!config.stripSwipePort) return;
  const sock = dgram.createSocket("udp4");
  sock.on("message", (buf, rinfo) => {
    if (!isLoopbackAddress(rinfo.address)) return;
    const parsed = parseSwipeDatagram(buf.toString("utf8"));
    if (!parsed) return;
    eventChain = eventChain
      .then(() => onSwipe(parsed.direction))
      .catch(() => {});
  });
  sock.on("error", (err) => {
    od.logMessage(`strip swipe UDP error: ${err.message}`);
  });
  sock.bind(config.stripSwipePort, BIND_HOST, () => {
    od.logMessage(`strip swipe UDP on ${BIND_HOST}:${config.stripSwipePort}`);
  });
  swipeSock = sock;
}

async function handleEvent(ev: OdEvent): Promise<void> {
  const context = String(ev.context ?? "");
  const payload = (ev.payload ?? {}) as Record<string, unknown>;
  switch (ev.event) {
    case "willAppear": {
      instances.set(context, {
        context,
        uuid: String(ev.action ?? ""),
        settings: (payload.settings as Record<string, unknown>) ?? {},
        controller: String(payload.controller ?? "Keypad"),
      });
      const inst = instances.get(context)!;
      applyEncoderLayout(inst);
      refreshInstance(inst);
      break;
    }
    case "willDisappear":
      instances.delete(context);
      break;
    case "didReceiveSettings": {
      const inst = instances.get(context);
      if (inst) {
        inst.settings = (payload.settings as Record<string, unknown>) ?? {};
      }
      break;
    }
    case "didReceiveGlobalSettings": {
      const s = payload.settings as Record<string, unknown> | undefined;
      if (!s) break;
      const next = normalizeConfig({
        ...config,
        photoshopBackend: s.photoshopBackend === "com" ||
            s.photoshopBackend === "uxp"
          ? s.photoshopBackend
          : config.photoshopBackend,
        photoshopPort: typeof s.photoshopPort === "number"
          ? s.photoshopPort
          : config.photoshopPort,
        lightroomPort: typeof s.lightroomPort === "number"
          ? s.lightroomPort
          : config.lightroomPort,
        lightroomListenPort: typeof s.lightroomListenPort === "number"
          ? s.lightroomListenPort
          : config.lightroomListenPort,
        stripLayout: normalizeStripLayout(s.stripLayout, config.stripLayout),
        stripTextColor: typeof s.stripTextColor === "string"
          ? s.stripTextColor
          : config.stripTextColor,
        stripBarFillColor: typeof s.stripBarFillColor === "string"
          ? s.stripBarFillColor
          : config.stripBarFillColor,
        stripBarBackgroundColor: typeof s.stripBarBackgroundColor === "string"
          ? s.stripBarBackgroundColor
          : config.stripBarBackgroundColor,
        stripBackgroundColor: typeof s.stripBackgroundColor === "string"
          ? s.stripBackgroundColor
          : config.stripBackgroundColor,
        stripBackgroundImage: typeof s.stripBackgroundImage === "string"
          ? s.stripBackgroundImage
          : config.stripBackgroundImage,
        stripSwipePort: typeof s.stripSwipePort === "number"
          ? s.stripSwipePort
          : config.stripSwipePort,
        swipeLeftAction: normalizeSwipeAction(
          s.swipeLeftAction,
          config.swipeLeftAction,
        ),
        swipeRightAction: normalizeSwipeAction(
          s.swipeRightAction,
          config.swipeRightAction,
        ),
      });
      const backendChanged = next.photoshopBackend !== config.photoshopBackend;
      const portsChanged = next.photoshopPort !== config.photoshopPort ||
        next.lightroomPort !== config.lightroomPort ||
        next.lightroomListenPort !== config.lightroomListenPort;
      const swipePortChanged = next.stripSwipePort !== config.stripSwipePort;
      const stripChanged = next.stripLayout !== config.stripLayout ||
        next.stripTextColor !== config.stripTextColor ||
        next.stripBarFillColor !== config.stripBarFillColor ||
        next.stripBarBackgroundColor !== config.stripBarBackgroundColor ||
        next.stripBackgroundColor !== config.stripBackgroundColor ||
        next.stripBackgroundImage !== config.stripBackgroundImage ||
        next.swipeLeftAction !== config.swipeLeftAction ||
        next.swipeRightAction !== config.swipeRightAction ||
        swipePortChanged;
      if (!portsChanged && !stripChanged && !backendChanged) break;
      config = next;
      saveConfig(config, path.dirname(configFilePath));
      try {
        maybeWritePairingCopy(
          config,
          process.cwd(),
          path.dirname(configFilePath),
        );
      } catch {
        // ignore
      }
      if (portsChanged || backendChanged) {
        try {
          await bridge.rebind(config);
          await startPhotoshopBackend();
          od.logMessage(
            `bridge rebound backend=${config.photoshopBackend} ps=${config.photoshopPort} lr=${config.lightroomPort} lrListen=${config.lightroomListenPort}`,
          );
        } catch (err) {
          od.logMessage(
            `bridge rebind failed: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
      if (swipePortChanged) startSwipeListener();
      pushGlobalSettings();
      if (stripChanged) applyEncoderLayouts();
      break;
    }
    case "keyDown":
      mergeInstanceSettings(context, payload);
      await fire(context, undefined);
      break;
    case "dialRotate":
      mergeInstanceSettings(context, payload);
      await fire(context, Number(payload.ticks ?? 0));
      break;
    case "dialDown": {
      // Stock akp05 reports a strip section tap as this encoder press.
      mergeInstanceSettings(context, payload);
      const inst = instances.get(context);
      if (!inst) break;
      await applyEncoderGesture(inst, "tap");
      break;
    }
    case "touchTap": {
      mergeInstanceSettings(context, payload);
      const inst = instances.get(context);
      if (!inst) break;
      const hold = payload.hold === true;
      await applyEncoderGesture(inst, hold ? "hold" : "tap");
      break;
    }
    default:
      break;
  }
}

function mergeInstanceSettings(
  context: string,
  payload: Record<string, unknown>,
): void {
  const inst = instances.get(context);
  if (!inst) return;
  if (payload.settings && typeof payload.settings === "object") {
    inst.settings = payload.settings as Record<string, unknown>;
  }
}

async function applyEncoderGesture(
  inst: Instance,
  kind: "tap" | "hold",
): Promise<void> {
  const action = kind === "hold"
    ? normalizeLongPressAction(inst.settings.longPressAction)
    : tapActionFromSettings(inst.settings);
  if (action === "none") return;
  if (action === "page.cycle") {
    await firePage(1, inst.context);
    return;
  }
  if (action === "toggle") {
    await fireToggle(inst.context);
    return;
  }
  const def = actionByUuid(inst.uuid);
  if (def?.app === "lightroom-classic" && typeof def.slot === "number") {
    await fireReset(inst.context);
  } else if (def?.cmd === "lr.page.cycle") {
    await fire(inst.context, 1);
  } else if (def?.dialId) {
    await fireReset(inst.context);
  }
}

async function onSwipe(direction: "left" | "right"): Promise<void> {
  const action = direction === "left"
    ? config.swipeLeftAction
    : config.swipeRightAction;
  const delta = swipeDelta(action);
  if (delta === 0) return;
  await firePage(delta);
}

async function firePage(delta: number, context?: string): Promise<void> {
  try {
    const data = await bridge.sendCommand(
      "lightroom-classic",
      "lr.page.cycle",
      {
        delta,
      },
    );
    applyState("lightroom-classic", data);
    if (context) od.showOk(context);
  } catch {
    if (context) od.showAlert(context);
  }
}

async function fireToggle(context: string): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const def = actionByUuid(inst.uuid);
  if (!def) return;
  try {
    if (def.app === "lightroom-classic" && typeof def.slot === "number") {
      const page = pageIndexWrap(Number(lrState.page ?? 0));
      const id = paramForSlot(page, def.slot);
      const spec = sliderById(id);
      const values = (lrState.values as Record<string, number> | undefined) ??
        {};
      const raw = Number(values[id] ?? spec.reset);
      const next = raw === spec.reset ? spec.max : spec.reset;
      const data = await bridge.sendCommand(
        "lightroom-classic",
        "lr.slider.set",
        {
          slot: def.slot,
          value: next,
        },
      );
      applyState("lightroom-classic", data);
    } else if (def.dialId) {
      const spec = psDialById(def.dialId);
      const raw = Number(psState[def.dialId] ?? spec.reset);
      const next = raw === spec.reset ? spec.max : spec.reset;
      const data = await sendAppCommand(
        "photoshop",
        `ps.${mapResetCmd(def.dialId)}`,
        { value: next },
      );
      applyState("photoshop", data);
    } else if (def.cmd === "lr.page.cycle") {
      await firePage(1, context);
      return;
    }
    od.showOk(context);
  } catch {
    od.showAlert(context);
  }
}

async function fire(context: string, ticks: number | undefined): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const def = actionByUuid(inst.uuid);
  if (!def) {
    od.showAlert(context);
    return;
  }
  const params = paramsForAction(def, inst.settings, ticks);
  try {
    const data = await sendAppCommand(def.app, def.cmd, params);
    applyState(def.app, data);
    od.showOk(context);
  } catch {
    od.showAlert(context);
  }
}

async function fireReset(context: string): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const def = actionByUuid(inst.uuid);
  if (!def) return;
  try {
    if (def.app === "lightroom-classic" && typeof def.slot === "number") {
      const data = await bridge.sendCommand(
        "lightroom-classic",
        "lr.slider.reset",
        { slot: def.slot },
      );
      applyState("lightroom-classic", data);
    } else if (def.dialId) {
      const spec = psDialById(def.dialId);
      const data = await sendAppCommand(
        "photoshop",
        `ps.${mapResetCmd(def.dialId)}`,
        { value: spec.reset },
      );
      applyState("photoshop", data);
    }
    od.showOk(context);
  } catch {
    od.showAlert(context);
  }
}

async function startPhotoshopBackend(): Promise<void> {
  if (psCom) {
    await psCom.stop();
    psCom = null;
  }
  if (config.photoshopBackend !== "com") return;
  psCom = new PhotoshopComClient({
    handlers: {
      onState: (data) => {
        psState = { ...psState, ...data };
        refreshAll();
      },
      onLog: (message) => od.logMessage(message),
    },
  });
  psCom.start();
}

async function sendAppCommand(
  app: AppKind,
  cmd: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (app === "photoshop" && config.photoshopBackend === "com") {
    if (!psCom) throw new Error("photoshop is not running");
    return await psCom.sendCommand(cmd, params);
  }
  return await bridge.sendCommand(app, cmd, params);
}

function mapResetCmd(dialId: string): string {
  switch (dialId) {
    case "brushSize":
      return "brush.size.set";
    case "brushHardness":
      return "brush.hardness.set";
    case "opacity":
      return "brush.opacity.set";
    case "flow":
      return "brush.flow.set";
    case "zoom":
      return "zoom.set";
    default:
      return "brush.size.set";
  }
}

function applyState(app: AppKind, data: Record<string, unknown>): void {
  if (app === "photoshop") psState = { ...psState, ...data };
  else lrState = { ...lrState, ...data };
  refreshAll();
}

function refreshAll(): void {
  for (const inst of instances.values()) refreshInstance(inst);
}

function refreshInstance(inst: Instance): void {
  const def = actionByUuid(inst.uuid);
  if (!def) return;
  if (def.controllers.includes("Encoder") && inst.controller === "Encoder") {
    const { title, value, percent } = feedbackFor(def);
    od.setFeedback(
      inst.context,
      encoderFeedbackPayload(stripAppearance(), title, value, percent),
    );
  } else {
    const title = keyTitle(def);
    if (title) od.setTitle(inst.context, title);
  }
}

function feedbackFor(
  def: ReturnType<typeof actionByUuid> & object,
): { title: string; value: string; percent?: number } {
  if (!def) return { title: "", value: "" };
  if (def.app === "photoshop" && def.dialId) {
    const spec = psDialById(def.dialId);
    const raw = Number(psState[def.dialId] ?? spec.reset);
    return {
      title: spec.label,
      value: formatValue(spec, raw),
      percent: percentOf(spec, raw),
    };
  }
  if (def.app === "lightroom-classic" && typeof def.slot === "number") {
    const page = pageIndexWrap(Number(lrState.page ?? 0));
    const id = paramForSlot(page, def.slot);
    const spec = sliderById(id);
    const values = (lrState.values as Record<string, number> | undefined) ?? {};
    const raw = Number(values[id] ?? spec.reset);
    const pageLabel = KNOB_PAGES[page]?.label ?? "";
    return {
      title: `${pageLabel} ${spec.label}`,
      value: formatValue(spec, raw),
      percent: percentOf(spec, raw),
    };
  }
  if (def.cmd === "lr.page.cycle") {
    const page = pageIndexWrap(Number(lrState.page ?? 0));
    return { title: "Page", value: KNOB_PAGES[page]?.label ?? String(page) };
  }
  return { title: def.name, value: "" };
}

function keyTitle(def: NonNullable<ReturnType<typeof actionByUuid>>): string {
  if (def.app === "photoshop" && def.tool) {
    const current = String(psState.tool ?? "");
    return current === def.tool ? `• ${def.name}` : def.name;
  }
  if (def.uuid.endsWith("lr.page.cycle")) {
    const page = pageIndexWrap(Number(lrState.page ?? 0));
    return KNOB_PAGES[page]?.label ?? def.name;
  }
  return def.name;
}

function invokedDirectly(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return import.meta.url === pathToFileURL(path.resolve(argv1)).href;
  } catch {
    return false;
  }
}

if ((import.meta as { main?: boolean }).main === true || invokedDirectly()) {
  run().catch((err) => {
    process.stderr.write(
      String(err instanceof Error ? err.stack ?? err.message : err) + "\n",
    );
    process.exit(1);
  });
}

void PLUGIN_UUID;
