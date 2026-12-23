import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";
import { ACTIONS } from "../src/shared/catalog.ts";
import { makeIcon } from "../src/shared/png.ts";

const PS: [number, number, number] = [18, 36, 72];
const LR: [number, number, number] = [40, 28, 12];
const PL: [number, number, number] = [24, 24, 28];

function labelFor(icon: string, name: string): string {
  const base = icon.split("/").pop() ?? name;
  const compact = base.replace(/^ps-/, "").replace(/^lr-/, "").replace(
    /-/g,
    "",
  );
  return compact.slice(0, 4).toUpperCase();
}

export function writeIcons(dir: string): string[] {
  fs.mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  const plugin = path.join(dir, "plugin.png");
  fs.writeFileSync(plugin, makeIcon("LD", PL));
  written.push(plugin);
  for (const a of ACTIONS) {
    const file = path.join(dir, `${a.icon.split("/").pop()}.png`);
    const bg = a.app === "photoshop" ? PS : LR;
    fs.writeFileSync(file, makeIcon(labelFor(a.icon, a.name), bg));
    written.push(file);
  }
  return written;
}

export function writeUxpIcon(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "icon.png");
  fs.writeFileSync(file, makeIcon("LD", PS));
  return file;
}

export function writePluginAssets(pluginRoot: string): string[] {
  const written = writeIcons(path.join(pluginRoot, "icons"));
  const def = path.join(pluginRoot, "actionDefaultImage.png");
  fs.writeFileSync(def, makeIcon("LD", PL));
  written.push(def);
  return written;
}

if ((import.meta as { main?: boolean }).main) {
  const out = process.argv[2] ?? "build/plugin/icons";
  writeIcons(out);
}
