import { normalizeHexColor } from "./strip.ts";

export const DEFAULT_KNOB_LED_PORT = 19845;

export type Rgb = [number, number, number];

export type KnobLedApp = "photoshop" | "lightroom-classic" | "none";

export type LumenLedFields = {
  knobLedEnabled: boolean;
  knobLedOff: boolean;
  knobLedBrightness: number;
  knobLedColors: [string, string, string, string];
  knobLedColorsPhotoshop: [string, string, string, string];
  knobLedColorsLightroom: [string, string, string, string];
  knobLedPort: number;
};

export function emptyLedFields(): LumenLedFields {
  return {
    knobLedEnabled: false,
    knobLedOff: false,
    knobLedBrightness: 100,
    knobLedColors: ["", "", "", ""],
    knobLedColorsPhotoshop: ["", "", "", ""],
    knobLedColorsLightroom: ["", "", "", ""],
    knobLedPort: DEFAULT_KNOB_LED_PORT,
  };
}

export function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function clampBrightness(n: number): number {
  if (!Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function hexToRgb(hex: string): Rgb | null {
  const n = normalizeHexColor(hex, "");
  if (!n || n.length !== 7) return null;
  return [
    Number.parseInt(n.slice(1, 3), 16),
    Number.parseInt(n.slice(3, 5), 16),
    Number.parseInt(n.slice(5, 7), 16),
  ];
}

export function rgbToHex(rgb: Rgb): string {
  return `#${
    rgb.map((c) => clampByte(c).toString(16).padStart(2, "0")).join("")
  }`;
}

function fourColors(raw: unknown): [string, string, string, string] {
  const src = Array.isArray(raw) ? raw : [];
  const out: [string, string, string, string] = ["", "", "", ""];
  for (let i = 0; i < 4; i++) {
    out[i] = normalizeHexColor(src[i], "");
  }
  return out;
}

function portOf(raw: unknown, fallback: number): number {
  const n = typeof raw === "number"
    ? raw
    : typeof raw === "string"
    ? Number(raw)
    : fallback;
  if (!Number.isInteger(n) || n < 0 || n > 65535) return fallback;
  return n;
}

export function normalizeLedFields(
  raw: Partial<LumenLedFields> | Record<string, unknown>,
): LumenLedFields {
  const base = emptyLedFields();
  return {
    knobLedEnabled: raw.knobLedEnabled === true,
    knobLedOff: raw.knobLedOff === true,
    knobLedBrightness: clampBrightness(
      typeof raw.knobLedBrightness === "number"
        ? raw.knobLedBrightness
        : typeof raw.knobLedBrightness === "string"
        ? Number(raw.knobLedBrightness)
        : base.knobLedBrightness,
    ),
    knobLedColors: fourColors(raw.knobLedColors),
    knobLedColorsPhotoshop: fourColors(raw.knobLedColorsPhotoshop),
    knobLedColorsLightroom: fourColors(raw.knobLedColorsLightroom),
    knobLedPort: portOf(raw.knobLedPort, base.knobLedPort),
  };
}

function slotRgb(hex: string, fallback: Rgb): Rgb {
  return hexToRgb(hex) ?? fallback;
}

export function resolveLedColors(
  led: LumenLedFields,
  app: KnobLedApp,
): Rgb[] {
  const defaults: Rgb[] = led.knobLedColors.map((hex) =>
    slotRgb(hex, [255, 255, 255])
  );
  const override = app === "photoshop"
    ? led.knobLedColorsPhotoshop
    : app === "lightroom-classic"
    ? led.knobLedColorsLightroom
    : ["", "", "", ""] as [string, string, string, string];
  return defaults.map((d, i) => slotRgb(override[i] ?? "", d));
}

export type LiveLedState = {
  brightness: number;
  colors: Rgb[];
};

export function buildLedDatagram(
  led: LumenLedFields,
  app: KnobLedApp,
): string | null {
  if (!led.knobLedEnabled) return null;
  if (!led.knobLedPort) return null;
  if (led.knobLedOff) {
    return JSON.stringify({
      v: 1,
      src: "lumendeck",
      type: "leds",
      off: true,
    });
  }
  const colors = resolveLedColors(led, app);
  return JSON.stringify({
    v: 1,
    src: "lumendeck",
    type: "leds",
    brightness: clampBrightness(led.knobLedBrightness),
    colors,
  });
}

function asRgb(value: unknown): Rgb | null {
  if (typeof value === "string") return hexToRgb(value);
  if (!Array.isArray(value) || value.length < 3) return null;
  return [
    clampByte(Number(value[0])),
    clampByte(Number(value[1])),
    clampByte(Number(value[2])),
  ];
}

/** Parse a LumenDeck → akp05 LED datagram. Invalid input yields null. */
export function parseLedDatagram(text: string): LiveLedState | null {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (obj.v !== 1) return null;
  if (obj.type !== "leds") return null;
  if (obj.src !== undefined && obj.src !== "lumendeck") return null;
  if (obj.off === true) {
    return {
      brightness: 0,
      colors: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
    };
  }
  const colorsRaw = Array.isArray(obj.colors) ? obj.colors : [];
  const colors: Rgb[] = [];
  for (let i = 0; i < 4; i++) {
    const parsed = asRgb(colorsRaw[i]);
    const prev = colors[i - 1] ?? [255, 255, 255];
    colors.push(parsed ?? prev);
  }
  const brightness = clampBrightness(Number(obj.brightness ?? 100));
  return { brightness, colors };
}
