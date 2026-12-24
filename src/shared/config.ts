import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import process from "node:process";
import defaults from "../../data/defaults.json" with { type: "json" };
import {
  DEFAULT_STRIP_LAYOUT,
  DEFAULT_STRIP_SWIPE_PORT,
  DEFAULT_SWIPE_LEFT,
  DEFAULT_SWIPE_RIGHT,
  normalizeBackgroundImage,
  normalizeHexColor,
  normalizeStripLayout,
  normalizeSwipeAction,
  type StripLayoutId,
  type SwipeAction,
} from "./strip.ts";
import {
  emptyLedFields,
  type LumenLedFields,
  normalizeLedFields,
} from "./leds.ts";

export type PhotoshopBackend = "com" | "uxp";

export type LumenConfig = {
  token: string;
  photoshopBackend: PhotoshopBackend;
  photoshopPort: number;
  lightroomPort: number;
  lightroomListenPort: number;
  stripLayout: StripLayoutId;
  stripTextColor: string;
  stripBarFillColor: string;
  stripBarBackgroundColor: string;
  stripBackgroundColor: string;
  stripBackgroundImage: string;
  stripSwipePort: number;
  swipeLeftAction: SwipeAction;
  swipeRightAction: SwipeAction;
} & LumenLedFields;

export function defaultConfigDir(): string {
  if (process.env.LUMENDECK_CONFIG_DIR) return process.env.LUMENDECK_CONFIG_DIR;
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA ||
      path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appdata, "LumenDeck");
  }
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "LumenDeck",
    );
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdg, "lumendeck");
}

export function configPath(dir = defaultConfigDir()): string {
  return path.join(dir, "config.json");
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function resolvePhotoshopBackend(
  raw: unknown,
  platform: string = process.platform,
  env: string | undefined = process.env.LUMENDECK_PS_BACKEND,
): PhotoshopBackend {
  const fromEnv = typeof env === "string" ? env.trim().toLowerCase() : "";
  if (fromEnv === "com" || fromEnv === "uxp") return fromEnv;
  if (raw === "com" || raw === "uxp") return raw;
  return platform === "win32" ? "com" : "uxp";
}

export function emptyConfig(): LumenConfig {
  return {
    token: generateToken(),
    photoshopBackend: resolvePhotoshopBackend(undefined),
    photoshopPort: defaults.photoshopPort,
    lightroomPort: defaults.lightroomPort,
    lightroomListenPort: defaults.lightroomListenPort,
    stripLayout: DEFAULT_STRIP_LAYOUT,
    stripTextColor: "",
    stripBarFillColor: "",
    stripBarBackgroundColor: "",
    stripBackgroundColor: "#14161a",
    stripBackgroundImage: "",
    stripSwipePort: DEFAULT_STRIP_SWIPE_PORT,
    swipeLeftAction: DEFAULT_SWIPE_LEFT,
    swipeRightAction: DEFAULT_SWIPE_RIGHT,
    ...emptyLedFields(),
  };
}

export function loadOrCreateConfig(
  dir = defaultConfigDir(),
): { config: LumenConfig; path: string; created: boolean } {
  const file = configPath(dir);
  if (fs.existsSync(file)) {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<
      LumenConfig
    >;
    const config = normalizeConfig(raw);
    return { config, path: file, created: false };
  }
  const config = emptyConfig();
  saveConfig(config, dir);
  return { config, path: file, created: true };
}

export function normalizeConfig(raw: Partial<LumenConfig>): LumenConfig {
  const base = emptyConfig();
  const port = (v: unknown, d: number) => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : d;
    if (!Number.isInteger(n) || n < 1 || n > 65535) return d;
    return n;
  };
  return {
    token: typeof raw.token === "string" && raw.token.length >= 16
      ? raw.token
      : base.token,
    photoshopBackend: resolvePhotoshopBackend(raw.photoshopBackend),
    photoshopPort: port(raw.photoshopPort, base.photoshopPort),
    lightroomPort: port(raw.lightroomPort, base.lightroomPort),
    lightroomListenPort: port(
      raw.lightroomListenPort,
      base.lightroomListenPort,
    ),
    stripLayout: normalizeStripLayout(raw.stripLayout, base.stripLayout),
    stripTextColor: normalizeHexColor(raw.stripTextColor, ""),
    stripBarFillColor: normalizeHexColor(raw.stripBarFillColor, ""),
    stripBarBackgroundColor: normalizeHexColor(
      raw.stripBarBackgroundColor,
      "",
    ),
    stripBackgroundColor: normalizeHexColor(
      raw.stripBackgroundColor,
      base.stripBackgroundColor,
    ),
    stripBackgroundImage: normalizeBackgroundImage(
      raw.stripBackgroundImage,
      "",
    ),
    stripSwipePort: (() => {
      const n = typeof raw.stripSwipePort === "number"
        ? raw.stripSwipePort
        : typeof raw.stripSwipePort === "string"
        ? Number(raw.stripSwipePort)
        : base.stripSwipePort;
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        return base.stripSwipePort;
      }
      return n;
    })(),
    swipeLeftAction: normalizeSwipeAction(
      raw.swipeLeftAction,
      base.swipeLeftAction,
    ),
    swipeRightAction: normalizeSwipeAction(
      raw.swipeRightAction,
      base.swipeRightAction,
    ),
    ...normalizeLedFields(raw),
  };
}

export function saveConfig(
  config: LumenConfig,
  dir = defaultConfigDir(),
): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = configPath(dir);
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows may ignore chmod.
  }
  return file;
}

export function writePairingCopy(config: LumenConfig, destDir: string): string {
  fs.mkdirSync(destDir, { recursive: true });
  const file = path.join(destDir, "pairing.json");
  fs.writeFileSync(
    file,
    `${
      JSON.stringify(
        {
          ...config,
          host: "127.0.0.1",
          photoshopUrl: `ws://127.0.0.1:${config.photoshopPort}`,
        },
        null,
        2,
      )
    }\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  return file;
}

/** OpenDeck sets cwd to the installed `*.sdPlugin` folder. */
export function isInstalledPluginDir(dir: string): boolean {
  try {
    const base = path.basename(dir);
    if (!base.endsWith(".sdPlugin")) return false;
    return fs.existsSync(path.join(dir, "manifest.json"));
  } catch {
    return false;
  }
}

/**
 * Always write pairing.json next to config.json. Also copy into cwd when that
 * cwd is an installed OpenDeck plugin directory. Never write into a random
 * working directory such as the git repo root.
 */
export function maybeWritePairingCopy(
  config: LumenConfig,
  cwd: string,
  configDir: string,
): { configDirFile: string; pluginDirFile?: string } {
  const configDirFile = writePairingCopy(config, configDir);
  let pluginDirFile: string | undefined;
  if (isInstalledPluginDir(cwd)) {
    pluginDirFile = writePairingCopy(config, cwd);
  }
  return { configDirFile, pluginDirFile };
}
