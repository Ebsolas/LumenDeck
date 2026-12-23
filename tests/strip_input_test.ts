import { assertEquals } from "@std/assert";
import { connectWs, listenWs, type WsSocket } from "../src/shared/ws.ts";
import {
  encodeMessage,
  LineBuffer,
  parseMessage,
} from "../src/shared/protocol.ts";
import {
  defaultLrState,
  defaultPsState,
  dispatchLightroom,
  dispatchPhotoshop,
} from "../src/shared/commands.ts";
import { ACTION_PREFIX } from "../src/shared/catalog.ts";
import * as net from "node:net";
import * as dgram from "node:dgram";
import { Buffer } from "node:buffer";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import { emptyConfig, saveConfig } from "../src/shared/config.ts";
import { netTest } from "./async_net.ts";

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address() as net.AddressInfo;
      s.close(() => resolve(a.port));
    });
    s.on("error", reject);
  });
}

netTest("touchTap, dialDown fallback, and swipe UDP", async () => {
  const events: string[] = [];
  const box: { ws: WsSocket | null } = { ws: null };
  const fake = await listenWs(0, (ws) => {
    box.ws = ws;
    ws.setHandlers({
      onMessage: (text) => {
        events.push(text);
      },
    });
  });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-strip-"));
  const cwd = path.join(tmp, "cwd");
  const cfgDir = path.join(tmp, "cfg");
  fs.mkdirSync(cwd);
  fs.mkdirSync(cfgDir);
  const cfg = emptyConfig();
  cfg.photoshopBackend = "uxp";
  cfg.photoshopPort = await freePort();
  cfg.lightroomPort = await freePort();
  cfg.lightroomListenPort = await freePort();
  cfg.stripSwipePort = await freePort();
  saveConfig(cfg, cfgDir);

  const lrState = defaultLrState();
  const lrCmds: string[] = [];
  const sendLine = (sock: net.Socket, obj: unknown) => {
    sock.write(`${JSON.stringify(obj)}\n`);
  };
  let lrSend: net.Socket | null = null;
  const lrListen = net.createServer();
  await new Promise<void>((resolve, reject) => {
    lrListen.listen(cfg.lightroomListenPort, "127.0.0.1", () => resolve());
    lrListen.on("error", reject);
  });
  lrListen.on("connection", (sock) => {
    sock.setEncoding("utf8");
    const buf = new LineBuffer();
    sock.on("data", (chunk: string) => {
      for (const line of buf.push(chunk)) {
        let msg;
        try {
          msg = parseMessage(line);
        } catch {
          continue;
        }
        if (msg.type === "cmd" && lrSend) {
          lrCmds.push(msg.cmd);
          const result = dispatchLightroom(lrState, msg.cmd, msg.params ?? {});
          sendLine(lrSend, {
            v: 1,
            type: "result",
            id: msg.id,
            ok: result.ok,
            data: result.ok ? result.data : undefined,
            error: result.ok ? undefined : result.error,
          });
        }
      }
    });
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

  const deadline = Date.now() + 12000;
  while (
    Date.now() < deadline && !events.some((e) => e.includes("registerPlugin"))
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(events.some((e) => e.includes("registerPlugin")), true);

  const sock = box.ws;
  if (!sock) throw new Error("plugin never connected");

  lrSend = await new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect({ host: "127.0.0.1", port: cfg.lightroomPort });
    s.on("connect", () => resolve(s));
    s.on("error", reject);
  });
  lrSend.setEncoding("utf8");
  sendLine(lrSend, {
    v: 1,
    type: "auth",
    token: cfg.token,
    app: "lightroom-classic",
  });
  await new Promise((r) => setTimeout(r, 200));

  const context = "n4test.main.Encoder.0.0";
  const action = `${ACTION_PREFIX}.lr.dial.0`;
  sock.send(JSON.stringify({
    event: "willAppear",
    action,
    context,
    device: "n4test",
    payload: {
      settings: { tapAction: "reset", longPressAction: "page.cycle" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));

  const psState = defaultPsState();
  const psCmds: string[] = [];
  let psAuthed = false;
  const tryPs = async () => {
    try {
      const ws = await connectWs("127.0.0.1", cfg.photoshopPort);
      ws.setHandlers({
        onMessage: (text) => {
          const msg = parseMessage(text);
          if (msg.type === "auth_ok") psAuthed = true;
          if (msg.type === "cmd") {
            psCmds.push(msg.cmd);
            const result = dispatchPhotoshop(
              psState,
              msg.cmd,
              msg.params ?? {},
            );
            ws.send(encodeMessage({
              v: 1,
              type: "result",
              id: msg.id,
              ok: result.ok,
              data: result.ok ? result.data : undefined,
              error: result.ok ? undefined : result.error,
            }));
          }
        },
      });
      ws.send(encodeMessage({
        v: 1,
        type: "auth",
        token: cfg.token,
        app: "photoshop",
      }));
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 80 && !psAuthed; i++) {
    await tryPs();
    if (!psAuthed) await new Promise((r) => setTimeout(r, 50));
  }

  sock.send(JSON.stringify({
    event: "touchTap",
    action,
    context,
    device: "n4test",
    payload: {
      settings: { tapAction: "reset", longPressAction: "page.cycle" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
      tapPos: [100, 50],
      hold: false,
    },
  }));

  const untilTap = Date.now() + 8000;
  while (Date.now() < untilTap && !lrCmds.includes("lr.slider.reset")) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(lrCmds.includes("lr.slider.reset"), true, lrCmds.join(","));

  sock.send(JSON.stringify({
    event: "touchTap",
    action,
    context,
    device: "n4test",
    payload: {
      settings: { tapAction: "reset", longPressAction: "page.cycle" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
      tapPos: [100, 50],
      hold: true,
    },
  }));
  const untilHold = Date.now() + 8000;
  while (Date.now() < untilHold && !lrCmds.includes("lr.page.cycle")) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(lrCmds.includes("lr.page.cycle"), true, lrCmds.join(","));

  const pageCycles = () => lrCmds.filter((c) => c === "lr.page.cycle").length;
  const cyclesBefore = pageCycles();
  const udp = dgram.createSocket("udp4");
  udp.send(
    Buffer.from(
      JSON.stringify({
        v: 1,
        src: "opendeck-akp05",
        type: "swipe",
        device: "n4test",
        direction: "left",
      }),
    ),
    cfg.stripSwipePort,
    "127.0.0.1",
  );
  const untilSwipe = Date.now() + 8000;
  while (Date.now() < untilSwipe && pageCycles() <= cyclesBefore) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(pageCycles() > cyclesBefore, true, lrCmds.join(","));

  const psContext = "n4test.main.Encoder.1.0";
  const psAction = `${ACTION_PREFIX}.ps.dial.size`;
  sock.send(JSON.stringify({
    event: "willAppear",
    action: psAction,
    context: psContext,
    device: "n4test",
    payload: {
      settings: {
        tapAction: "reset",
        longPressAction: "toggle",
        swipeLeftAction: "ps.undo",
        swipeRightAction: "ps.redo",
      },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));
  await new Promise((r) => setTimeout(r, 150));
  udp.send(
    Buffer.from(
      JSON.stringify({
        v: 1,
        src: "opendeck-akp05",
        type: "swipe",
        device: "n4test",
        direction: "left",
      }),
    ),
    cfg.stripSwipePort,
    "127.0.0.1",
  );
  const untilUndo = Date.now() + 8000;
  while (Date.now() < untilUndo && !psCmds.includes("ps.undo")) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(psCmds.includes("ps.undo"), true, psCmds.join(","));
  const untilFlash = Date.now() + 4000;
  while (
    Date.now() < untilFlash &&
    !events.some((e) =>
      e.includes("setFeedback") &&
      (e.includes("Undo") || e.includes("ps-undo.png"))
    )
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(
    events.some((e) =>
      e.includes("setFeedback") &&
      (e.includes("Undo") || e.includes("ps-undo.png"))
    ),
    true,
    events.join("\n"),
  );

  sock.send(JSON.stringify({
    event: "dialDown",
    action,
    context,
    device: "n4test",
    payload: {
      settings: { pressAction: "none", tapAction: "none" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));
  const resetsBefore = lrCmds.filter((c) => c === "lr.slider.reset").length;
  const untilPress = Date.now() + 8000;
  while (
    Date.now() < untilPress &&
    lrCmds.filter((c) => c === "lr.slider.reset").length <= resetsBefore
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(
    lrCmds.filter((c) => c === "lr.slider.reset").length > resetsBefore,
    true,
    "knob press always resets when the menu is closed",
  );

  udp.close();
  child.kill("SIGTERM");
  await child.status;
  await fake.close();
  lrSend?.destroy();
  await new Promise<void>((resolve) => lrListen.close(() => resolve()));
});
