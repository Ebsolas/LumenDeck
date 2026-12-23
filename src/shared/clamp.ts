import slidersJson from "../../data/sliders.json" with { type: "json" };
import psDialsJson from "../../data/ps-dials.json" with { type: "json" };
import knobPagesJson from "../../data/knob-pages.json" with { type: "json" };

export type RangeSpec = {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  reset: number;
  decimals: number;
  lrParam?: string;
};

export type KnobPage = {
  id: string;
  label: string;
  slots: string[];
};

export const SLIDERS: Record<string, RangeSpec> = slidersJson as Record<
  string,
  RangeSpec
>;
export const PS_DIALS: Record<string, RangeSpec> = psDialsJson as Record<
  string,
  RangeSpec
>;
export const KNOB_PAGES: KnobPage[] = knobPagesJson.pages as KnobPage[];

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** Map a spec value onto 0–100 for encoder bar layouts. */
export function percentOf(spec: RangeSpec, value: number): number {
  const v = Number.isFinite(value) ? value : spec.reset;
  const span = spec.max - spec.min;
  if (span === 0) return 0;
  const p = ((v - spec.min) / span) * 100;
  return Math.round(clamp(p, 0, 100));
}

export function roundTo(value: number, decimals: number): number {
  if (decimals <= 0) return Math.round(value);
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export function applyDelta(
  spec: RangeSpec,
  current: number,
  ticks: number,
): number {
  const next = current + ticks * spec.step;
  return roundTo(clamp(next, spec.min, spec.max), spec.decimals);
}

export function applySet(spec: RangeSpec, value: number): number {
  return roundTo(clamp(value, spec.min, spec.max), spec.decimals);
}

export function formatValue(spec: RangeSpec, value: number): string {
  const n = roundTo(value, spec.decimals);
  if (spec.decimals <= 0) return String(n);
  const s = n.toFixed(spec.decimals);
  if (n > 0 && spec.id === "exposure") return `+${s}`;
  return s;
}

export function sliderById(id: string): RangeSpec {
  const spec = SLIDERS[id];
  if (!spec) throw new Error(`unknown slider: ${id}`);
  return spec;
}

export function psDialById(id: string): RangeSpec {
  const spec = PS_DIALS[id];
  if (!spec) throw new Error(`unknown photoshop dial: ${id}`);
  return spec;
}

export function pageIndexWrap(index: number): number {
  const n = KNOB_PAGES.length;
  return ((index % n) + n) % n;
}

export function slotsForPage(pageIndex: number): string[] {
  return KNOB_PAGES[pageIndexWrap(pageIndex)].slots.slice();
}

export function paramForSlot(pageIndex: number, slot: number): string {
  const slots = slotsForPage(pageIndex);
  if (slot < 0 || slot >= slots.length) {
    throw new Error(`slot out of range: ${slot}`);
  }
  return slots[slot];
}

export const ALL_SLIDER_IDS: string[] = Object.keys(SLIDERS);
export const ALL_PS_DIAL_IDS: string[] = Object.keys(PS_DIALS);
