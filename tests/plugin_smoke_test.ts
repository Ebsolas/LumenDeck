import { assertEquals } from "@std/assert";
import { listenWs } from "../src/shared/ws.ts";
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

netTest("plugin registers and round-trips a key event", async () => {
  const od = await listenWs(0, () => {});
  // re-listen by wrapping accept in our own server: close and use a dedicated fake
  await od.close();

  const events: string[] = [];
  let pluginSock: { send: (s: string) => void } | null = null;
  const fake = await listenWs(0, (ws) => {
    pluginSock = ws;
    ws.setHandlers({
      onMessage: (text) => {
        events.push(text);
        const msg = JSON.parse(text) as { event?: string };
        if (msg.event === "registerPlugin") {
          ws.send(JSON.stringify({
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
          ws.send(JSON.stringify({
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
        }
      },
    });
  });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-smoke-"));
  const cfg = emptyConfig();
  const psPort = await new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address() as net.AddressInfo;
      s.close(() => resolve(a.port));
    });
    s.on("error", reject);
  });
  const lrPort = psPort + 1;
  const listenPort = psPort + 2;
  cfg.photoshopPort = psPort;
  cfg.lightroomPort = lrPort;
  cfg.lightroomListenPort = listenPort;
  saveConfig(cfg, tmp);

  const root = path.join(import.meta.dirname ?? ".", "..");
  const cmd = new Deno.Command("deno", {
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
    env: { ...Deno.env.toObject(), LUMENDECK_CONFIG_DIR: tmp },
    stdout: "piped",
    stderr: "piped",
  });
  const child = cmd.spawn();

  const deadline = Date.now() + 8000;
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

  // mock photoshop so the keyDown can succeed
  const { connectWs } = await import("../src/shared/ws.ts");
  const state = defaultPsState();
  let connected = false;
  const tryConnect = async () => {
    try {
      const ws = await connectWs("127.0.0.1", cfg.photoshopPort);
      ws.setHandlers({
        onMessage: (text) => {
          const msg = parseMessage(text);
          if (msg.type === "cmd") {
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
  for (let i = 0; i < 40 && !connected; i++) {
    await tryConnect();
    if (!connected) await new Promise((r) => setTimeout(r, 50));
  }

  const until = Date.now() + 5000;
  while (
    Date.now() < until &&
    !events.some((e) =>
      e.includes("showOk") || e.includes("showAlert") || e.includes("setTitle")
    )
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const roundTrip = events.some((e) =>
    e.includes("showOk") || e.includes("showAlert") || e.includes("setTitle") ||
    e.includes("setFeedback")
  );
  assertEquals(roundTrip, true, events.join("\n"));
  void pluginSock;

  child.kill("SIGTERM");
  await child.status;
  await fake.close();
});
