export const PLUGIN_UUID = "com.lumendeck.adobe.sdPlugin";
export const ACTION_PREFIX = "com.lumendeck.adobe";

/** OpenDeck reconstructs relative profile images against %APPDATA%/opendeck. */
export const PROFILE_IMAGE_PREFIX = `plugins/${PLUGIN_UUID}`;

export function profileImage(icon: string): string {
  return `${PROFILE_IMAGE_PREFIX}/${icon}.png`;
}

/**
 * One-word OpenDeck titles kept on keys whose glyphs are ambiguous.
 * Other keys ship with show=false and an empty title.
 */
export const KEY_OPENDECK_TITLES: Record<string, string> = {
  "ps.adjust.curves": "Curves",
  "ps.adjust.levels": "Levels",
  "ps.adjust.hue": "Hue",
  "ps.layer.mergeDown": "Down",
  "ps.layer.mergeVisible": "Visible",
  "ps.blend.cycle": "Blend",
  "ps.action.run": "Action",
};

export function actionIdFromUuid(uuid: string): string {
  const prefix = `${ACTION_PREFIX}.`;
  return uuid.startsWith(prefix) ? uuid.slice(prefix.length) : uuid;
}

export function staticKeyTitle(uuid: string): string {
  return KEY_OPENDECK_TITLES[actionIdFromUuid(uuid)] ?? "";
}

export function keyKeepsTitle(uuid: string): boolean {
  const id = actionIdFromUuid(uuid);
  if (KEY_OPENDECK_TITLES[id]) return true;
  if (id === "lr.page.cycle") return true;
  if (id.startsWith("ps.tool.")) return true;
  return false;
}

export type AppKind = "photoshop" | "lightroom-classic";
export type ControllerKind = "Keypad" | "Encoder";

export type ActionDef = {
  uuid: string;
  name: string;
  tooltip: string;
  controllers: ControllerKind[];
  app: AppKind;
  icon: string;
  /** Command sent on key press / dial rotate. */
  cmd: string;
  /** For dials, the clamp spec id (ps dial or lr slider). */
  dialId?: string;
  /** Encoder slot 0-3 for page-relative Lightroom knobs. */
  slot?: number;
  /** Photoshop tool id for tool keys. */
  tool?: string;
  /** Needs PI fields. */
  settings?: "ps-action" | "lr-preset" | "command";
  category: string;
};

export const PS_TOOLS: Record<string, string> = {
  brush: "paintbrushTool",
  eraser: "eraserTool",
  cloneStamp: "cloneStampTool",
  healingBrush: "healingBrushTool",
  lasso: "lassoTool",
  move: "moveTool",
  crop: "cropTool",
};

export const BLEND_MODES = [
  "normal",
  "dissolve",
  "darken",
  "multiply",
  "colorBurn",
  "linearBurn",
  "darkerColor",
  "lighten",
  "screen",
  "colorDodge",
  "linearDodge",
  "lighterColor",
  "overlay",
  "softLight",
  "hardLight",
  "vividLight",
  "linearLight",
  "pinLight",
  "hardMix",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

function a(
  id: string,
  name: string,
  app: AppKind,
  controllers: ControllerKind[],
  cmd: string,
  extra: Partial<ActionDef> = {},
): ActionDef {
  return {
    uuid: `${ACTION_PREFIX}.${id}`,
    name,
    tooltip: extra.tooltip ?? name,
    controllers,
    app,
    icon: extra.icon ?? `icons/${id}`,
    cmd,
    category: extra.category ??
      (app === "photoshop" ? "LumenDeck Photoshop" : "LumenDeck Lightroom"),
    ...extra,
  };
}

export const ACTIONS: ActionDef[] = [
  // Photoshop keys
  a("ps.undo", "Undo", "photoshop", ["Keypad"], "ps.undo", {
    icon: "icons/ps-undo",
  }),
  a("ps.redo", "Redo", "photoshop", ["Keypad"], "ps.redo", {
    icon: "icons/ps-redo",
  }),
  a("ps.tool.brush", "Brush", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "brush",
    icon: "icons/ps-brush",
  }),
  a("ps.tool.eraser", "Eraser", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "eraser",
    icon: "icons/ps-eraser",
  }),
  a("ps.tool.clone", "Clone Stamp", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "cloneStamp",
    icon: "icons/ps-clone",
  }),
  a("ps.tool.heal", "Healing Brush", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "healingBrush",
    icon: "icons/ps-heal",
  }),
  a("ps.tool.lasso", "Lasso", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "lasso",
    icon: "icons/ps-lasso",
  }),
  a("ps.tool.move", "Move", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "move",
    icon: "icons/ps-move",
  }),
  a("ps.tool.crop", "Crop", "photoshop", ["Keypad"], "ps.tool.set", {
    tool: "crop",
    icon: "icons/ps-crop",
  }),
  a("ps.layer.new", "New Layer", "photoshop", ["Keypad"], "ps.layer.new", {
    icon: "icons/ps-layer-new",
  }),
  a(
    "ps.layer.duplicate",
    "Duplicate Layer",
    "photoshop",
    ["Keypad"],
    "ps.layer.duplicate",
    {
      icon: "icons/ps-layer-dup",
    },
  ),
  a(
    "ps.layer.mergeDown",
    "Merge Down",
    "photoshop",
    ["Keypad"],
    "ps.layer.mergeDown",
    {
      icon: "icons/ps-merge-down",
    },
  ),
  a(
    "ps.layer.mergeVisible",
    "Merge Visible",
    "photoshop",
    ["Keypad"],
    "ps.layer.mergeVisible",
    {
      icon: "icons/ps-merge-vis",
    },
  ),
  a("ps.mask.add", "Add Mask", "photoshop", ["Keypad"], "ps.layer.addMask", {
    icon: "icons/ps-mask",
  }),
  a(
    "ps.mask.invert",
    "Invert Mask",
    "photoshop",
    ["Keypad"],
    "ps.layer.invertMask",
    {
      icon: "icons/ps-mask-inv",
    },
  ),
  a(
    "ps.adjust.curves",
    "Curves",
    "photoshop",
    ["Keypad"],
    "ps.adjustment.add",
    {
      icon: "icons/ps-curves",
    },
  ),
  a(
    "ps.adjust.levels",
    "Levels",
    "photoshop",
    ["Keypad"],
    "ps.adjustment.add",
    {
      icon: "icons/ps-levels",
    },
  ),
  a(
    "ps.adjust.hue",
    "Hue/Saturation",
    "photoshop",
    ["Keypad"],
    "ps.adjustment.add",
    {
      icon: "icons/ps-hue",
    },
  ),
  a(
    "ps.blend.cycle",
    "Cycle Blend Mode",
    "photoshop",
    ["Keypad"],
    "ps.blendMode.cycle",
    {
      icon: "icons/ps-blend",
    },
  ),
  a("ps.flip.h", "Flip Horizontal", "photoshop", ["Keypad"], "ps.canvas.flip", {
    icon: "icons/ps-flip-h",
  }),
  a("ps.flip.v", "Flip Vertical", "photoshop", ["Keypad"], "ps.canvas.flip", {
    icon: "icons/ps-flip-v",
  }),
  a(
    "ps.view.rotate",
    "Rotate View",
    "photoshop",
    ["Keypad", "Encoder"],
    "ps.view.rotate",
    {
      icon: "icons/ps-rotate",
    },
  ),
  a("ps.action.run", "Run Action", "photoshop", ["Keypad"], "ps.action.run", {
    settings: "ps-action",
    icon: "icons/ps-action",
  }),
  // Photoshop dials
  a(
    "ps.dial.size",
    "Brush Size",
    "photoshop",
    ["Encoder"],
    "ps.brush.size.adjust",
    {
      dialId: "brushSize",
      icon: "icons/ps-size",
    },
  ),
  a(
    "ps.dial.hardness",
    "Brush Hardness",
    "photoshop",
    ["Encoder"],
    "ps.brush.hardness.adjust",
    {
      dialId: "brushHardness",
      icon: "icons/ps-hard",
    },
  ),
  a(
    "ps.dial.opacity",
    "Opacity",
    "photoshop",
    ["Encoder"],
    "ps.brush.opacity.adjust",
    {
      dialId: "opacity",
      icon: "icons/ps-opacity",
    },
  ),
  a("ps.dial.flow", "Flow", "photoshop", ["Encoder"], "ps.brush.flow.adjust", {
    dialId: "flow",
    icon: "icons/ps-flow",
  }),
  a("ps.dial.zoom", "Zoom", "photoshop", ["Encoder"], "ps.zoom.adjust", {
    dialId: "zoom",
    icon: "icons/ps-zoom",
  }),
  a(
    "ps.dial.history",
    "History Scrub",
    "photoshop",
    ["Encoder"],
    "ps.history.step",
    {
      dialId: "history",
      icon: "icons/ps-history",
    },
  ),
  // Lightroom keys
  a(
    "lr.rating.0",
    "Rating 0",
    "lightroom-classic",
    ["Keypad"],
    "lr.rating.set",
    { icon: "icons/lr-r0" },
  ),
  a(
    "lr.rating.1",
    "Rating 1",
    "lightroom-classic",
    ["Keypad"],
    "lr.rating.set",
    { icon: "icons/lr-r1" },
  ),
  a(
    "lr.rating.2",
    "Rating 2",
    "lightroom-classic",
    ["Keypad"],
    "lr.rating.set",
    { icon: "icons/lr-r2" },
  ),
  a(
    "lr.rating.3",
    "Rating 3",
    "lightroom-classic",
    ["Keypad"],
    "lr.rating.set",
    { icon: "icons/lr-r3" },
  ),
  a(
    "lr.rating.4",
    "Rating 4",
    "lightroom-classic",
    ["Keypad"],
    "lr.rating.set",
    { icon: "icons/lr-r4" },
  ),
  a(
    "lr.rating.5",
    "Rating 5",
    "lightroom-classic",
    ["Keypad"],
    "lr.rating.set",
    { icon: "icons/lr-r5" },
  ),
  a("lr.flag.pick", "Pick", "lightroom-classic", ["Keypad"], "lr.flag.set", {
    icon: "icons/lr-pick",
  }),
  a(
    "lr.flag.reject",
    "Reject",
    "lightroom-classic",
    ["Keypad"],
    "lr.flag.set",
    { icon: "icons/lr-reject" },
  ),
  a(
    "lr.flag.unflag",
    "Unflag",
    "lightroom-classic",
    ["Keypad"],
    "lr.flag.set",
    { icon: "icons/lr-unflag" },
  ),
  a(
    "lr.photo.next",
    "Next Photo",
    "lightroom-classic",
    ["Keypad"],
    "lr.photo.next",
    { icon: "icons/lr-next" },
  ),
  a(
    "lr.photo.prev",
    "Previous Photo",
    "lightroom-classic",
    ["Keypad"],
    "lr.photo.previous",
    {
      icon: "icons/lr-prev",
    },
  ),
  a(
    "lr.copy",
    "Copy Settings",
    "lightroom-classic",
    ["Keypad"],
    "lr.settings.copy",
    { icon: "icons/lr-copy" },
  ),
  a(
    "lr.paste",
    "Paste Settings",
    "lightroom-classic",
    ["Keypad"],
    "lr.settings.paste",
    {
      icon: "icons/lr-paste",
    },
  ),
  a(
    "lr.beforeAfter",
    "Before / After",
    "lightroom-classic",
    ["Keypad"],
    "lr.beforeAfter.toggle",
    {
      icon: "icons/lr-ba",
    },
  ),
  a(
    "lr.autoTone",
    "Auto Tone",
    "lightroom-classic",
    ["Keypad"],
    "lr.autoTone",
    { icon: "icons/lr-auto" },
  ),
  a("lr.reset", "Reset", "lightroom-classic", ["Keypad"], "lr.reset", {
    icon: "icons/lr-reset",
  }),
  a("lr.crop", "Crop Mode", "lightroom-classic", ["Keypad"], "lr.crop.toggle", {
    icon: "icons/lr-crop",
  }),
  a(
    "lr.preset",
    "Apply Preset",
    "lightroom-classic",
    ["Keypad"],
    "lr.preset.apply",
    {
      settings: "lr-preset",
      icon: "icons/lr-preset",
    },
  ),
  a(
    "lr.module.library",
    "Library",
    "lightroom-classic",
    ["Keypad"],
    "lr.module.set",
    {
      icon: "icons/lr-lib",
    },
  ),
  a(
    "lr.module.develop",
    "Develop",
    "lightroom-classic",
    ["Keypad"],
    "lr.module.set",
    {
      icon: "icons/lr-dev",
    },
  ),
  a(
    "lr.page.cycle",
    "Knob Page",
    "lightroom-classic",
    ["Keypad", "Encoder"],
    "lr.page.cycle",
    {
      icon: "icons/lr-page",
    },
  ),
  // Lightroom dials — page-relative slots
  a(
    "lr.dial.0",
    "Develop Knob 1",
    "lightroom-classic",
    ["Encoder"],
    "lr.slider.adjust",
    {
      slot: 0,
      icon: "icons/lr-k1",
    },
  ),
  a(
    "lr.dial.1",
    "Develop Knob 2",
    "lightroom-classic",
    ["Encoder"],
    "lr.slider.adjust",
    {
      slot: 1,
      icon: "icons/lr-k2",
    },
  ),
  a(
    "lr.dial.2",
    "Develop Knob 3",
    "lightroom-classic",
    ["Encoder"],
    "lr.slider.adjust",
    {
      slot: 2,
      icon: "icons/lr-k3",
    },
  ),
  a(
    "lr.dial.3",
    "Develop Knob 4",
    "lightroom-classic",
    ["Encoder"],
    "lr.slider.adjust",
    {
      slot: 3,
      icon: "icons/lr-k4",
    },
  ),
];

const BY_UUID = new Map(ACTIONS.map((x) => [x.uuid, x]));

export function actionByUuid(uuid: string): ActionDef | undefined {
  return BY_UUID.get(uuid);
}

export const ALL_COMMANDS: string[] = [...new Set(ACTIONS.map((x) => x.cmd))];

/** Extra command ids used by params (reset, set) that are not the action's primary cmd. */
export const COMMAND_IDS = [
  ...ALL_COMMANDS,
  "ps.brush.size.set",
  "ps.brush.hardness.set",
  "ps.brush.opacity.set",
  "ps.brush.flow.set",
  "ps.zoom.set",
  "lr.slider.reset",
  "lr.slider.set",
  "lr.page.set",
  "lr.flag.set",
] as const;

export function paramsForAction(
  def: ActionDef,
  settings: Record<string, unknown>,
  ticks?: number,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  if (def.tool) params.tool = def.tool;
  if (def.uuid.endsWith("ps.adjust.curves")) params.kind = "curves";
  if (def.uuid.endsWith("ps.adjust.levels")) params.kind = "levels";
  if (def.uuid.endsWith("ps.adjust.hue")) params.kind = "hueSaturation";
  if (def.uuid.endsWith("ps.flip.h")) params.axis = "horizontal";
  if (def.uuid.endsWith("ps.flip.v")) params.axis = "vertical";
  if (def.uuid.endsWith("lr.rating.0")) params.stars = 0;
  if (def.uuid.endsWith("lr.rating.1")) params.stars = 1;
  if (def.uuid.endsWith("lr.rating.2")) params.stars = 2;
  if (def.uuid.endsWith("lr.rating.3")) params.stars = 3;
  if (def.uuid.endsWith("lr.rating.4")) params.stars = 4;
  if (def.uuid.endsWith("lr.rating.5")) params.stars = 5;
  if (def.uuid.endsWith("lr.flag.pick")) params.flag = "pick";
  if (def.uuid.endsWith("lr.flag.reject")) params.flag = "reject";
  if (def.uuid.endsWith("lr.flag.unflag")) params.flag = "unflag";
  if (def.uuid.endsWith("lr.module.library")) params.module = "library";
  if (def.uuid.endsWith("lr.module.develop")) params.module = "develop";
  if (typeof def.slot === "number") params.slot = def.slot;
  if (typeof ticks === "number") params.ticks = ticks;
  if (def.settings === "ps-action") {
    params.set = String(
      settings.actionSet ?? settings.set ?? "Default Actions",
    );
    params.name = String(settings.actionName ?? settings.name ?? "");
  }
  if (def.settings === "lr-preset") {
    params.name = String(settings.presetName ?? settings.name ?? "");
  }
  if (def.cmd === "ps.blendMode.cycle") params.delta = ticks ?? 1;
  if (def.cmd === "ps.view.rotate" && typeof ticks === "number") {
    params.delta = ticks;
  }
  if (def.cmd === "lr.page.cycle") params.delta = ticks ?? 1;
  return params;
}
