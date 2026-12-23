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
  staticKeyTitle,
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
  type SwipeAction,
  swipeActionFromSettings,
  swipeActionLabel,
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

type DialSlot = { pending: number; running: boolean };
const dialSlots = new Map<string, DialSlot>();

type StripFlash = { title: string; value: string; until: number };
const flashes = new Map<string, StripFlash>();
const flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
const FLASH_MS = 1000;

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
    if (ev.event === "dialRotate") {
      const context = String(ev.context ?? "");
      const payload = (ev.payload ?? {}) as Record<string, unknown>;
      mergeInstanceSettings(context, payload);
      void enqueueDial(context, Number(payload.ticks ?? 0)).catch(() => {});
      return;
    }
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

function isEncoder(context: string): boolean {
  return instances.get(context)?.controller === "Encoder";
}

function alertKeyFailure(context: string): void {
  if (!isEncoder(context)) od.showAlert(context);
}

function flashEncoder(context: string, title: string, value: string): void {
  flashes.set(context, { title, value, until: Date.now() + FLASH_MS });
  const prev = flashTimers.get(context);
  if (prev) clearTimeout(prev);
  const inst = instances.get(context);
  if (inst) refreshInstance(inst);
  flashTimers.set(
    context,
    setTimeout(() => {
      flashes.delete(context);
      flashTimers.delete(context);
      const cur = instances.get(context);
      if (cur) refreshInstance(cur);
    }, FLASH_MS),
  );
}

function flashAllEncoders(title: string, value: string): void {
  for (const inst of instances.values()) {
    if (inst.controller === "Encoder") {
      flashEncoder(inst.context, title, value);
    }
  }
}

function currentPageLabel(): string {
  const page = pageIndexWrap(Number(lrState.page ?? 0));
  return KNOB_PAGES[page]?.label ?? "Page";
}

async function enqueueDial(context: string, ticks: number): Promise<void> {
  if (!Number.isFinite(ticks)) return;
  let slot = dialSlots.get(context);
  if (!slot) {
    slot = { pending: 0, running: false };
    dialSlots.set(context, slot);
  }
  slot.pending += ticks;
  if (slot.running) return;
  slot.running = true;
  try {
    while (slot.pending !== 0) {
      const delta = slot.pending;
      slot.pending = 0;
      await fire(context, delta);
    }
  } finally {
    slot.running = false;
    if (slot.pending !== 0) {
      const leftover = slot.pending;
      slot.pending = 0;
      await enqueueDial(context, leftover);
    }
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
  const def = actionByUuid(inst.uuid);
  try {
    if (action === "page.cycle") {
      await firePage(1);
      flashEncoder(inst.context, currentPageLabel(), "");
      return;
    }
    if (action === "toggle") {
      await fireToggle(inst.context);
      const fb = def ? feedbackFor(def) : { title: "Toggle", value: "" };
      flashEncoder(inst.context, fb.title, "Toggle");
      return;
    }
    if (def?.app === "lightroom-classic" && typeof def.slot === "number") {
      await fireReset(inst.context);
    } else if (def?.cmd === "lr.page.cycle") {
      await fire(inst.context, 1);
    } else if (def?.dialId) {
      await fireReset(inst.context);
    }
    const fb = def ? feedbackFor(def) : { title: "Reset", value: "" };
    flashEncoder(inst.context, fb.title, "Reset");
  } catch {
    flashEncoder(inst.context, "Failed", "");
  }
}

function visibleSwipeAction(direction: "left" | "right"): SwipeAction {
  const fallback = direction === "left"
    ? config.swipeLeftAction
    : config.swipeRightAction;
  for (const inst of instances.values()) {
    if (inst.controller !== "Encoder") continue;
    const raw = direction === "left"
      ? inst.settings.swipeLeftAction
      : inst.settings.swipeRightAction;
    if (raw !== undefined) {
      return swipeActionFromSettings(inst.settings, direction, fallback);
    }
  }
  return fallback;
}

async function executeSwipe(action: SwipeAction): Promise<void> {
  switch (action) {
    case "page.prev":
      await firePage(-1);
      return;
    case "page.next":
      await firePage(1);
      return;
    case "ps.undo":
      applyState("photoshop", await sendAppCommand("photoshop", "ps.undo", {}));
      return;
    case "ps.redo":
      applyState("photoshop", await sendAppCommand("photoshop", "ps.redo", {}));
      return;
    case "lr.photo.prev":
      applyState(
        "lightroom-classic",
        await sendAppCommand("lightroom-classic", "lr.photo.previous", {}),
      );
      return;
    case "lr.photo.next":
      applyState(
        "lightroom-classic",
        await sendAppCommand("lightroom-classic", "lr.photo.next", {}),
      );
      return;
    default:
      return;
  }
}

async function onSwipe(direction: "left" | "right"): Promise<void> {
  const action = visibleSwipeAction(direction);
  if (action === "none") return;
  try {
    await executeSwipe(action);
    if (action === "page.prev" || action === "page.next") {
      flashAllEncoders(currentPageLabel(), "");
    } else {
      const label = swipeActionLabel(action);
      if (label) flashAllEncoders(label, "");
    }
  } catch {
    flashAllEncoders("Failed", "");
  }
}

async function firePage(delta: number): Promise<void> {
  const data = await bridge.sendCommand(
    "lightroom-classic",
    "lr.page.cycle",
    { delta },
  );
  applyState("lightroom-classic", data);
}

async function fireToggle(context: string): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const def = actionByUuid(inst.uuid);
  if (!def) return;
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
    await firePage(1);
  }
}

async function fire(context: string, ticks: number | undefined): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const def = actionByUuid(inst.uuid);
  if (!def) {
    alertKeyFailure(context);
    return;
  }
  const params = paramsForAction(def, inst.settings, ticks);
  try {
    const data = await sendAppCommand(def.app, def.cmd, params);
    applyState(def.app, data);
  } catch {
    alertKeyFailure(context);
  }
}

async function fireReset(context: string): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const def = actionByUuid(inst.uuid);
  if (!def) return;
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
    const fb = feedbackFor(def);
    const flash = flashes.get(inst.context);
    const title = flash && Date.now() < flash.until ? flash.title : fb.title;
    const value = flash && Date.now() < flash.until ? flash.value : fb.value;
    od.setFeedback(
      inst.context,
      encoderFeedbackPayload(stripAppearance(), title, value, fb.percent),
    );
  } else {
    od.setTitle(inst.context, keyTitle(def));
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
    return current === def.tool ? "•" : "";
  }
  if (def.uuid.endsWith("lr.page.cycle")) {
    return currentPageLabel();
  }
  return staticKeyTitle(def.uuid);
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
