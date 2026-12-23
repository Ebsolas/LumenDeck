import {
  applyDelta,
  applySet,
  KNOB_PAGES,
  pageIndexWrap,
  paramForSlot,
  psDialById,
  type RangeSpec,
  sliderById,
} from "./clamp.ts";
import { BLEND_MODES, PS_TOOLS } from "./catalog.ts";

export type PsState = {
  tool: string;
  brushSize: number;
  brushHardness: number;
  opacity: number;
  flow: number;
  zoom: number;
  historyIndex: number;
  layerName: string;
  blendMode: string;
  viewRotation: number;
};

export type LrFlag = "pick" | "reject" | "unflag";

export type LrState = {
  page: number;
  values: Record<string, number>;
  rating: number;
  flag: LrFlag;
  module: "library" | "develop";
  crop: boolean;
  beforeAfter: boolean;
  photoIndex: number;
  lastPreset: string;
};

export function defaultPsState(): PsState {
  return {
    tool: "brush",
    brushSize: 20,
    brushHardness: 100,
    opacity: 100,
    flow: 100,
    zoom: 100,
    historyIndex: 0,
    layerName: "Background",
    blendMode: "normal",
    viewRotation: 0,
  };
}

export function defaultLrState(): LrState {
  const values: Record<string, number> = {};
  for (const [id, spec] of Object.entries(yieldSliders())) {
    values[id] = spec.reset;
  }
  return {
    page: 0,
    values,
    rating: 0,
    flag: "unflag",
    module: "develop",
    crop: false,
    beforeAfter: false,
    photoIndex: 0,
    lastPreset: "",
  };
}

function yieldSliders(): Record<string, RangeSpec> {
  return {
    exposure: sliderById("exposure"),
    contrast: sliderById("contrast"),
    highlights: sliderById("highlights"),
    shadows: sliderById("shadows"),
    whites: sliderById("whites"),
    blacks: sliderById("blacks"),
    temperature: sliderById("temperature"),
    tint: sliderById("tint"),
    vibrance: sliderById("vibrance"),
    saturation: sliderById("saturation"),
    texture: sliderById("texture"),
    clarity: sliderById("clarity"),
    dehaze: sliderById("dehaze"),
  };
}

export type CmdResult = { ok: true; data: Record<string, unknown> } | {
  ok: false;
  error: string;
};

export function dispatchPhotoshop(
  state: PsState,
  cmd: string,
  params: Record<string, unknown>,
): CmdResult {
  const ticks = num(params.ticks, 0);
  try {
    switch (cmd) {
      case "ps.undo":
        state.historyIndex -= 1;
        return ok(state);
      case "ps.redo":
        state.historyIndex += 1;
        return ok(state);
      case "ps.history.step":
        state.historyIndex = applyDelta(
          psDialById("history"),
          state.historyIndex,
          ticks,
        );
        return ok(state);
      case "ps.tool.set": {
        const tool = String(params.tool ?? "");
        if (!PS_TOOLS[tool]) return fail(`unknown tool: ${tool}`);
        state.tool = tool;
        return ok(state);
      }
      case "ps.brush.size.adjust":
        state.brushSize = applyDelta(
          psDialById("brushSize"),
          state.brushSize,
          ticks,
        );
        return ok(state);
      case "ps.brush.size.set":
        state.brushSize = applySet(
          psDialById("brushSize"),
          num(params.value, state.brushSize),
        );
        return ok(state);
      case "ps.brush.hardness.adjust":
        state.brushHardness = applyDelta(
          psDialById("brushHardness"),
          state.brushHardness,
          ticks,
        );
        return ok(state);
      case "ps.brush.hardness.set":
        state.brushHardness = applySet(
          psDialById("brushHardness"),
          num(params.value, state.brushHardness),
        );
        return ok(state);
      case "ps.brush.opacity.adjust":
        state.opacity = applyDelta(psDialById("opacity"), state.opacity, ticks);
        return ok(state);
      case "ps.brush.opacity.set":
        state.opacity = applySet(
          psDialById("opacity"),
          num(params.value, state.opacity),
        );
        return ok(state);
      case "ps.brush.flow.adjust":
        state.flow = applyDelta(psDialById("flow"), state.flow, ticks);
        return ok(state);
      case "ps.brush.flow.set":
        state.flow = applySet(
          psDialById("flow"),
          num(params.value, state.flow),
        );
        return ok(state);
      case "ps.zoom.adjust":
        state.zoom = applyDelta(psDialById("zoom"), state.zoom, ticks);
        return ok(state);
      case "ps.zoom.set":
        state.zoom = applySet(
          psDialById("zoom"),
          num(params.value, state.zoom),
        );
        return ok(state);
      case "ps.layer.new":
        state.layerName = "Layer 1";
        return ok(state);
      case "ps.layer.duplicate":
        state.layerName = `${state.layerName} copy`;
        return ok(state);
      case "ps.layer.mergeDown":
      case "ps.layer.mergeVisible":
        state.layerName = "Merged";
        return ok(state);
      case "ps.layer.addMask":
        return ok({ ...snapshotPs(state), mask: "added" });
      case "ps.layer.invertMask":
        return ok({ ...snapshotPs(state), mask: "inverted" });
      case "ps.adjustment.add": {
        const kind = String(params.kind ?? "");
        if (!["curves", "levels", "hueSaturation"].includes(kind)) {
          return fail(`unknown adjustment: ${kind}`);
        }
        state.layerName = kind;
        return ok(state);
      }
      case "ps.blendMode.cycle": {
        const delta = num(params.delta, ticks || 1);
        const i = BLEND_MODES.indexOf(
          state.blendMode as typeof BLEND_MODES[number],
        );
        const idx = ((i < 0 ? 0 : i) + delta) % BLEND_MODES.length;
        state.blendMode =
          BLEND_MODES[(idx + BLEND_MODES.length) % BLEND_MODES.length];
        return ok(state);
      }
      case "ps.canvas.flip": {
        const axis = String(params.axis ?? "");
        if (axis !== "horizontal" && axis !== "vertical") {
          return fail("axis must be horizontal|vertical");
        }
        return ok({ ...snapshotPs(state), flipped: axis });
      }
      case "ps.view.rotate": {
        const spec = psDialById("viewRotate");
        if (params.value !== undefined) {
          state.viewRotation = applySet(spec, num(params.value, spec.reset));
        } else {
          const delta = num(params.delta, ticks || spec.step);
          state.viewRotation = applySet(spec, state.viewRotation + delta);
        }
        return ok(state);
      }
      case "ps.action.run": {
        const name = String(params.name ?? "");
        const set = String(params.set ?? "");
        if (!name) return fail("action name required");
        return ok({ ...snapshotPs(state), ranAction: name, ranSet: set });
      }
      default:
        return fail(`unknown photoshop command: ${cmd}`);
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

export function dispatchLightroom(
  state: LrState,
  cmd: string,
  params: Record<string, unknown>,
): CmdResult {
  const ticks = num(params.ticks, 0);
  try {
    switch (cmd) {
      case "lr.slider.adjust": {
        const param = resolveLrParam(state, params);
        const spec = sliderById(param);
        state.values[param] = applyDelta(
          spec,
          state.values[param] ?? spec.reset,
          ticks,
        );
        return okLr(state);
      }
      case "lr.slider.set": {
        const param = resolveLrParam(state, params);
        const spec = sliderById(param);
        state.values[param] = applySet(
          spec,
          num(params.value, state.values[param] ?? spec.reset),
        );
        return okLr(state);
      }
      case "lr.slider.reset": {
        const param = resolveLrParam(state, params);
        const spec = sliderById(param);
        state.values[param] = spec.reset;
        return okLr(state);
      }
      case "lr.page.cycle":
        state.page = pageIndexWrap(state.page + num(params.delta, 1));
        return okLr(state);
      case "lr.page.set":
        state.page = pageIndexWrap(num(params.page, 0));
        return okLr(state);
      case "lr.rating.set": {
        const stars = num(params.stars, 0);
        if (stars < 0 || stars > 5 || !Number.isInteger(stars)) {
          return fail("stars must be 0-5");
        }
        state.rating = stars;
        return okLr(state);
      }
      case "lr.flag.set": {
        const flag = String(params.flag ?? "");
        if (flag !== "pick" && flag !== "reject" && flag !== "unflag") {
          return fail("bad flag");
        }
        state.flag = flag;
        return okLr(state);
      }
      case "lr.photo.next":
        state.photoIndex += 1;
        return okLr(state);
      case "lr.photo.previous":
        state.photoIndex -= 1;
        return okLr(state);
      case "lr.settings.copy":
        return ok({ ...snapshotLr(state), copied: true });
      case "lr.settings.paste":
        return ok({ ...snapshotLr(state), pasted: true });
      case "lr.beforeAfter.toggle":
        state.beforeAfter = !state.beforeAfter;
        return okLr(state);
      case "lr.autoTone":
        // Real Lightroom reads sliders back after AutoTone. This host
        // dispatcher has no develop module, so leave current values.
        return okLr(state);
      case "lr.reset":
        for (const [id, spec] of Object.entries(yieldSliders())) {
          state.values[id] = spec.reset;
        }
        return okLr(state);
      case "lr.crop.toggle":
        state.crop = !state.crop;
        return okLr(state);
      case "lr.preset.apply": {
        const name = String(params.name ?? "");
        if (!name) return fail("preset name required");
        state.lastPreset = name;
        return okLr(state);
      }
      case "lr.module.set": {
        const module = String(params.module ?? "");
        if (module !== "library" && module !== "develop") {
          return fail("module must be library|develop");
        }
        state.module = module;
        return okLr(state);
      }
      default:
        return fail(`unknown lightroom command: ${cmd}`);
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

function resolveLrParam(
  state: LrState,
  params: Record<string, unknown>,
): string {
  if (typeof params.param === "string" && params.param.length) {
    return params.param;
  }
  if (typeof params.slot === "number") {
    return paramForSlot(state.page, params.slot);
  }
  throw new Error("param or slot required");
}

function num(v: unknown, d: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.length) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return d;
}

function snapshotPs(state: PsState): Record<string, unknown> {
  return { ...state };
}

function snapshotLr(state: LrState): Record<string, unknown> {
  const page = KNOB_PAGES[state.page];
  const slots = page.slots.map((id) => ({
    id,
    label: sliderById(id).label,
    value: state.values[id],
    lrParam: sliderById(id).lrParam,
  }));
  return {
    ...state,
    pageId: page.id,
    pageLabel: page.label,
    slots,
  };
}

function ok(state: PsState | Record<string, unknown>): CmdResult {
  const data =
    typeof (state as PsState).brushSize === "number" && "tool" in state
      ? snapshotPs(state as PsState)
      : state as Record<string, unknown>;
  return { ok: true, data };
}

function okLr(state: LrState): CmdResult {
  return { ok: true, data: snapshotLr(state) };
}

function fail(error: string): CmdResult {
  return { ok: false, error };
}

export { snapshotLr, snapshotPs };
