import * as fs from "node:fs";
import * as path from "node:path";
import { encodePng } from "./png.ts";
import { backgroundFeedback, type StripAppearance } from "./strip.ts";
import {
  ALL_SLIDER_IDS,
  psDialById,
  type RangeSpec,
  sliderById,
} from "./clamp.ts";
import { actionByUuid, actionIdFromUuid, type AppKind } from "./catalog.ts";
import { defaultConfigDir } from "./config.ts";

export const DEFAULT_MENU_TIMEOUT_SEC = 5;
export const MIN_MENU_TIMEOUT_SEC = 1;
export const MAX_MENU_TIMEOUT_SEC = 30;
export const MENU_LAYOUT_PATH = "layouts/menu.json";

export type PickerFn = {
  id: string;
  app: AppKind;
  label: string;
  /** Plugin-relative pixmap, e.g. icons/ps-size.png */
  icon: string;
  spec: RangeSpec;
  /** Key in photoshop state or Lightroom values. */
  stateKey: string;
  adjustCmd: string;
  setCmd?: string;
  resetCmd?: string;
};

const PS_FN = (
  id: string,
  specId: string,
  iconFile: string,
  stateKey: string,
  adjustCmd: string,
  extra: Partial<PickerFn> = {},
): PickerFn => ({
  id,
  app: "photoshop",
  label: psDialById(specId).label,
  icon: `icons/${iconFile}.png`,
  spec: psDialById(specId),
  stateKey,
  adjustCmd,
  ...extra,
});

const LR_FN = (id: string, iconFile: string): PickerFn => {
  const spec = sliderById(id);
  return {
    id,
    app: "lightroom-classic",
    label: spec.label,
    icon: `icons/${iconFile}.png`,
    spec,
    stateKey: id,
    adjustCmd: "lr.slider.adjust",
    setCmd: "lr.slider.set",
    resetCmd: "lr.slider.reset",
  };
};

export const PICKER_FNS: Record<string, PickerFn> = {
  size: PS_FN(
    "size",
    "brushSize",
    "ps-size",
    "brushSize",
    "ps.brush.size.adjust",
    {
      setCmd: "ps.brush.size.set",
    },
  ),
  hardness: PS_FN(
    "hardness",
    "brushHardness",
    "ps-hard",
    "brushHardness",
    "ps.brush.hardness.adjust",
    { setCmd: "ps.brush.hardness.set" },
  ),
  opacity: PS_FN(
    "opacity",
    "opacity",
    "ps-opacity",
    "opacity",
    "ps.brush.opacity.adjust",
    {
      setCmd: "ps.brush.opacity.set",
    },
  ),
  flow: PS_FN("flow", "flow", "ps-flow", "flow", "ps.brush.flow.adjust", {
    setCmd: "ps.brush.flow.set",
  }),
  zoom: PS_FN("zoom", "zoom", "ps-zoom", "zoom", "ps.zoom.adjust", {
    setCmd: "ps.zoom.set",
  }),
  rotate: PS_FN(
    "rotate",
    "viewRotate",
    "ps-rotate",
    "viewRotation",
    "ps.view.rotate",
  ),
  history: PS_FN(
    "history",
    "history",
    "ps-history",
    "historyIndex",
    "ps.history.step",
  ),
  exposure: LR_FN("exposure", "lr-exposure"),
  contrast: LR_FN("contrast", "lr-contrast"),
  highlights: LR_FN("highlights", "lr-highlights"),
  shadows: LR_FN("shadows", "lr-shadows"),
  whites: LR_FN("whites", "lr-whites"),
  blacks: LR_FN("blacks", "lr-blacks"),
  temperature: LR_FN("temperature", "lr-temp"),
  tint: LR_FN("tint", "lr-tint"),
  vibrance: LR_FN("vibrance", "lr-vibrance"),
  saturation: LR_FN("saturation", "lr-saturation"),
  texture: LR_FN("texture", "lr-texture"),
  clarity: LR_FN("clarity", "lr-clarity"),
  dehaze: LR_FN("dehaze", "lr-dehaze"),
};

const ALIASES: Record<string, string> = {
  brushsize: "size",
  brushhardness: "hardness",
  viewrotate: "rotate",
  temp: "temperature",
  rotateview: "rotate",
};

export function canonicalFnId(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  const aliased = ALIASES[lower] ?? lower;
  if (PICKER_FNS[aliased]) return aliased;
  return undefined;
}

export function pickerFn(id: string): PickerFn | undefined {
  const canon = canonicalFnId(id);
  return canon ? PICKER_FNS[canon] : undefined;
}

export const PS_FN_IDS = [
  "size",
  "hardness",
  "opacity",
  "flow",
  "zoom",
  "rotate",
  "history",
] as const;

export const LR_FN_IDS = ALL_SLIDER_IDS.slice();

export const DEFAULT_PS_LISTS: Record<string, string[]> = {
  "ps.dial.size": ["size", "hardness", "opacity", "flow"],
  "ps.dial.hardness": ["hardness", "flow", "opacity", "size"],
  "ps.dial.opacity": ["opacity", "flow", "size", "hardness"],
  "ps.dial.flow": ["flow", "opacity", "size", "hardness"],
  "ps.dial.zoom": ["zoom", "rotate", "history"],
  "ps.dial.history": ["history", "zoom", "rotate"],
  "ps.view.rotate": ["rotate", "zoom", "history"],
};

export const DEFAULT_LR_LISTS: string[][] = [
  ["exposure", "contrast", "highlights", "shadows"],
  ["whites", "blacks", "texture", "clarity"],
  ["temperature", "tint", "vibrance", "saturation"],
  ["dehaze", "texture", "clarity", "saturation"],
];

export function nativeFnId(uuid: string): string | undefined {
  const def = actionByUuid(uuid);
  if (!def) {
    const id = actionIdFromUuid(uuid);
    return DEFAULT_PS_LISTS[id]?.[0];
  }
  if (def.dialId === "brushSize") return "size";
  if (def.dialId === "brushHardness") return "hardness";
  if (def.dialId === "opacity") return "opacity";
  if (def.dialId === "flow") return "flow";
  if (def.dialId === "zoom") return "zoom";
  if (def.dialId === "history") return "history";
  if (def.cmd === "ps.view.rotate") return "rotate";
  if (typeof def.slot === "number") {
    return DEFAULT_LR_LISTS[def.slot]?.[0];
  }
  return undefined;
}

export function defaultListForUuid(uuid: string): string[] {
  const id = actionIdFromUuid(uuid);
  if (DEFAULT_PS_LISTS[id]) return DEFAULT_PS_LISTS[id].slice();
  const def = actionByUuid(uuid);
  if (def && typeof def.slot === "number") {
    return (DEFAULT_LR_LISTS[def.slot] ?? DEFAULT_LR_LISTS[0]).slice();
  }
  const native = nativeFnId(uuid);
  return native ? [native] : [];
}

/** Drop unknown ids; if nothing valid remains, use fallback. */
export function parseFunctionList(
  raw: unknown,
  fallback: string[],
): string[] {
  const allowedFallback = fallback
    .map((id) => canonicalFnId(id))
    .filter((id): id is string => !!id);
  let parts: string[] = [];
  if (typeof raw === "string") {
    parts = raw.split(/[,\s]+/);
  } else if (Array.isArray(raw)) {
    parts = raw.map((x) => String(x));
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const id = canonicalFnId(p);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length ? out : allowedFallback;
}

export function functionListFromSettings(
  settings: Record<string, unknown> | undefined,
  uuid: string,
): string[] {
  return parseFunctionList(settings?.functionList, defaultListForUuid(uuid));
}

export function normalizeMenuTimeout(
  raw: unknown,
  fallback = DEFAULT_MENU_TIMEOUT_SEC,
): number {
  const n = typeof raw === "number"
    ? raw
    : typeof raw === "string"
    ? Number(raw)
    : fallback;
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  if (rounded < MIN_MENU_TIMEOUT_SEC) return MIN_MENU_TIMEOUT_SEC;
  if (rounded > MAX_MENU_TIMEOUT_SEC) return MAX_MENU_TIMEOUT_SEC;
  return rounded;
}

export function pickerPersistenceKey(
  app: AppKind,
  uuid: string,
  column: number,
): string {
  const col = Number.isInteger(column) ? column : 0;
  return `${app}:${actionIdFromUuid(uuid)}:${col}`;
}

export function wrapIndex(index: number, n: number): number {
  if (n <= 0) return 0;
  return ((index % n) + n) % n;
}

/** Wrap. Positive ticks move toward later list entries. */
export function scrollHighlight(
  current: number,
  ticks: number,
  n: number,
): number {
  if (n <= 0) return 0;
  const delta = Number.isFinite(ticks) ? Math.trunc(ticks) : 0;
  return wrapIndex(current + delta, n);
}

export type GlyphWindow = {
  left?: string;
  center: string;
  right?: string;
};

/** Three-glyph window centered on highlight; wraps. */
export function glyphWindow(list: string[], highlight: number): GlyphWindow {
  if (list.length === 0) return { center: "" };
  const n = list.length;
  const c = wrapIndex(highlight, n);
  if (n === 1) return { center: list[c] };
  if (n === 2) {
    return { left: list[wrapIndex(c - 1, n)], center: list[c] };
  }
  return {
    left: list[wrapIndex(c - 1, n)],
    center: list[c],
    right: list[wrapIndex(c + 1, n)],
  };
}

export function indexOfSelection(list: string[], selected: string): number {
  const i = list.indexOf(selected);
  return i >= 0 ? i : 0;
}

export function resolveSelection(
  list: string[],
  saved: string | undefined,
  native?: string,
): string {
  if (saved && list.includes(saved)) return saved;
  if (native && list.includes(native)) return native;
  return list[0] ?? "";
}

export type StripStateFile = {
  selections: Record<string, string>;
};

export function emptyStripState(): StripStateFile {
  return { selections: {} };
}

export function stripStatePath(dir = defaultConfigDir()): string {
  return path.join(dir, "strip-state.json");
}

export function loadStripState(dir = defaultConfigDir()): StripStateFile {
  const file = stripStatePath(dir);
  try {
    if (!fs.existsSync(file)) return emptyStripState();
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return normalizeStripState(raw);
  } catch {
    return emptyStripState();
  }
}

export function normalizeStripState(raw: unknown): StripStateFile {
  const out = emptyStripState();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return out;
  }
  const rec = raw as Record<string, unknown>;
  const sel = rec.selections;
  if (typeof sel !== "object" || sel === null || Array.isArray(sel)) {
    return out;
  }
  for (const [k, v] of Object.entries(sel as Record<string, unknown>)) {
    if (typeof k !== "string" || typeof v !== "string") continue;
    const id = canonicalFnId(v);
    if (!id) continue;
    out.selections[k] = id;
  }
  return out;
}

export function saveStripState(
  state: StripStateFile,
  dir = defaultConfigDir(),
): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = stripStatePath(dir);
  fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return file;
}

export type PickerSession = {
  openContext: string | null;
  highlight: number;
  selections: Record<string, string>;
};

export function emptyPickerSession(
  selections: Record<string, string> = {},
): PickerSession {
  return { openContext: null, highlight: 0, selections: { ...selections } };
}

export type SlotInfo = {
  context: string;
  key: string;
  list: string[];
  pickerEnabled: boolean;
};

export type PickerEvent =
  | { type: "tap"; context: string; hold?: boolean }
  | { type: "press"; context: string }
  | { type: "turn"; context: string; ticks: number }
  | { type: "swipe"; direction: "left" | "right" }
  | { type: "timeout" };

export type PickerAction =
  | { kind: "none" }
  | { kind: "open"; context: string }
  | { kind: "close"; reason: "timeout" | "cancel" | "switch" | "pick" }
  | { kind: "pick"; context: string; id: string }
  | { kind: "scroll"; context: string; highlight: number }
  | { kind: "reset"; context: string }
  | { kind: "adjust"; context: string; ticks: number }
  | { kind: "legacy-tap"; context: string }
  | { kind: "legacy-hold"; context: string };

export type PickerResult = {
  session: PickerSession;
  actions: PickerAction[];
};

function slotMap(slots: SlotInfo[]): Map<string, SlotInfo> {
  return new Map(slots.map((s) => [s.context, s]));
}

function selectedId(session: PickerSession, slot: SlotInfo): string {
  return resolveSelection(slot.list, session.selections[slot.key]);
}

function closeMenu(
  session: PickerSession,
  reason: "timeout" | "cancel" | "switch" | "pick",
): PickerAction[] {
  if (!session.openContext) return [];
  session.openContext = null;
  session.highlight = 0;
  return [{ kind: "close", reason }];
}

function openMenu(
  session: PickerSession,
  slot: SlotInfo,
): PickerAction[] {
  const actions: PickerAction[] = [];
  if (session.openContext && session.openContext !== slot.context) {
    actions.push(...closeMenu(session, "switch"));
  }
  session.openContext = slot.context;
  session.highlight = indexOfSelection(slot.list, selectedId(session, slot));
  actions.push({ kind: "open", context: slot.context });
  return actions;
}

function pickHighlight(
  session: PickerSession,
  slot: SlotInfo,
): PickerAction[] {
  const id = slot.list[wrapIndex(session.highlight, slot.list.length)];
  if (!id) return closeMenu(session, "cancel");
  session.selections[slot.key] = id;
  const actions = closeMenu(session, "pick");
  actions.push({ kind: "pick", context: slot.context, id });
  return actions;
}

export function reducePicker(
  prev: PickerSession,
  event: PickerEvent,
  slots: SlotInfo[],
): PickerResult {
  const session: PickerSession = {
    openContext: prev.openContext,
    highlight: prev.highlight,
    selections: { ...prev.selections },
  };
  const byCtx = slotMap(slots);

  switch (event.type) {
    case "tap": {
      const slot = byCtx.get(event.context);
      if (!slot) return { session, actions: [{ kind: "none" }] };
      if (event.hold) {
        if (session.openContext) {
          return { session, actions: closeMenu(session, "cancel") };
        }
        return {
          session,
          actions: [{ kind: "legacy-hold", context: slot.context }],
        };
      }
      if (!slot.pickerEnabled) {
        return {
          session,
          actions: [{ kind: "legacy-tap", context: slot.context }],
        };
      }
      if (session.openContext === slot.context) {
        return { session, actions: pickHighlight(session, slot) };
      }
      return { session, actions: openMenu(session, slot) };
    }
    case "press": {
      const slot = byCtx.get(event.context);
      if (!slot) return { session, actions: [{ kind: "none" }] };
      if (session.openContext === slot.context) {
        return { session, actions: pickHighlight(session, slot) };
      }
      return {
        session,
        actions: [{ kind: "reset", context: slot.context }],
      };
    }
    case "turn": {
      const slot = byCtx.get(event.context);
      if (!slot) return { session, actions: [{ kind: "none" }] };
      if (session.openContext === slot.context) {
        session.highlight = scrollHighlight(
          session.highlight,
          event.ticks,
          slot.list.length,
        );
        return {
          session,
          actions: [{
            kind: "scroll",
            context: slot.context,
            highlight: session.highlight,
          }],
        };
      }
      return {
        session,
        actions: [{
          kind: "adjust",
          context: slot.context,
          ticks: event.ticks,
        }],
      };
    }
    case "swipe": {
      if (!session.openContext) {
        return { session, actions: [{ kind: "none" }] };
      }
      const slot = byCtx.get(session.openContext);
      if (!slot) {
        return { session, actions: closeMenu(session, "cancel") };
      }
      const ticks = event.direction === "left" ? -1 : 1;
      session.highlight = scrollHighlight(
        session.highlight,
        ticks,
        slot.list.length,
      );
      return {
        session,
        actions: [{
          kind: "scroll",
          context: slot.context,
          highlight: session.highlight,
        }],
      };
    }
    case "timeout": {
      if (!session.openContext) return { session, actions: [{ kind: "none" }] };
      return { session, actions: closeMenu(session, "timeout") };
    }
    default:
      return { session, actions: [{ kind: "none" }] };
  }
}

export function dotsDataUrl(
  count: number,
  highlight: number,
  accent: [number, number, number] = [49, 168, 255],
): string {
  const n = Math.max(0, Math.min(16, Math.floor(count)));
  const w = 100;
  const h = 12;
  const rgba = new Uint8Array(w * h * 4);
  // transparent background
  if (n <= 0) {
    return `data:image/png;base64,${encodePng(w, h, rgba).toString("base64")}`;
  }
  const hi = wrapIndex(highlight, n);
  const gap = w / (n + 1);
  const r = 3;
  for (let i = 0; i < n; i++) {
    const cx = Math.round(gap * (i + 1));
    const cy = Math.round(h / 2);
    const filled = i === hi;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 > r * r + 1) continue;
        const o = (y * w + x) * 4;
        if (filled || d2 >= (r - 1) * (r - 1)) {
          rgba[o] = filled ? accent[0] : 200;
          rgba[o + 1] = filled ? accent[1] : 200;
          rgba[o + 2] = filled ? accent[2] : 200;
          rgba[o + 3] = 255;
        }
      }
    }
  }
  return `data:image/png;base64,${encodePng(w, h, rgba).toString("base64")}`;
}

export function menuFeedbackPayload(
  list: string[],
  highlight: number,
  app: AppKind,
  appearance?: StripAppearance,
): Record<string, unknown> {
  const win = glyphWindow(list, highlight);
  const iconOf = (id: string | undefined) => {
    if (!id) return "";
    return pickerFn(id)?.icon ?? "";
  };
  const payload: Record<string, unknown> = {
    center: iconOf(win.center),
    dots: dotsDataUrl(
      list.length,
      highlight,
      app === "lightroom-classic" ? [127, 200, 255] : [49, 168, 255],
    ),
  };
  payload.left = iconOf(win.left);
  payload.right = iconOf(win.right);
  if (appearance) Object.assign(payload, backgroundFeedback(appearance));
  return payload;
}

export function encoderPickerSettings(
  uuid: string,
): {
  functionList: string;
  tapAction: "picker";
  menuTimeout: number;
} {
  return {
    functionList: defaultListForUuid(uuid).join(","),
    tapAction: "picker",
    menuTimeout: DEFAULT_MENU_TIMEOUT_SEC,
  };
}
