/* Photoshop action descriptors used by the UXP bridge. No UXP/photoshop require. */
const TOOLS = {
  brush: "paintbrushTool",
  eraser: "eraserTool",
  cloneStamp: "cloneStampTool",
  healingBrush: "healingBrushTool",
  lasso: "lassoTool",
  move: "moveTool",
  crop: "cropTool",
};

const ADJUST = {
  curves: "curves",
  levels: "levels",
  hueSaturation: "hueSaturation",
};

function targetDocument() {
  return { _ref: "document", _enum: "ordinal", _value: "targetEnum" };
}

function targetLayer() {
  return { _ref: "layer", _enum: "ordinal", _value: "targetEnum" };
}

function historyStepDescriptors(ticks) {
  const n = Math.abs(Number(ticks) || 0) || 1;
  const which = Number(ticks) < 0 ? "previous" : "next";
  const desc = [];
  for (let i = 0; i < n; i++) {
    desc.push({
      _obj: "select",
      _target: [{
        _ref: "historyState",
        _enum: "ordinal",
        _value: which,
      }],
    });
  }
  return desc;
}

function commandDescriptors(cmd, p) {
  p = p || {};
  switch (cmd) {
    case "ps.undo":
      return [{ _obj: "undo" }];
    case "ps.redo":
      return [{ _obj: "redo" }];
    case "ps.history.step":
      return historyStepDescriptors(p.ticks);
    case "ps.tool.set": {
      const id = TOOLS[p.tool];
      if (!id) throw new Error("unknown tool");
      return [{ _obj: "select", _target: [{ _ref: id }] }];
    }
    case "ps.layer.new":
      return [{ _obj: "make", _target: [{ _ref: "layer" }] }];
    case "ps.layer.duplicate":
      return [{ _obj: "duplicate", _target: [targetLayer()] }];
    case "ps.layer.mergeDown":
      return [{ _obj: "mergeLayers" }];
    case "ps.layer.mergeVisible":
      return [{ _obj: "mergeVisible" }];
    case "ps.layer.addMask":
      return [{
        _obj: "make",
        new: { _class: "channel" },
        at: { _ref: "channel", _enum: "channel", _value: "mask" },
        using: { _enum: "userMaskEnabled", _value: "revealAll" },
      }];
    case "ps.layer.invertMask":
      return [
        {
          _obj: "select",
          _target: [{ _ref: "channel", _enum: "channel", _value: "mask" }],
          makeVisible: false,
        },
        { _obj: "invert" },
        {
          _obj: "select",
          _target: [{ _ref: "channel", _enum: "channel", _value: "RGB" }],
        },
      ];
    case "ps.adjustment.add": {
      const kind = ADJUST[p.kind];
      if (!kind) throw new Error("unknown adjustment");
      return [{
        _obj: "make",
        _target: [{ _ref: "adjustmentLayer" }],
        using: {
          _obj: "adjustmentLayer",
          type: { _class: kind },
        },
      }];
    }
    case "ps.canvas.flip": {
      const axis = p.axis === "vertical" ? "vertical" : "horizontal";
      if (p.axis && p.axis !== "horizontal" && p.axis !== "vertical") {
        throw new Error("axis must be horizontal|vertical");
      }
      return [{
        _obj: "flip",
        _target: [targetDocument()],
        axis: { _enum: "orientation", _value: axis },
      }];
    }
    case "ps.view.rotate":
      return [{
        _obj: "rotate",
        _target: [{ _ref: "view" }],
        angle: { _unit: "angleUnit", _value: Number(p.delta || 15) },
      }];
    case "ps.action.run": {
      const name = String(p.name || "");
      if (!name) throw new Error("action name required");
      return [{
        _obj: "play",
        _target: [
          { _ref: "action", _name: name },
          {
            _ref: "actionSet",
            _name: String(p.set || "Default Actions"),
          },
        ],
      }];
    }
    default:
      return null;
  }
}

function zoomDescriptors(cmd, p) {
  p = p || {};
  if (cmd === "ps.zoom.set") {
    return [{
      _obj: "set",
      _target: [
        { _ref: "property", _property: "zoom" },
        targetDocument(),
      ],
      to: { _unit: "percentUnit", _value: Number(p.value) },
    }];
  }
  const ticks = Number(p.ticks || 0);
  const obj = ticks >= 0 ? "zoomIn" : "zoomOut";
  const n = Math.abs(ticks) || 1;
  const desc = [];
  for (let i = 0; i < n; i++) desc.push({ _obj: obj });
  return desc;
}

function brushDescriptor(size, hard, op, flow) {
  return {
    _obj: "set",
    _target: [
      { _ref: "property", _property: "currentToolOptions" },
      { _ref: "application", _enum: "ordinal", _value: "targetEnum" },
    ],
    to: {
      _obj: "currentToolOptions",
      brush: {
        _obj: "computedBrush",
        diameter: { _unit: "pixelsUnit", _value: size },
        hardness: { _unit: "percentUnit", _value: hard },
      },
      opacity: op,
      flow: flow,
    },
  };
}

function blendDescriptor(mode) {
  return {
    _obj: "set",
    _target: [targetLayer()],
    to: { _obj: "layer", mode: { _enum: "blendMode", _value: mode } },
  };
}

function getToolOptionsDescriptor() {
  return {
    _obj: "get",
    _target: [
      { _property: "currentToolOptions" },
      { _ref: "application", _enum: "ordinal", _value: "targetEnum" },
    ],
  };
}

const exported = {
  TOOLS,
  ADJUST,
  commandDescriptors,
  zoomDescriptors,
  brushDescriptor,
  blendDescriptor,
  getToolOptionsDescriptor,
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = exported;
}
