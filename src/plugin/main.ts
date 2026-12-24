import process from "node:process";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { type OdEvent, OpenDeckClient, parseArgv } from "./opendeck.ts";
import { BridgeHub } from "./bridge.ts";
import { isRetryableComError, PhotoshopComClient } from "./ps-com.ts";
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
  applyDelta,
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
  buildLedDatagram,
  type KnobLedApp,
  normalizeLedFields,
} from "../shared/leds.ts";
import {
  appearanceFromSettings,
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
import {
  emptyPickerSession,
  functionListFromSettings,
  loadStripState,
  MENU_LAYOUT_PATH,
  menuFeedbackPayload,
  nativeFnId,
  normalizeMenuTimeout,
  pickerFn,
  pickerPersistenceKey,
  type PickerSession,
  reducePicker,
  resolveSelection,
  saveStripState,
  type SlotInfo,
} from "../shared/picker.ts";

type Instance = {
  context: string;
  uuid: string;
  settings: Record<string, unknown>;
  controller: string;
  column: number;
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

type DialSlot = { pending: number; running: boolean; forceSet: boolean };
const dialSlots = new Map<string, DialSlot>();
type PendingDial = {
  fnId: string;
  value: number;
  app: AppKind;
  startedAt: number;
  markTimer: ReturnType<typeof setTimeout> | null;
};
const pendingDials = new Map<string, PendingDial>();
const BUSY_RETRY_MS = 80;
/** Show ~ on the strip only after a Photoshop command has been pending this long. */
const PENDING_BUSY_MARK_MS = 150;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type StripFlash = {
  title: string;
  value: string;
  until: number;
  icon?: string;
};
const flashes = new Map<string, StripFlash>();
const flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
const FLASH_MS = 1000;
const lastLayout = new Map<string, string>();
let picker: PickerSession = emptyPickerSession();
let menuTimer: ReturnType<typeof setTimeout> | null = null;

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
    knobLedEnabled: config.knobLedEnabled,
    knobLedOff: config.knobLedOff,
    knobLedBrightness: config.knobLedBrightness,
    knobLedColors: config.knobLedColors,
    knobLedColorsPhotoshop: config.knobLedColorsPhotoshop,
    knobLedColorsLightroom: config.knobLedColorsLightroom,
    knobLedPort: config.knobLedPort,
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
  const path = picker.openContext === inst.context
    ? MENU_LAYOUT_PATH
    : stripLayoutPath(config.stripLayout);
  if (lastLayout.get(inst.context) === path) return;
  lastLayout.set(inst.context, path);
  od.setFeedbackLayout(inst.context, path);
}

function applyEncoderLayouts(): void {
  for (const inst of instances.values()) {
    lastLayout.delete(inst.context);
    applyEncoderLayout(inst);
    refreshInstance(inst);
  }
}

function columnFromPayload(
  payload: Record<string, unknown>,
  fallback = 0,
): number {
  const coords = payload.coordinates as Record<string, unknown> | undefined;
  const n = Number(coords?.column);
  if (Number.isInteger(n) && n >= 0) return n;
  return fallback;
}

function persistSelections(): void {
  try {
    saveStripState(
      { selections: picker.selections },
      path.dirname(configFilePath),
    );
  } catch {
    // config dir may be read-only in tests
  }
}

function slotFor(inst: Instance): SlotInfo {
  const def = actionByUuid(inst.uuid);
  const app = def?.app ?? "photoshop";
  return {
    context: inst.context,
    key: pickerPersistenceKey(app, inst.uuid, inst.column),
    list: functionListFromSettings(inst.settings, inst.uuid),
    pickerEnabled: tapActionFromSettings(inst.settings) === "picker",
  };
}

function allSlots(): SlotInfo[] {
  const out: SlotInfo[] = [];
  for (const inst of instances.values()) {
    if (inst.controller === "Encoder") out.push(slotFor(inst));
  }
  return out;
}

function activeFnId(inst: Instance): string {
  const slot = slotFor(inst);
  return resolveSelection(
    slot.list,
    picker.selections[slot.key],
    nativeFnId(inst.uuid),
  );
}

function menuTimeoutMs(inst: Instance): number {
  return normalizeMenuTimeout(inst.settings.menuTimeout) * 1000;
}

function armMenuTimer(inst: Instance): void {
  if (menuTimer) clearTimeout(menuTimer);
  menuTimer = setTimeout(() => {
    menuTimer = null;
    applyPickerEvent({ type: "timeout" });
  }, menuTimeoutMs(inst));
}

function clearMenuTimer(): void {
  if (menuTimer) {
    clearTimeout(menuTimer);
    menuTimer = null;
  }
}

function applyPickerEvent(
  event:
    | { type: "tap"; context: string; hold?: boolean }
    | { type: "press"; context: string }
    | { type: "turn"; context: string; ticks: number }
    | { type: "swipe"; direction: "left" | "right" }
    | { type: "timeout" },
): "adjust" | "reset" | "legacy-tap" | "legacy-hold" | "handled" {
  const result = reducePicker(picker, event, allSlots());
  picker = result.session;
  let outcome: "adjust" | "reset" | "legacy-tap" | "legacy-hold" | "handled" =
    "handled";
  let timerInst: Instance | undefined;
  for (const action of result.actions) {
    switch (action.kind) {
      case "open": {
        const inst = instances.get(action.context);
        if (inst) {
          lastLayout.delete(inst.context);
          applyEncoderLayout(inst);
          refreshInstance(inst);
          timerInst = inst;
        }
        break;
      }
      case "close": {
        clearMenuTimer();
        for (const inst of instances.values()) {
          if (inst.controller !== "Encoder") continue;
          lastLayout.delete(inst.context);
          applyEncoderLayout(inst);
          refreshInstance(inst);
        }
        break;
      }
      case "pick": {
        persistSelections();
        const inst = instances.get(action.context);
        if (inst) {
          lastLayout.delete(inst.context);
          applyEncoderLayout(inst);
          refreshInstance(inst);
        }
        break;
      }
      case "scroll": {
        const inst = instances.get(action.context);
        if (inst) {
          applyEncoderLayout(inst);
          refreshInstance(inst);
          timerInst = inst;
        }
        break;
      }
      case "reset":
        outcome = "reset";
        break;
      case "adjust":
        outcome = "adjust";
        break;
      case "legacy-tap":
        outcome = "legacy-tap";
        break;
      case "legacy-hold":
        outcome = "legacy-hold";
        break;
      default:
        break;
    }
  }
  if (picker.openContext) {
    const open = instances.get(picker.openContext);
    if (open) armMenuTimer(open);
    else if (timerInst) armMenuTimer(timerInst);
  } else {
    clearMenuTimer();
  }
  return outcome;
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
  const stored = loadStripState(path.dirname(loaded.path));
  picker = emptyPickerSession(stored.selections);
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
  sendKnobLeds();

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

function activeDeckApp(): KnobLedApp {
  let ps = false;
  let lr = false;
  for (const inst of instances.values()) {
    const def = actionByUuid(inst.uuid);
    if (!def) continue;
    if (def.app === "photoshop") ps = true;
    if (def.app === "lightroom-classic") lr = true;
  }
  if (ps && !lr) return "photoshop";
  if (lr && !ps) return "lightroom-classic";
  return "none";
}

function sendKnobLeds(): void {
  const payload = buildLedDatagram(config, activeDeckApp());
  if (!payload || !config.knobLedPort) return;
  try {
    const sock = dgram.createSocket("udp4");
    sock.send(payload, config.knobLedPort, BIND_HOST, () => {
      try {
        sock.close();
      } catch {
        // ignore
      }
    });
    sock.on("error", () => {
      try {
        sock.close();
      } catch {
        // ignore
      }
    });
  } catch {
    // ignore
  }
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
      const uuid = String(ev.action ?? "");
      const def = actionByUuid(uuid);
      const column = columnFromPayload(
        payload,
        typeof def?.slot === "number" ? def.slot : 0,
      );
      instances.set(context, {
        context,
        uuid,
        settings: (payload.settings as Record<string, unknown>) ?? {},
        controller: String(payload.controller ?? "Keypad"),
        column,
      });
      const inst = instances.get(context)!;
      applyEncoderLayout(inst);
      refreshInstance(inst);
      if (inst.controller === "Encoder") sendKnobLeds();
      break;
    }
    case "willDisappear":
      if (picker.openContext === context) {
        applyPickerEvent({ type: "timeout" });
      }
      instances.delete(context);
      lastLayout.delete(context);
      break;
    case "didReceiveSettings": {
      const inst = instances.get(context);
      if (inst) {
        inst.settings = (payload.settings as Record<string, unknown>) ?? {};
        refreshInstance(inst);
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
        ...normalizeLedFields({
          ...config,
          ...s,
        }),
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
      const ledChanged = next.knobLedEnabled !== config.knobLedEnabled ||
        next.knobLedOff !== config.knobLedOff ||
        next.knobLedBrightness !== config.knobLedBrightness ||
        next.knobLedPort !== config.knobLedPort ||
        next.knobLedColors.join() !== config.knobLedColors.join() ||
        next.knobLedColorsPhotoshop.join() !==
          config.knobLedColorsPhotoshop.join() ||
        next.knobLedColorsLightroom.join() !==
          config.knobLedColorsLightroom.join();
      if (!portsChanged && !stripChanged && !backendChanged && !ledChanged) {
        break;
      }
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
      if (ledChanged) sendKnobLeds();
      break;
    }
    case "keyDown":
      mergeInstanceSettings(context, payload);
      await fire(context, undefined);
      break;
    case "dialDown": {
      // Fork: physical knob click. Stock: strip tap and knob click are this event.
      mergeInstanceSettings(context, payload);
      const inst = instances.get(context);
      if (!inst || inst.controller !== "Encoder") break;
      const outcome = applyPickerEvent({ type: "press", context });
      if (outcome === "reset") await applyEncoderReset(inst);
      break;
    }
    case "touchTap": {
      mergeInstanceSettings(context, payload);
      const inst = instances.get(context);
      if (!inst || inst.controller !== "Encoder") break;
      const hold = payload.hold === true;
      const outcome = applyPickerEvent({
        type: "tap",
        context,
        hold,
      });
      if (outcome === "legacy-tap") await applyEncoderGesture(inst, "tap");
      if (outcome === "legacy-hold") await applyEncoderGesture(inst, "hold");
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

function flashEncoder(
  context: string,
  title: string,
  value: string,
  icon?: string,
): void {
  flashes.set(context, { title, value, until: Date.now() + FLASH_MS, icon });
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

function flashAllEncoders(title: string, value: string, icon?: string): void {
  for (const inst of instances.values()) {
    if (inst.controller === "Encoder") {
      flashEncoder(inst.context, title, value, icon);
    }
  }
}

function currentPageLabel(): string {
  const page = pageIndexWrap(Number(lrState.page ?? 0));
  return KNOB_PAGES[page]?.label ?? "Page";
}

function previewDial(context: string, ticks: number): void {
  const inst = instances.get(context);
  if (!inst) return;
  const fn = pickerFn(activeFnId(inst));
  if (!fn) return;
  const prev = pendingDials.get(context);
  const same = Boolean(prev && prev.fnId === fn.id);
  const base = same && prev ? prev.value : currentFnValue(fn);
  const next = applyDelta(fn.spec, base, ticks);
  const startedAt = same && prev ? prev.startedAt : Date.now();
  const pending: PendingDial = {
    fnId: fn.id,
    value: next,
    app: fn.app,
    startedAt,
    markTimer: same && prev ? prev.markTimer : null,
  };
  pendingDials.set(context, pending);
  if (fn.app === "photoshop" && pending.markTimer === null) {
    const wait = Math.max(0, PENDING_BUSY_MARK_MS - (Date.now() - startedAt));
    pending.markTimer = setTimeout(() => {
      const cur = pendingDials.get(context);
      if (!cur || cur.fnId !== fn.id) return;
      cur.markTimer = null;
      const live = instances.get(context);
      if (live) refreshInstance(live);
    }, wait);
  }
  refreshInstance(inst);
}

function clearDialPreview(context: string): void {
  const prev = pendingDials.get(context);
  if (prev?.markTimer) clearTimeout(prev.markTimer);
  if (!pendingDials.delete(context)) return;
  const inst = instances.get(context);
  if (inst) refreshInstance(inst);
}

async function enqueueDial(context: string, ticks: number): Promise<void> {
  if (!Number.isFinite(ticks)) return;
  const inst = instances.get(context);
  if (inst && inst.controller === "Encoder") {
    const outcome = applyPickerEvent({ type: "turn", context, ticks });
    if (outcome !== "adjust") return;
    previewDial(context, ticks);
  }
  await runDialSlot(context, ticks);
}

async function runDialSlot(context: string, ticks: number): Promise<void> {
  let slot = dialSlots.get(context);
  if (!slot) {
    slot = { pending: 0, running: false, forceSet: false };
    dialSlots.set(context, slot);
  }
  slot.pending += ticks;
  if (slot.running) return;
  slot.running = true;
  try {
    while (slot.pending !== 0 || slot.forceSet) {
      if (slot.forceSet) {
        slot.forceSet = false;
        slot.pending = 0;
        const cur = instances.get(context);
        const preview = pendingDials.get(context);
        if (cur && preview) {
          try {
            await fireFnSet(cur, preview.value);
          } catch (err) {
            if (await handleDialFailure(context, slot, err, 0)) continue;
            break;
          }
        }
        continue;
      }
      const delta = slot.pending;
      slot.pending = 0;
      try {
        await fire(context, delta);
      } catch (err) {
        if (await handleDialFailure(context, slot, err, delta)) continue;
        break;
      }
    }
  } finally {
    slot.running = false;
    if (slot.pending !== 0) {
      const leftover = slot.pending;
      slot.pending = 0;
      await runDialSlot(context, leftover);
    } else {
      clearDialPreview(context);
    }
  }
}

async function handleDialFailure(
  context: string,
  slot: DialSlot,
  err: unknown,
  failedDelta: number,
): Promise<boolean> {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg === "busy") {
    if (failedDelta !== 0) slot.pending += failedDelta;
    else slot.forceSet = true;
    await sleep(BUSY_RETRY_MS);
    return true;
  }
  if (msg === "command timeout") {
    const cur = instances.get(context);
    const preview = pendingDials.get(context);
    const fn = cur ? pickerFn(activeFnId(cur)) : undefined;
    if (preview && fn?.setCmd) {
      slot.forceSet = true;
    } else if (failedDelta !== 0) {
      slot.pending += failedDelta;
    }
    await sleep(BUSY_RETRY_MS);
    return true;
  }
  if (
    msg === "not running" ||
    msg.includes("helper stopped") ||
    msg.includes("helper exited")
  ) {
    clearDialPreview(context);
    return false;
  }
  alertKeyFailure(context);
  return false;
}

function statusFlashValue(
  inst: Instance,
  fb: { value: string },
  status: string,
): string {
  if (config.stripLayout === "picker" || config.stripLayout === "icon") {
    return fb.value;
  }
  void inst;
  return status;
}

async function applyEncoderReset(inst: Instance): Promise<void> {
  try {
    await fireReset(inst.context);
    const def = actionByUuid(inst.uuid);
    const fb = def ? feedbackFor(def, inst) : { title: "Reset", value: "" };
    flashEncoder(
      inst.context,
      fb.title,
      statusFlashValue(inst, fb, "Reset"),
      fb.icon,
    );
  } catch {
    flashEncoder(inst.context, "Failed", "");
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
      const fb = def ? feedbackFor(def, inst) : { title: "Toggle", value: "" };
      flashEncoder(
        inst.context,
        fb.title,
        statusFlashValue(inst, fb, "Toggle"),
        fb.icon,
      );
      return;
    }
    if (def?.app === "lightroom-classic" && typeof def.slot === "number") {
      await fireReset(inst.context);
    } else if (def?.cmd === "lr.page.cycle") {
      await fire(inst.context, 1);
    } else if (def?.dialId) {
      await fireReset(inst.context);
    }
    const fb = def ? feedbackFor(def, inst) : { title: "Reset", value: "" };
    flashEncoder(
      inst.context,
      fb.title,
      statusFlashValue(inst, fb, "Reset"),
      fb.icon,
    );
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
  if (picker.openContext) {
    applyPickerEvent({ type: "swipe", direction });
    return;
  }
  const action = visibleSwipeAction(direction);
  if (action === "none") return;
  try {
    await executeSwipe(action);
    if (action === "page.prev" || action === "page.next") {
      flashAllEncoders(currentPageLabel(), "");
    } else {
      const label = swipeActionLabel(action);
      const icon = action === "ps.undo"
        ? "icons/ps-undo.png"
        : action === "ps.redo"
        ? "icons/ps-redo.png"
        : action === "lr.photo.prev"
        ? "icons/lr-prev.png"
        : action === "lr.photo.next"
        ? "icons/lr-next.png"
        : undefined;
      if (label) flashAllEncoders(label, "", icon);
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

function currentFnValue(fn: NonNullable<ReturnType<typeof pickerFn>>): number {
  if (fn.app === "lightroom-classic") {
    const values = (lrState.values as Record<string, number> | undefined) ?? {};
    return Number(values[fn.stateKey] ?? fn.spec.reset);
  }
  return Number(psState[fn.stateKey] ?? fn.spec.reset);
}

async function fireFnAdjust(
  inst: Instance,
  ticks: number,
): Promise<void> {
  const fn = pickerFn(activeFnId(inst));
  const def = actionByUuid(inst.uuid);
  if (fn) {
    const params: Record<string, unknown> = { ticks };
    if (fn.app === "lightroom-classic") params.param = fn.id;
    if (fn.id === "rotate") params.delta = ticks * fn.spec.step;
    const data = await sendAppCommand(fn.app, fn.adjustCmd, params);
    applyState(fn.app, data);
    return;
  }
  if (!def) {
    alertKeyFailure(inst.context);
    return;
  }
  const params = paramsForAction(def, inst.settings, ticks);
  const data = await sendAppCommand(def.app, def.cmd, params);
  applyState(def.app, data);
}

async function fireFnSet(
  inst: Instance,
  value: number,
): Promise<void> {
  const fn = pickerFn(activeFnId(inst));
  if (!fn) return;
  if (fn.resetCmd && value === fn.spec.reset) {
    const params: Record<string, unknown> = {};
    if (fn.app === "lightroom-classic") params.param = fn.id;
    const data = await sendAppCommand(fn.app, fn.resetCmd, params);
    applyState(fn.app, data);
    return;
  }
  if (fn.setCmd) {
    const params: Record<string, unknown> = { value };
    if (fn.app === "lightroom-classic") params.param = fn.id;
    const data = await sendAppCommand(fn.app, fn.setCmd, params);
    applyState(fn.app, data);
    return;
  }
  if (fn.id === "rotate") {
    const delta = value - currentFnValue(fn);
    const data = await sendAppCommand(fn.app, fn.adjustCmd, { delta });
    applyState(fn.app, data);
    return;
  }
  const deltaTicks = Math.round((value - currentFnValue(fn)) / fn.spec.step);
  if (deltaTicks === 0) return;
  const params: Record<string, unknown> = { ticks: deltaTicks };
  if (fn.id === "rotate") params.delta = deltaTicks * fn.spec.step;
  const data = await sendAppCommand(fn.app, fn.adjustCmd, params);
  applyState(fn.app, data);
}

async function fireToggle(context: string): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const fn = pickerFn(activeFnId(inst));
  if (fn) {
    const raw = currentFnValue(fn);
    const next = raw === fn.spec.reset ? fn.spec.max : fn.spec.reset;
    await fireFnSet(inst, next);
    return;
  }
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
  try {
    if (inst.controller === "Encoder" && typeof ticks === "number") {
      await fireFnAdjust(inst, ticks);
      return;
    }
    const params = paramsForAction(def, inst.settings, ticks);
    const data = await sendAppCommand(def.app, def.cmd, params);
    applyState(def.app, data);
  } catch (err) {
    if (isRetryableComError(err)) throw err;
    alertKeyFailure(context);
  }
}

async function fireReset(context: string): Promise<void> {
  const inst = instances.get(context);
  if (!inst) return;
  const fn = pickerFn(activeFnId(inst));
  if (fn) {
    await fireFnSet(inst, fn.spec.reset);
    return;
  }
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
  const fakeHelper = process.env.LUMENDECK_PS_FAKE_HELPER;
  psCom = new PhotoshopComClient({
    ...(fakeHelper
      ? {
        spawn: () =>
          spawn("deno", ["run", "-A", fakeHelper], {
            stdio: ["pipe", "pipe", "pipe"],
          }),
      }
      : {}),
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
    applyEncoderLayout(inst);
    if (picker.openContext === inst.context) {
      const slot = slotFor(inst);
      od.setFeedback(
        inst.context,
        menuFeedbackPayload(
          slot.list,
          picker.highlight,
          def.app,
          appearanceFromSettings(stripAppearance(), inst.settings),
        ),
      );
      return;
    }
    const fb = feedbackFor(def, inst);
    const flash = flashes.get(inst.context);
    const live = flash && Date.now() < flash.until;
    const title = live ? flash.title : fb.title;
    const value = live && flash.value !== "" ? flash.value : fb.value;
    const icon = live && flash.icon ? flash.icon : fb.icon;
    od.setFeedback(
      inst.context,
      encoderFeedbackPayload(
        appearanceFromSettings(stripAppearance(), inst.settings),
        title,
        value,
        fb.percent,
        icon,
      ),
    );
  } else {
    od.setTitle(inst.context, keyTitle(def));
  }
}

function feedbackFor(
  def: ReturnType<typeof actionByUuid> & object,
  inst?: Instance,
): { title: string; value: string; percent?: number; icon?: string } {
  if (!def) return { title: "", value: "" };
  if (inst && inst.controller === "Encoder") {
    const fn = pickerFn(activeFnId(inst));
    if (fn) {
      const pending = pendingDials.get(inst.context);
      const raw = pending && pending.fnId === fn.id
        ? pending.value
        : currentFnValue(fn);
      const shown = formatValue(fn.spec, raw);
      const busyMark = pending &&
        pending.fnId === fn.id &&
        pending.app === "photoshop" &&
        Date.now() - pending.startedAt >= PENDING_BUSY_MARK_MS;
      return {
        title: fn.label,
        value: busyMark ? `${shown}~` : shown,
        percent: percentOf(fn.spec, raw),
        icon: fn.icon,
      };
    }
  }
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
