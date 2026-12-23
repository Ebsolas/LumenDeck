import { assertEquals } from "@std/assert";
import { listenWs, type WsSocket } from "../src/shared/ws.ts";
import { parseArgv } from "../src/plugin/opendeck.ts";
import { encodeMessage, parseMessage } from "../src/shared/protocol.ts";
import { defaultPsState, dispatchPhotoshop } from "../src/shared/commands.ts";
import { ACTION_PREFIX } from "../src/shared/catalog.ts";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import { emptyConfig, saveConfig } from "../src/shared/config.ts";
import { netTest } from "./async_net.ts";

Deno.test("parse OpenDeck argv", () => {
  const a = parseArgv([
    "-port",
    "57116",
    "-pluginUUID",
    "com.lumendeck.adobe.sdPlugin",
    "-registerEvent",
    "registerPlugin",
    "-info",
    "{}",
  ]);
  assertEquals(a.port, 57116);
  assertEquals(a.pluginUUID, "com.lumendeck.adobe.sdPlugin");
  assertEquals(a.registerEvent, "registerPlugin");
});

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

type SmokeOpts = {
  command: string;
  prefix: string[];
};

async function pluginKeyRoundTrip(opts: SmokeOpts): Promise<void> {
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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-smoke-"));
  const cwd = path.join(tmp, "cwd");
  const cfgDir = path.join(tmp, "cfg");
  fs.mkdirSync(cwd);
  fs.mkdirSync(cfgDir);
  const cfg = emptyConfig();
  cfg.photoshopBackend = "uxp";
  const psPort = await freePort();
  cfg.photoshopPort = psPort;
  cfg.lightroomPort = await freePort();
  cfg.lightroomListenPort = await freePort();
  cfg.stripSwipePort = 0;
  saveConfig(cfg, cfgDir);

  const root = path.join(import.meta.dirname ?? ".", "..");
  const repoPairing = path.join(root, "pairing.json");
  let beforeMtime = 0;
  try {
    if (fs.existsSync(repoPairing)) {
      beforeMtime = fs.statSync(repoPairing).mtimeMs;
    }
  } catch {
    beforeMtime = -1;
  }

  const child = new Deno.Command(opts.command, {
    args: [
      ...opts.prefix,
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
  assertEquals(
    events.some((e) => e.includes("registerPlugin")),
    true,
    events.join("\n"),
  );

  const sock = box.ws;
  if (!sock) throw new Error("plugin never connected to fake OpenDeck");
  sock.send(JSON.stringify({
    event: "willAppear",
    action: `${ACTION_PREFIX}.ps.undo`,
    context: "n4test.main.Keypad.0.0",
    device: "n4test",
    payload: {
      settings: {},
      coordinates: { row: 0, column: 0 },
      controller: "Keypad",
      state: 0,
      isInMultiAction: false,
    },
  }));

  const { connectWs } = await import("../src/shared/ws.ts");
  const state = defaultPsState();
  const seenCmds: string[] = [];
  let connected = false;
  let authed = false;
  const tryConnect = async () => {
    try {
      const ws = await connectWs("127.0.0.1", cfg.photoshopPort);
      ws.setHandlers({
        onMessage: (text) => {
          const msg = parseMessage(text);
          if (msg.type === "auth_ok") authed = true;
          if (msg.type === "cmd") {
            seenCmds.push(msg.cmd);
            const result = dispatchPhotoshop(state, msg.cmd, msg.params ?? {});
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
      ws.send(
        encodeMessage({
          v: 1,
          type: "auth",
          token: cfg.token,
          app: "photoshop",
        }),
      );
      connected = true;
    } catch {
      connected = false;
    }
  };
  for (let i = 0; i < 80 && !connected; i++) {
    await tryConnect();
    if (!connected) await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(connected, true, "mock photoshop never connected");
  const authUntil = Date.now() + 4000;
  while (Date.now() < authUntil && !authed) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(authed, true, "mock photoshop never authenticated");

  sock.send(JSON.stringify({
    event: "keyDown",
    action: `${ACTION_PREFIX}.ps.undo`,
    context: "n4test.main.Keypad.0.0",
    device: "n4test",
    payload: {
      settings: {},
      coordinates: { row: 0, column: 0 },
      controller: "Keypad",
      state: 0,
      isInMultiAction: false,
    },
  }));

  const until = Date.now() + 8000;
  while (Date.now() < until && !events.some((e) => e.includes("showOk"))) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assertEquals(
    events.some((e) => e.includes("showAlert")),
    false,
    events.join("\n"),
  );
  assertEquals(
    events.some((e) => e.includes("showOk")),
    true,
    events.join("\n"),
  );
  assertEquals(seenCmds.includes("ps.undo"), true, seenCmds.join(","));

  child.kill("SIGTERM");
  await child.status;
  await fake.close();

  assertEquals(fs.existsSync(path.join(cwd, "pairing.json")), false);
  assertEquals(fs.existsSync(path.join(cfgDir, "config.json")), true);
  assertEquals(fs.existsSync(path.join(cfgDir, "pairing.json")), true);
  if (beforeMtime >= 0) {
    let afterMtime = 0;
    try {
      if (fs.existsSync(repoPairing)) {
        afterMtime = fs.statSync(repoPairing).mtimeMs;
      }
    } catch {
      afterMtime = beforeMtime;
    }
    assertEquals(afterMtime, beforeMtime);
  }
}

netTest("plugin registers and round-trips a key event", async () => {
  const root = path.join(import.meta.dirname ?? ".", "..");
  await pluginKeyRoundTrip({
    command: "deno",
    prefix: ["run", "-A", path.join(root, "src/plugin/main.ts")],
  });
});

netTest("compiled linux binary round-trips a key event", async () => {
  const root = path.join(import.meta.dirname ?? ".", "..");
  const bin = path.join(root, "build/lumendeck-linux");
  if (!fs.existsSync(bin)) {
    throw new Error("build/lumendeck-linux missing; run scripts/build.ts");
  }
  await pluginKeyRoundTrip({ command: bin, prefix: [] });
});
