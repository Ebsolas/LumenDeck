import { assertEquals } from "@std/assert";
import { connectWs, listenWs, type WsSocket } from "../src/shared/ws.ts";
import { encodeMessage, parseMessage } from "../src/shared/protocol.ts";
import { defaultPsState, dispatchPhotoshop } from "../src/shared/commands.ts";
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

function parseEvents(events: string[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const e of events) {
    try {
      out.push(JSON.parse(e) as Record<string, unknown>);
    } catch {
      // ignore
    }
  }
  return out;
}

netTest("picker menu open, scroll, pick, persist, reset", async () => {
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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-picker-"));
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

  const psState = defaultPsState();
  const psCmds: Array<{ cmd: string; params: Record<string, unknown> }> = [];
  let psAuthed = false;
  const tryPs = async () => {
    try {
      const ws = await connectWs("127.0.0.1", cfg.photoshopPort);
      ws.setHandlers({
        onMessage: (text) => {
          const msg = parseMessage(text);
          if (msg.type === "auth_ok") psAuthed = true;
          if (msg.type === "cmd") {
            psCmds.push({ cmd: msg.cmd, params: msg.params ?? {} });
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
  assertEquals(psAuthed, true, "mock photoshop never authenticated");

  const context = "n4test.main.Encoder.0.0";
  const action = `${ACTION_PREFIX}.ps.dial.size`;
  sock.send(JSON.stringify({
    event: "willAppear",
    action,
    context,
    device: "n4test",
    payload: {
      settings: {
        tapAction: "picker",
        functionList: "size,hardness,opacity,flow",
        menuTimeout: 5,
        swipeLeftAction: "ps.undo",
        swipeRightAction: "ps.redo",
      },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));

  const untilLayout = Date.now() + 8000;
  while (
    Date.now() < untilLayout &&
    !events.some((e) => e.includes("setFeedbackLayout") && e.includes("picker"))
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(
    events.some((e) => e.includes("setFeedbackLayout") && e.includes("picker")),
    true,
    events.join("\n"),
  );

  sock.send(JSON.stringify({
    event: "touchTap",
    action,
    context,
    device: "n4test",
    payload: {
      settings: {
        tapAction: "picker",
        functionList: "size,hardness,opacity,flow",
      },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
      hold: false,
    },
  }));

  const untilMenu = Date.now() + 8000;
  while (
    Date.now() < untilMenu &&
    !events.some((e) => e.includes("setFeedbackLayout") && e.includes("menu"))
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(
    events.some((e) => e.includes("layouts/menu.json")),
    true,
    events.join("\n"),
  );

  const cmdsBefore = psCmds.length;
  sock.send(JSON.stringify({
    event: "dialRotate",
    action,
    context,
    device: "n4test",
    payload: {
      ticks: 1,
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));
  await new Promise((r) => setTimeout(r, 300));
  assertEquals(
    psCmds.length,
    cmdsBefore,
    "turns must scroll the menu, not adjust",
  );

  const udp = dgram.createSocket("udp4");
  udp.send(
    Buffer.from(
      JSON.stringify({
        v: 1,
        src: "opendeck-akp05",
        type: "swipe",
        device: "n4test",
        direction: "right",
      }),
    ),
    cfg.stripSwipePort,
    "127.0.0.1",
  );
  await new Promise((r) => setTimeout(r, 300));
  assertEquals(
    psCmds.some((c) => c.cmd === "ps.undo" || c.cmd === "ps.redo"),
    false,
    "swipe while menu open must not undo/redo",
  );

  sock.send(JSON.stringify({
    event: "dialDown",
    action,
    context,
    device: "n4test",
    payload: {
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));

  const untilPick = Date.now() + 8000;
  while (
    Date.now() < untilPick &&
    !fs.existsSync(path.join(cfgDir, "strip-state.json"))
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const statePath = path.join(cfgDir, "strip-state.json");
  assertEquals(fs.existsSync(statePath), true, "strip-state.json not written");
  const stored = JSON.parse(fs.readFileSync(statePath, "utf8")) as {
    selections: Record<string, string>;
  };
  assertEquals(stored.selections["photoshop:ps.dial.size:0"], "opacity");

  const untilPicker = Date.now() + 8000;
  while (
    Date.now() < untilPicker &&
    !parseEvents(events).some((ev) =>
      ev.event === "setFeedbackLayout" &&
      JSON.stringify(ev).includes("picker.json") &&
      parseEvents(events).filter((x) => x.event === "setFeedbackLayout")
          .length >= 2
    )
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }

  sock.send(JSON.stringify({
    event: "dialRotate",
    action,
    context,
    device: "n4test",
    payload: {
      ticks: -1,
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));
  const untilAdj = Date.now() + 8000;
  while (
    Date.now() < untilAdj &&
    !psCmds.some((c) => c.cmd === "ps.brush.opacity.adjust")
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(
    psCmds.some((c) => c.cmd === "ps.brush.opacity.adjust"),
    true,
    psCmds.map((c) => c.cmd).join(","),
  );

  const opacityBefore = psState.opacity;
  sock.send(JSON.stringify({
    event: "dialDown",
    action,
    context,
    device: "n4test",
    payload: {
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));
  const untilReset = Date.now() + 8000;
  while (Date.now() < untilReset && psState.opacity === opacityBefore) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(psState.opacity, 100);

  udp.close();
  child.kill("SIGTERM");
  await child.status;
  await fake.close();
});
