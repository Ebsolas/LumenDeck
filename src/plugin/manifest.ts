import { ACTIONS, PLUGIN_UUID } from "../shared/catalog.ts";
import defaults from "../../data/defaults.json" with { type: "json" };

export function buildManifest(
  opts: { codePath: string; codePathWin?: string; version?: string },
): Record<string, unknown> {
  const actions = ACTIONS.map((a) => {
    const encoder = a.controllers.includes("Encoder")
      ? {
        layout: "$A1",
        TriggerDescription: {
          Rotate: "Adjust",
          Push: "Reset / pick",
          Touch: "Function menu",
        },
      }
      : undefined;
    return {
      Name: a.name,
      UUID: a.uuid,
      Icon: a.icon,
      Tooltip: a.tooltip,
      Controllers: a.controllers,
      PropertyInspectorPath: "pi/index.html",
      States: [{
        Image: "actionDefaultImage",
        Title: a.name,
        TitleAlignment: "bottom",
      }],
      SupportedInMultiActions: true,
      Encoder: encoder,
    };
  });

  const manifest: Record<string, unknown> = {
    Name: defaults.pluginName,
    Version: opts.version ?? defaults.version,
    Author: "LumenDeck",
    Description:
      "Control Adobe Photoshop and Lightroom Classic from a VSDInside N4 Pro via OpenDeck.",
    Icon: "icons/plugin",
    Category: "LumenDeck",
    CategoryIcon: "icons/plugin",
    CodePath: opts.codePath,
    OS: [
      { Platform: "windows", MinimumVersion: "10" },
      { Platform: "mac", MinimumVersion: "10.15" },
      { Platform: "linux" },
    ],
    Software: { MinimumVersion: "6.4" },
    SDKVersion: 3,
    Actions: actions,
  };
  if (opts.codePathWin) manifest.CodePathWin = opts.codePathWin;
  void PLUGIN_UUID;
  return manifest;
}
