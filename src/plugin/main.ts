import process from "node:process";
import { pathToFileURL } from "node:url";
import { type OdEvent, OpenDeckClient, parseArgv } from "./opendeck.ts";
import { BridgeHub } from "./bridge.ts";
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
import {
  encoderFeedbackPayload,
  normalizePressAction,
  normalizeStripLayout,
  type StripAppearance,
  stripLayoutPath,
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
let config: LumenConfig;
let configFilePath = "";
let eventChain: Promise<void> = Promise.resolve();

function pushGlobalSettings(): void {
  od.setGlobalSettings({
    token: config.token,
    photoshopPort: config.photoshopPort,
    lightroomPort: config.lightroomPort,
    lightroomListenPort: config.lightroomListenPort,
    stripLayout: config.stripLayout,
    stripTextColor: config.stripTextColor,
    stripBarFillColor: config.stripBarFillColor,
    stripBarBackgroundColor: config.stripBarBackgroundColor,
    stripBackgroundColor: config.stripBackgroundColor,
    stripBackgroundImage: config.stripBackgroundImage,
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

  od.onEvent = (ev) => {
    eventChain = eventChain.then(() => handleEvent(ev)).catch(() => {});
  };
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
      });
      const portsChanged = next.photoshopPort !== config.photoshopPort ||
        next.lightroomPort !== config.lightroomPort ||
        next.lightroomListenPort !== config.lightroomListenPort;
      const stripChanged = next.stripLayout !== config.stripLayout ||
        next.stripTextColor !== config.stripTextColor ||
        next.stripBarFillColor !== config.stripBarFillColor ||
        next.stripBarBackgroundColor !== config.stripBarBackgroundColor ||
        next.stripBackgroundColor !== config.stripBackgroundColor ||
        next.stripBackgroundImage !== config.stripBackgroundImage;
      if (!portsChanged && !stripChanged) break;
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
      if (portsChanged) {
        try {
          await bridge.rebind(config);
          od.logMessage(
            `bridge rebound ps=${config.photoshopPort} lr=${config.lightroomPort} lrListen=${config.lightroomListenPort}`,
          );
        } catch (err) {
          od.logMessage(
            `bridge rebind failed: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
      pushGlobalSettings();
      if (stripChanged) applyEncoderLayouts();
      break;
    }
    case "keyDown":
      await fire(context, undefined);
      break;
    case "dialRotate":
      await fire(context, Number(payload.ticks ?? 0));
      break;
    case "dialDown": {
      const inst = instances.get(context);
      if (!inst) break;
      if (normalizePressAction(inst.settings.pressAction) === "none") break;
      const def = actionByUuid(inst.uuid);
      if (def?.app === "lightroom-classic" && typeof def.slot === "number") {
        await fireReset(context);
      } else if (def?.cmd === "lr.page.cycle") {
        await fire(context, 1);
      } else if (def?.dialId) {
        await fireReset(context);
      }
      break;
    }
    case "touchTap": {
      const inst = instances.get(context);
      if (!inst) break;
      if (normalizePressAction(inst.settings.pressAction) === "none") break;
      const def = actionByUuid(inst.uuid);
      if (def?.app === "lightroom-classic" && typeof def.slot === "number") {
        await fireReset(context);
      }
      break;
    }
    default:
      break;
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
    const data = await bridge.sendCommand(def.app, def.cmd, params);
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
      const data = await bridge.sendCommand(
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
