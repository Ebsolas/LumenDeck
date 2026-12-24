import {
  ACTION_PREFIX,
  actionByUuid,
  ACTIONS,
  keyKeepsTitle,
  PLUGIN_UUID,
  profileImage,
  staticKeyTitle,
} from "../shared/catalog.ts";
import {
  type EncoderStripSettings,
  LR_ENCODER_STRIP,
  PS_ENCODER_STRIP,
} from "../shared/strip.ts";
import { encoderPickerSettings } from "../shared/picker.ts";
import defaults from "../../data/defaults.json" with { type: "json" };
import shortcuts from "../../data/lr-cloud-shortcuts.json" with {
  type: "json",
};

const N4 = defaults.n4pro;
const PLUGIN = PLUGIN_UUID;

export type DiskAction = {
  name: string;
  uuid: string;
  plugin: string;
  tooltip: string;
  icon: string;
  disable_automatic_states: boolean;
  visible_in_action_list: boolean;
  supported_in_multi_actions: boolean;
  property_inspector: string;
  controllers: string[];
  encoder: Record<string, unknown> | null;
  states: Array<Record<string, unknown>>;
};

export type DiskInstance = {
  action: DiskAction;
  context: string;
  states: Array<Record<string, unknown>>;
  current_state: number;
  settings: Record<string, unknown>;
  children: null;
};

export type DiskProfile = {
  keys: Array<DiskInstance | null>;
  sliders: Array<DiskInstance | null>;
  infobars: Array<DiskInstance | null>;
};

function diskAction(uuid: string): DiskAction {
  const def = actionByUuid(uuid);
  if (!def) throw new Error(`unknown action ${uuid}`);
  const encoder = def.controllers.includes("Encoder")
    ? {
      icon: "",
      stack_color: "",
      trigger_description: {
        long_touch: "",
        push: "Reset / pick",
        rotate: "Adjust",
        touch: "Function menu",
      },
      background: "",
      layout: "$A1",
    }
    : null;
  const title = staticKeyTitle(def.uuid);
  const keepTitle = keyKeepsTitle(def.uuid);
  const state = {
    image: profileImage(def.icon),
    image_override: null,
    image_scale: 100,
    background_colour: "#14161a",
    name: def.name,
    text: title,
    text_override: null,
    show: keepTitle,
    colour: "#FFFFFF",
    stroke_colour: "#000000",
    alignment: "bottom",
    family: "Liberation Sans",
    style: "Regular",
    size: 16,
    stroke_size: 3,
    underline: false,
  };
  return {
    name: def.name,
    uuid: def.uuid,
    plugin: PLUGIN,
    tooltip: def.tooltip,
    icon: profileImage(def.icon),
    disable_automatic_states: false,
    visible_in_action_list: true,
    supported_in_multi_actions: true,
    property_inspector: `plugins/${PLUGIN}/pi/index.html`,
    controllers: def.controllers,
    encoder,
    states: [state],
  };
}

function instance(
  uuid: string,
  controller: "Keypad" | "Encoder",
  position: number,
  settings: Record<string, unknown> = {},
  strip?: EncoderStripSettings,
): DiskInstance {
  const action = diskAction(uuid);
  return {
    action,
    context: `${controller}.${position}.0`,
    states: action.states.map((s) => ({ ...s })),
    current_state: 0,
    settings: strip
      ? { ...strip, ...encoderPickerSettings(uuid), ...settings }
      : settings,
    children: null,
  };
}

function emptyProfile(): DiskProfile {
  return {
    keys: Array.from(
      { length: N4.rows * N4.columns + N4.touchpoints },
      () => null,
    ),
    sliders: Array.from({ length: N4.encoders }, () => null),
    infobars: Array.from({ length: N4.infobars }, () => null),
  };
}

function u(id: string): string {
  return `${ACTION_PREFIX}.${id}`;
}

export function photoshopMain(): DiskProfile {
  const p = emptyProfile();
  const keys = [
    "ps.tool.brush",
    "ps.tool.eraser",
    "ps.tool.clone",
    "ps.tool.heal",
    "ps.undo",
    "ps.redo",
    "ps.layer.new",
    "ps.mask.add",
    "ps.flip.h",
    "ps.action.run",
  ];
  keys.forEach((id, i) => (p.keys[i] = instance(u(id), "Keypad", i)));
  const dials = [
    "ps.dial.size",
    "ps.dial.hardness",
    "ps.dial.opacity",
    "ps.dial.zoom",
  ];
  dials.forEach((
    id,
    i,
  ) => (p.sliders[i] = instance(u(id), "Encoder", i, {}, PS_ENCODER_STRIP)));
  return p;
}

export function photoshopLayers(): DiskProfile {
  const p = emptyProfile();
  const keys = [
    "ps.layer.duplicate",
    "ps.layer.mergeDown",
    "ps.layer.mergeVisible",
    "ps.mask.invert",
    "ps.adjust.curves",
    "ps.adjust.levels",
    "ps.adjust.hue",
    "ps.blend.cycle",
    "ps.tool.crop",
    "ps.tool.move",
  ];
  keys.forEach((id, i) => (p.keys[i] = instance(u(id), "Keypad", i)));
  const dials = [
    "ps.dial.flow",
    "ps.dial.history",
    "ps.view.rotate",
    "ps.dial.size",
  ];
  dials.forEach((
    id,
    i,
  ) => (p.sliders[i] = instance(u(id), "Encoder", i, {}, PS_ENCODER_STRIP)));
  return p;
}

export function lightroomClassicMain(): DiskProfile {
  const p = emptyProfile();
  const keys = [
    "lr.photo.prev",
    "lr.photo.next",
    "lr.flag.pick",
    "lr.flag.reject",
    "lr.rating.1",
    "lr.rating.3",
    "lr.rating.5",
    "lr.beforeAfter",
    "lr.autoTone",
    "lr.page.cycle",
  ];
  keys.forEach((id, i) => (p.keys[i] = instance(u(id), "Keypad", i)));
  for (let i = 0; i < 4; i++) {
    p.sliders[i] = instance(
      u(`lr.dial.${i}`),
      "Encoder",
      i,
      {},
      LR_ENCODER_STRIP,
    );
  }
  return p;
}

export function lightroomClassicLibrary(): DiskProfile {
  const p = emptyProfile();
  const keys = [
    "lr.rating.0",
    "lr.rating.2",
    "lr.rating.4",
    "lr.flag.unflag",
    "lr.copy",
    "lr.paste",
    "lr.reset",
    "lr.crop",
    "lr.module.library",
    "lr.module.develop",
  ];
  keys.forEach((id, i) => (p.keys[i] = instance(u(id), "Keypad", i)));
  p.keys[9] = instance(u("lr.preset"), "Keypad", 9, { presetName: "" });
  for (let i = 0; i < 4; i++) {
    p.sliders[i] = instance(
      u(`lr.dial.${i}`),
      "Encoder",
      i,
      {},
      LR_ENCODER_STRIP,
    );
  }
  return p;
}

function simAction(): DiskAction {
  return {
    name: "Simulate Input",
    uuid: "com.amansprojects.starterpack.inputsimulation",
    plugin: "com.amansprojects.starterpack.sdPlugin",
    tooltip: "Simulate mouse or keyboard input",
    icon: "icons/inputSimulation.png",
    disable_automatic_states: false,
    visible_in_action_list: true,
    supported_in_multi_actions: true,
    property_inspector:
      "plugins/com.amansprojects.starterpack.sdPlugin/propertyInspector/inputSimulation.html",
    controllers: ["Keypad", "Encoder"],
    encoder: {
      icon: "",
      stack_color: "",
      trigger_description: { long_touch: "", push: "", rotate: "", touch: "" },
      background: "",
      layout: "$X1",
    },
    states: [
      {
        image: "icons/inputSimulation.png",
        image_override: null,
        image_scale: 100,
        background_colour: "#14161a",
        name: "Simulate Input",
        text: "",
        text_override: null,
        show: true,
        colour: "#FFFFFF",
        stroke_colour: "#000000",
        alignment: "bottom",
        family: "Liberation Sans",
        style: "Regular",
        size: 16,
        stroke_size: 3,
        underline: false,
      },
    ],
  };
}

function simInstance(
  position: number,
  controller: "Keypad" | "Encoder",
  settings: Record<string, unknown>,
  title: string,
): DiskInstance {
  const action = simAction();
  action.states[0].text = title;
  return {
    action,
    context: `${controller}.${position}.0`,
    states: [{ ...action.states[0], text: title }],
    current_state: 0,
    settings,
    children: null,
  };
}

export function lightroomCloud(): DiskProfile {
  const p = emptyProfile();
  const keyIds = [
    "prev",
    "next",
    "pick",
    "reject",
    "rating1",
    "rating3",
    "rating5",
    "undo",
    "grid",
    "loupe",
  ];
  keyIds.forEach((id, i) => {
    const row = shortcuts.keys.find((k) => k.id === id);
    if (!row) throw new Error(id);
    p.keys[i] = simInstance(i, "Keypad", { down: row.down, up: "" }, row.label);
  });
  shortcuts.dials.forEach((d, i) => {
    p.sliders[i] = simInstance(i, "Encoder", {
      down: "",
      up: "",
      clockwise: d.clockwise,
      anticlockwise: d.anticlockwise,
    }, d.label);
  });
  return p;
}

export function validateDiskProfile(p: DiskProfile): string[] {
  const errors: string[] = [];
  if (p.keys.length !== N4.rows * N4.columns + N4.touchpoints) {
    errors.push(`keys length ${p.keys.length}`);
  }
  if (p.sliders.length !== N4.encoders) {
    errors.push(`sliders length ${p.sliders.length}`);
  }
  if (p.infobars.length !== N4.infobars) {
    errors.push(`infobars length ${p.infobars.length}`);
  }
  const check = (slot: DiskInstance | null, controller: string, i: number) => {
    if (!slot) return;
    if (slot.context !== `${controller}.${i}.0`) {
      errors.push(`bad context ${slot.context}`);
    }
    if (!slot.action.uuid) errors.push("missing uuid");
    if (!Array.isArray(slot.action.states) || slot.action.states.length < 1) {
      errors.push("missing states");
    }
    if (typeof slot.settings !== "object") errors.push("settings");
  };
  p.keys.forEach((s, i) => check(s, "Keypad", i));
  p.sliders.forEach((s, i) => check(s, "Encoder", i));
  return errors;
}

export const PROFILES: Record<string, () => DiskProfile> = {
  "n4pro-photoshop-main": photoshopMain,
  "n4pro-photoshop-layers": photoshopLayers,
  "n4pro-lightroom-classic-main": lightroomClassicMain,
  "n4pro-lightroom-classic-library": lightroomClassicLibrary,
  "n4pro-lightroom-cloud": lightroomCloud,
};

void ACTIONS;
