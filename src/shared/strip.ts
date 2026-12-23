import { encodePng } from "./png.ts";

export const STRIP_LAYOUT_IDS = ["picker", "classic", "bar", "icon"] as const;
export type StripLayoutId = typeof STRIP_LAYOUT_IDS[number];

export const PRESS_ACTIONS = ["reset", "none"] as const;
export type PressAction = typeof PRESS_ACTIONS[number];

export const TAP_ACTIONS = ["picker", "reset", "toggle", "none"] as const;
export type TapAction = typeof TAP_ACTIONS[number];

export const LONG_PRESS_ACTIONS = [
  "page.cycle",
  "reset",
  "toggle",
  "none",
] as const;
export type LongPressAction = typeof LONG_PRESS_ACTIONS[number];

export const SWIPE_ACTIONS = [
  "page.prev",
  "page.next",
  "none",
  "ps.undo",
  "ps.redo",
  "lr.photo.prev",
  "lr.photo.next",
] as const;
export type SwipeAction = typeof SWIPE_ACTIONS[number];

export type EncoderStripSettings = {
  tapAction: TapAction;
  longPressAction: LongPressAction;
  swipeLeftAction: SwipeAction;
  swipeRightAction: SwipeAction;
};

/** Photoshop pages: swipe = undo/redo, tap = function picker, long-press = toggle. */
export const PS_ENCODER_STRIP: EncoderStripSettings = {
  tapAction: "picker",
  longPressAction: "toggle",
  swipeLeftAction: "ps.undo",
  swipeRightAction: "ps.redo",
};

/** Lightroom pages: swipe = prev/next photo, tap = function picker, long-press = knob page. */
export const LR_ENCODER_STRIP: EncoderStripSettings = {
  tapAction: "picker",
  longPressAction: "page.cycle",
  swipeLeftAction: "lr.photo.prev",
  swipeRightAction: "lr.photo.next",
};

export function swipeActionLabel(action: SwipeAction): string {
  switch (action) {
    case "page.prev":
      return "Page −";
    case "page.next":
      return "Page +";
    case "ps.undo":
      return "Undo";
    case "ps.redo":
      return "Redo";
    case "lr.photo.prev":
      return "Prev";
    case "lr.photo.next":
      return "Next";
    default:
      return "";
  }
}

export const DEFAULT_STRIP_LAYOUT: StripLayoutId = "picker";
export const DEFAULT_PRESS_ACTION: PressAction = "reset";
export const DEFAULT_TAP_ACTION: TapAction = "picker";
export const DEFAULT_LONG_PRESS_ACTION: LongPressAction = "page.cycle";
export const DEFAULT_SWIPE_LEFT: SwipeAction = "page.prev";
export const DEFAULT_SWIPE_RIGHT: SwipeAction = "page.next";
export const DEFAULT_STRIP_SWIPE_PORT = 19844;

const LAYOUT_PATHS: Record<StripLayoutId, string> = {
  picker: "layouts/picker.json",
  classic: "layouts/classic.json",
  bar: "layouts/bar.json",
  icon: "layouts/icon.json",
};

export function normalizeStripLayout(
  raw: unknown,
  fallback: StripLayoutId = DEFAULT_STRIP_LAYOUT,
): StripLayoutId {
  if (
    typeof raw === "string" &&
    (STRIP_LAYOUT_IDS as readonly string[]).includes(raw)
  ) {
    return raw as StripLayoutId;
  }
  return fallback;
}

export function stripLayoutPath(id: StripLayoutId): string {
  return LAYOUT_PATHS[id];
}

export function normalizePressAction(
  raw: unknown,
  fallback: PressAction = DEFAULT_PRESS_ACTION,
): PressAction {
  if (raw === "reset" || raw === "none") return raw;
  return fallback;
}

export function normalizeTapAction(
  raw: unknown,
  fallback: TapAction = DEFAULT_TAP_ACTION,
): TapAction {
  if (
    raw === "picker" || raw === "reset" || raw === "toggle" || raw === "none"
  ) {
    return raw;
  }
  return fallback;
}

/** Prefer tapAction; fall back to legacy pressAction (reset|none). */
export function tapActionFromSettings(
  settings: Record<string, unknown> | undefined,
): TapAction {
  const s = settings ?? {};
  if (
    s.tapAction === "picker" || s.tapAction === "reset" ||
    s.tapAction === "toggle" || s.tapAction === "none"
  ) {
    return s.tapAction;
  }
  if (s.pressAction === "none") return "none";
  if (s.pressAction === "reset") return "reset";
  return DEFAULT_TAP_ACTION;
}

export function normalizeLongPressAction(
  raw: unknown,
  fallback: LongPressAction = DEFAULT_LONG_PRESS_ACTION,
): LongPressAction {
  if (
    raw === "page.cycle" || raw === "reset" || raw === "toggle" ||
    raw === "none"
  ) {
    return raw;
  }
  return fallback;
}

export function normalizeSwipeAction(
  raw: unknown,
  fallback: SwipeAction,
): SwipeAction {
  if ((SWIPE_ACTIONS as readonly string[]).includes(String(raw))) {
    return raw as SwipeAction;
  }
  return fallback;
}

export function swipeActionFromSettings(
  settings: Record<string, unknown> | undefined,
  direction: "left" | "right",
  fallback: SwipeAction,
): SwipeAction {
  const s = settings ?? {};
  const raw = direction === "left" ? s.swipeLeftAction : s.swipeRightAction;
  return normalizeSwipeAction(raw, fallback);
}

export function swipeDelta(action: SwipeAction): number {
  if (action === "page.prev") return -1;
  if (action === "page.next") return 1;
  return 0;
}

export function parseSwipeDatagram(
  raw: string,
): { direction: "left" | "right"; device?: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (obj.v !== 1 || obj.type !== "swipe") return null;
  if (obj.src !== undefined && obj.src !== "opendeck-akp05") return null;
  if (obj.direction !== "left" && obj.direction !== "right") return null;
  const device = typeof obj.device === "string" ? obj.device : undefined;
  return { direction: obj.direction, device };
}

/** Accept #RGB, #RRGGBB, or #RRGGBBAA (alpha dropped). Empty / invalid → fallback. */
export function normalizeHexColor(raw: unknown, fallback = ""): string {
  if (typeof raw !== "string") return fallback;
  const s = raw.trim();
  if (s === "") return fallback;
  const hex3 = /^#?([0-9a-fA-F]{3})$/.exec(s);
  if (hex3) {
    const h = hex3[1];
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase();
  }
  const hex6 = /^#?([0-9a-fA-F]{6})$/.exec(s);
  if (hex6) return `#${hex6[1].toLowerCase()}`;
  const hex8 = /^#?([0-9a-fA-F]{8})$/.exec(s);
  if (hex8) return `#${hex8[1].slice(0, 6).toLowerCase()}`;
  return fallback;
}

export function normalizeBackgroundImage(raw: unknown, fallback = ""): string {
  if (typeof raw !== "string") return fallback;
  const s = raw.trim();
  if (s === "") return fallback;
  if (s.length > 2048) return fallback;
  if (/[\r\n]/.test(s)) return fallback;
  return s;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const n = normalizeHexColor(hex, "");
  if (!n) return null;
  const r = parseInt(n.slice(1, 3), 16);
  const g = parseInt(n.slice(3, 5), 16);
  const b = parseInt(n.slice(5, 7), 16);
  return [r, g, b];
}

export function solidColorDataUrl(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return "";
  const rgba = new Uint8Array([rgb[0], rgb[1], rgb[2], 255]);
  const png = encodePng(1, 1, rgba);
  return `data:image/png;base64,${png.toString("base64")}`;
}

export type StripAppearance = {
  layout: StripLayoutId;
  textColor: string;
  barFillColor: string;
  barBackgroundColor: string;
  backgroundColor: string;
  backgroundImage: string;
};

export function encoderFeedbackPayload(
  appearance: StripAppearance,
  title: string,
  value: string,
  percent: number | undefined,
  icon?: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  // icon layout is glyph-only: omit title/value so a 1 s flash cannot stack text
  // on the pixmap. classic/bar are text-only (no icon item in the layout JSON).
  // picker is glyph + live value, never a function-name title.
  if (appearance.layout === "picker") {
    payload.value = appearance.textColor
      ? { value: value, color: appearance.textColor }
      : value;
    if (icon) payload.icon = icon;
  } else if (appearance.layout !== "icon") {
    payload.title = appearance.textColor
      ? { value: title, color: appearance.textColor }
      : title;
    payload.value = appearance.textColor
      ? { value: value, color: appearance.textColor }
      : value;
  }
  if (
    appearance.layout === "bar" &&
    typeof percent === "number" &&
    Number.isFinite(percent)
  ) {
    const p = Math.round(Math.min(100, Math.max(0, percent)));
    if (appearance.barFillColor || appearance.barBackgroundColor) {
      const indicator: Record<string, unknown> = { value: p };
      if (appearance.barFillColor) {
        indicator.bar_fill_c = appearance.barFillColor;
      }
      if (appearance.barBackgroundColor) {
        indicator.bar_bg_c = appearance.barBackgroundColor;
      }
      payload.indicator = indicator;
    } else {
      payload.indicator = p;
    }
  }
  Object.assign(payload, backgroundFeedback(appearance));
  return payload;
}

export function backgroundFeedback(
  appearance: Pick<StripAppearance, "backgroundColor" | "backgroundImage">,
): Record<string, unknown> {
  if (appearance.backgroundImage) {
    return { background: appearance.backgroundImage };
  }
  if (appearance.backgroundColor) {
    const url = solidColorDataUrl(appearance.backgroundColor);
    if (url) return { background: url };
  }
  return {};
}

/** Per-encoder colour/image override; empty fields keep the global appearance. */
export function appearanceFromSettings(
  global: StripAppearance,
  settings?: Record<string, unknown>,
): StripAppearance {
  const s = settings ?? {};
  const color = typeof s.stripBackgroundColor === "string"
    ? normalizeHexColor(s.stripBackgroundColor, "")
    : "";
  const image = typeof s.stripBackgroundImage === "string"
    ? normalizeBackgroundImage(s.stripBackgroundImage, "")
    : "";
  return {
    ...global,
    backgroundColor: color || global.backgroundColor,
    backgroundImage: image || global.backgroundImage,
  };
}
