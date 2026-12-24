import { assertEquals } from "@std/assert";
import {
  buildLedDatagram,
  clampBrightness,
  clampByte,
  emptyLedFields,
  hexToRgb,
  normalizeLedFields,
  parseLedDatagram,
} from "../src/shared/leds.ts";
import { normalizeConfig } from "../src/shared/config.ts";
import { listenWs } from "../src/shared/ws.ts";
import { emptyConfig, saveConfig } from "../src/shared/config.ts";
import { netTest } from "./async_net.ts";
import * as dgram from "node:dgram";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

Deno.test("LED parse clamps and fills four colors", () => {
  assertEquals(clampByte(300), 255);
  assertEquals(clampByte(-4), 0);
  assertEquals(clampBrightness(140), 100);
  assertEquals(clampBrightness(-1), 0);
  assertEquals(hexToRgb("#f00"), [255, 0, 0]);
  const parsed = parseLedDatagram(
    JSON.stringify({
      v: 1,
      src: "lumendeck",
      type: "leds",
      brightness: 160,
      colors: [[300, -1, 10], [0, 255, 0]],
    }),
  );
  assertEquals(parsed?.brightness, 100);
  assertEquals(parsed?.colors, [
    [255, 0, 10],
    [0, 255, 0],
    [0, 255, 0],
    [0, 255, 0],
  ]);
  const off = parseLedDatagram(
    '{"v":1,"src":"lumendeck","type":"leds","off":true}',
  );
  assertEquals(off?.brightness, 0);
  assertEquals(off?.colors[0], [0, 0, 0]);
  assertEquals(parseLedDatagram('{"v":2,"type":"leds"}'), null);
  assertEquals(parseLedDatagram("not-json"), null);
});

Deno.test("unset LED config sends nothing", () => {
  const led = emptyLedFields();
  assertEquals(buildLedDatagram(led, "none"), null);
  assertEquals(led.knobLedEnabled, false);
  const enabled = normalizeLedFields({
    knobLedEnabled: true,
    knobLedOff: false,
    knobLedBrightness: 60,
    knobLedColors: ["#ff0000", "#00ff00", "#0000ff", "#ffff00"],
    knobLedPort: 19845,
  });
  const msg = buildLedDatagram(enabled, "none");
  assertEquals(typeof msg, "string");
  const parsed = parseLedDatagram(msg!);
  assertEquals(parsed?.brightness, 60);
  assertEquals(parsed?.colors[0], [255, 0, 0]);
  assertEquals(parsed?.colors[3], [255, 255, 0]);
  const off = buildLedDatagram(
    normalizeLedFields({ knobLedEnabled: true, knobLedOff: true }),
    "photoshop",
  );
  assertEquals(parseLedDatagram(off!)?.brightness, 0);
  const noport = buildLedDatagram(
    normalizeLedFields({ knobLedEnabled: true, knobLedPort: 0 }),
    "none",
  );
  assertEquals(noport, null);
});

Deno.test("per-app LED colors override defaults", () => {
  const led = normalizeLedFields({
    knobLedEnabled: true,
    knobLedColors: ["#111111", "#222222", "#333333", "#444444"],
    knobLedColorsPhotoshop: ["#ff0000", "", "", ""],
    knobLedColorsLightroom: ["", "", "", "#00ff00"],
  });
  const ps = parseLedDatagram(buildLedDatagram(led, "photoshop")!);
  assertEquals(ps?.colors[0], [255, 0, 0]);
  assertEquals(ps?.colors[1], [34, 34, 34]);
  const lr = parseLedDatagram(buildLedDatagram(led, "lightroom-classic")!);
  assertEquals(lr?.colors[3], [0, 255, 0]);
  assertEquals(lr?.colors[0], [17, 17, 17]);
});

Deno.test("PI uses color pickers, clear buttons, and a brightness slider", () => {
  const html = fs.readFileSync(
    path.join(import.meta.dirname ?? ".", "..", "src/plugin/pi/index.html"),
    "utf8",
  );
  const colorIds = [
    "knobLedColor0",
    "knobLedColor1",
    "knobLedColor2",
    "knobLedColor3",
    "knobLedPs0",
    "knobLedPs1",
    "knobLedPs2",
    "knobLedPs3",
    "knobLedLr0",
    "knobLedLr1",
    "knobLedLr2",
    "knobLedLr3",
  ];
  for (const id of colorIds) {
    assertEquals(
      html.includes(`id="${id}" type="color"`),
      true,
      `${id} should be type=color`,
    );
    assertEquals(
      html.includes(`data-clear="${id}"`),
      true,
      `${id} should have a Clear control`,
    );
  }
  assertEquals(
    html.includes(
      'id="knobLedBrightness" type="range" min="0" max="100"',
    ),
    true,
  );
  assertEquals(html.includes("empty = default"), true);
});

Deno.test("old config.json has LED defaults and sends nothing", () => {
  const cfg = normalizeConfig({
    token: "a".repeat(32),
    photoshopPort: 19841,
    lightroomPort: 19842,
    lightroomListenPort: 19843,
  });
  assertEquals(cfg.knobLedEnabled, false);
  assertEquals(cfg.knobLedPort, 19845);
  assertEquals(cfg.knobLedBrightness, 100);
  assertEquals(buildLedDatagram(cfg, "photoshop"), null);
});

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address() as net.AddressInfo;
      s.close(() => resolve(a.port));
    });
    s.on("error", reject);
  });
}

netTest("plugin sends LED UDP when enabled", async () => {
  const events: string[] = [];
  const fake = await listenWs(0, (ws) => {
    ws.setHandlers({ onMessage: (text) => events.push(text) });
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-led-"));
  const cwd = path.join(tmp, "cwd");
  const cfgDir = path.join(tmp, "cfg");
  fs.mkdirSync(cwd);
  fs.mkdirSync(cfgDir);
  const cfg = emptyConfig();
  cfg.photoshopBackend = "uxp";
  cfg.photoshopPort = await freePort();
  cfg.lightroomPort = await freePort();
  cfg.lightroomListenPort = await freePort();
  cfg.stripSwipePort = 0;
  cfg.knobLedEnabled = true;
  cfg.knobLedBrightness = 40;
  cfg.knobLedColors = ["#ff0000", "#00ff00", "#0000ff", "#ffff00"];
  cfg.knobLedPort = await freePort();
  saveConfig(cfg, cfgDir);

  const received: string[] = [];
  const udp = dgram.createSocket("udp4");
  await new Promise<void>((resolve, reject) => {
    udp.on("error", reject);
    udp.bind(cfg.knobLedPort, "127.0.0.1", () => resolve());
  });
  udp.on("message", (buf) => {
    received.push(buf.toString("utf8"));
  });

  const root = path.join(import.meta.dirname ?? ".", "..");
  const child = new Deno.Command("deno", {
    args: [
      "run",
      "-A",
      path.join(root, "src/plugin/main.ts"),
      "-port",
      String(fake.port),
      "-pluginUUID",
      "com.lumendeck.adobe.sdPlugin",
      "-registerEvent",
      "registerPlugin",
      "-info",
      "{}",
    ],
    cwd,
    env: { ...Deno.env.toObject(), LUMENDECK_CONFIG_DIR: cfgDir },
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  const until = Date.now() + 8000;
  while (Date.now() < until && received.length < 1) {
    await new Promise((r) => setTimeout(r, 40));
  }
  const parsed = received.length ? parseLedDatagram(received[0]) : null;
  assertEquals(parsed?.brightness, 40);
  assertEquals(parsed?.colors[0], [255, 0, 0]);

  child.kill("SIGTERM");
  await child.status;
  await fake.close();
  await new Promise<void>((resolve) => udp.close(() => resolve()));
  void events;
});
