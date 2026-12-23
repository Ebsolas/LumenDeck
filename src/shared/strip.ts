import { encodePng } from "./png.ts";

export const STRIP_LAYOUT_IDS = ["classic", "bar", "icon"] as const;
export type StripLayoutId = typeof STRIP_LAYOUT_IDS[number];

export const PRESS_ACTIONS = ["reset", "none"] as const;
export type PressAction = typeof PRESS_ACTIONS[number];

export const DEFAULT_STRIP_LAYOUT: StripLayoutId = "classic";
export const DEFAULT_PRESS_ACTION: PressAction = "reset";

const LAYOUT_PATHS: Record<StripLayoutId, string> = {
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
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  payload.title = appearance.textColor
    ? { value: title, color: appearance.textColor }
    : title;
  if (appearance.layout !== "icon") {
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
  if (appearance.backgroundImage) {
    payload.background = appearance.backgroundImage;
  } else if (appearance.backgroundColor) {
    const url = solidColorDataUrl(appearance.backgroundColor);
    if (url) payload.background = url;
  }
  return payload;
}
