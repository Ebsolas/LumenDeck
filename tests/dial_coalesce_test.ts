import { assertEquals } from "@std/assert";
import { connectWs, listenWs, type WsSocket } from "../src/shared/ws.ts";
import { encodeMessage, parseMessage } from "../src/shared/protocol.ts";
import { defaultPsState, dispatchPhotoshop } from "../src/shared/commands.ts";
import { ACTION_PREFIX } from "../src/shared/catalog.ts";
import * as net from "node:net";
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

netTest("dial ticks coalesce into one follow-up command", async () => {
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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-dial-"));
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

  const context = "n4test.main.Encoder.0.0";
  const action = `${ACTION_PREFIX}.ps.dial.size`;
  sock.send(JSON.stringify({
    event: "willAppear",
    action,
    context,
    device: "n4test",
    payload: {
      settings: {},
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  }));

  const state = defaultPsState();
  const seen: Array<{ cmd: string; ticks: number }> = [];
  let authed = false;
  const tryConnect = async () => {
    try {
      const ws = await connectWs("127.0.0.1", cfg.photoshopPort);
      ws.setHandlers({
        onMessage: async (text) => {
          const msg = parseMessage(text);
          if (msg.type === "auth_ok") authed = true;
          if (msg.type === "cmd") {
            seen.push({
              cmd: msg.cmd,
              ticks: Number(msg.params?.ticks ?? 0),
            });
            await new Promise((r) => setTimeout(r, 400));
            const result = dispatchPhotoshop(
              state,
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
  for (let i = 0; i < 80 && !authed; i++) {
    await tryConnect();
    if (!authed) await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(authed, true, "mock photoshop never authenticated");

  const sendTick = (ticks: number) => {
    sock.send(JSON.stringify({
      event: "dialRotate",
      action,
      context,
      device: "n4test",
      payload: {
        settings: {},
        ticks,
        controller: "Encoder",
      },
    }));
  };

  sendTick(1);
  const untilFirst = Date.now() + 4000;
  while (Date.now() < untilFirst && seen.length < 1) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assertEquals(seen.length, 1, `first call missing: ${JSON.stringify(seen)}`);

  for (let i = 0; i < 10; i++) sendTick(1);
  const untilDone = Date.now() + 8000;
  while (Date.now() < untilDone && seen.length < 2) {
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 500));

  assertEquals(seen.length, 2, JSON.stringify(seen));
  assertEquals(seen[0].cmd, "ps.brush.size.adjust");
  assertEquals(seen[0].ticks, 1);
  assertEquals(seen[1].cmd, "ps.brush.size.adjust");
  assertEquals(seen[1].ticks, 10);
  assertEquals(
    events.some((e) => e.includes("showAlert")),
    false,
    events.join("\n"),
  );
  assertEquals(
    events.some((e) => e.includes("showOk")),
    false,
    events.join("\n"),
  );

  child.kill("SIGTERM");
  await child.status;
  await fake.close();
});
