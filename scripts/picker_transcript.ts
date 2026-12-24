/** Drive the plugin with OpenDeck-style events and record strip feedback. */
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
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.env.LUMENDECK_TRANSCRIPT_OUT ??
  path.join(ROOT, "build", "simulator-transcript.txt");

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

function logLine(
  lines: string[],
  kind: string,
  obj: unknown,
): void {
  const text = typeof obj === "string" ? obj : JSON.stringify(obj);
  lines.push(`${kind} ${text}`);
}

async function main(): Promise<void> {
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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-transcript-"));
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

  const linux = path.join(ROOT, "build/lumendeck-linux");
  const useBin = fs.existsSync(linux);
  const child = new Deno.Command(
    useBin ? linux : "deno",
    {
      args: useBin
        ? [
          "-port",
          String(fake.port),
          "-pluginUUID",
          "com.lumendeck.adobe.sdPlugin",
          "-registerEvent",
          "registerPlugin",
          "-info",
          "{}",
        ]
        : [
          "run",
          "-A",
          path.join(ROOT, "src/plugin/main.ts"),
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
    },
  ).spawn();

  const untilReg = Date.now() + 15000;
  while (
    Date.now() < untilReg &&
    !events.some((e) => e.includes("registerPlugin"))
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const sock = box.ws;
  if (!sock) throw new Error("plugin never connected");

  const lines: string[] = [
    `plugin ${useBin ? linux : "deno src/plugin/main.ts"}`,
    `opendeckPort ${fake.port}`,
  ];

  const psState = defaultPsState();
  let psAuthed = false;
  const tryPs = async () => {
    try {
      const ws = await connectWs("127.0.0.1", cfg.photoshopPort);
      ws.setHandlers({
        onMessage: (text) => {
          const msg = parseMessage(text);
          if (msg.type === "auth_ok") psAuthed = true;
          if (msg.type === "cmd") {
            logLine(lines, "ps.cmd", { cmd: msg.cmd, params: msg.params });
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
    } catch {
      // retry
    }
  };
  for (let i = 0; i < 80 && !psAuthed; i++) {
    await tryPs();
    if (!psAuthed) await new Promise((r) => setTimeout(r, 50));
  }

  const sendOd = (obj: Record<string, unknown>) => {
    logLine(lines, "->", obj);
    sock.send(JSON.stringify(obj));
  };

  const snapshot = (label: string) => {
    const fresh = events.splice(0, events.length);
    logLine(lines, `# ${label}`, "");
    for (const e of fresh) {
      try {
        const ev = JSON.parse(e) as Record<string, unknown>;
        if (
          ev.event === "setFeedback" || ev.event === "setFeedbackLayout" ||
          ev.event === "showAlert"
        ) {
          logLine(lines, "<-", ev);
        }
      } catch {
        logLine(lines, "<-raw", e);
      }
    }
  };

  const ctx = "n4.sim.Encoder.0.0";
  const action = `${ACTION_PREFIX}.ps.dial.size`;
  sendOd({
    event: "willAppear",
    action,
    context: ctx,
    device: "n4sim",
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
  });
  await new Promise((r) => setTimeout(r, 200));
  snapshot("willAppear picker layout");

  sendOd({
    event: "touchTap",
    action,
    context: ctx,
    device: "n4sim",
    payload: {
      settings: {
        tapAction: "picker",
        functionList: "size,hardness,opacity,flow",
      },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
      hold: false,
    },
  });
  await new Promise((r) => setTimeout(r, 200));
  snapshot("touchTap opens menu");

  sendOd({
    event: "dialRotate",
    action,
    context: ctx,
    device: "n4sim",
    payload: {
      ticks: 1,
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  });
  await new Promise((r) => setTimeout(r, 200));
  snapshot("dialRotate scrolls menu");

  const udp = dgram.createSocket("udp4");
  logLine(lines, "udp", { type: "swipe", direction: "right" });
  udp.send(
    Buffer.from(JSON.stringify({
      v: 1,
      src: "opendeck-akp05",
      type: "swipe",
      device: "n4sim",
      direction: "right",
    })),
    cfg.stripSwipePort,
    "127.0.0.1",
  );
  await new Promise((r) => setTimeout(r, 250));
  snapshot("swipe scrolls menu");

  sendOd({
    event: "touchTap",
    action,
    context: ctx,
    device: "n4sim",
    payload: {
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
      hold: false,
    },
  });
  await new Promise((r) => setTimeout(r, 250));
  snapshot("touchTap picks");

  sendOd({
    event: "dialRotate",
    action,
    context: ctx,
    device: "n4sim",
    payload: {
      ticks: 2,
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  });
  await new Promise((r) => setTimeout(r, 250));
  snapshot("dialRotate adjusts picked function");

  sendOd({
    event: "dialDown",
    action,
    context: ctx,
    device: "n4sim",
    payload: {
      settings: { tapAction: "picker" },
      coordinates: { row: 0, column: 0 },
      controller: "Encoder",
    },
  });
  await new Promise((r) => setTimeout(r, 250));
  snapshot("dialDown resets active function");

  const statePath = path.join(cfgDir, "strip-state.json");
  if (fs.existsSync(statePath)) {
    logLine(lines, "strip-state", fs.readFileSync(statePath, "utf8").trim());
  }

  udp.close();
  child.kill("SIGTERM");
  await child.status;
  await fake.close();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join("\n") + "\n");
  process.stdout.write(`wrote ${OUT} (${useBin ? "linux bin" : "deno"})\n`);
}

import process from "node:process";

main().catch((err) => {
  process.stderr.write(String(err instanceof Error ? err.stack : err) + "\n");
  process.exit(1);
});
