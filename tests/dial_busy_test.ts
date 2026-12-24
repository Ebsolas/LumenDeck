import { assertEquals } from "@std/assert";
import { listenWs, type WsSocket } from "../src/shared/ws.ts";
import { defaultLrState, dispatchLightroom } from "../src/shared/commands.ts";
import { ACTION_PREFIX } from "../src/shared/catalog.ts";
import { LineBuffer, parseMessage } from "../src/shared/protocol.ts";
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

function feedbackValues(events: string[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (!e.includes("setFeedback")) continue;
    try {
      const msg = JSON.parse(e) as {
        event?: string;
        payload?: { value?: unknown };
      };
      if (msg.event !== "setFeedback") continue;
      const v = msg.payload?.value;
      if (typeof v === "string") out.push(v);
      else if (v && typeof v === "object" && "value" in v) {
        const inner = (v as { value: unknown }).value;
        if (typeof inner === "string") out.push(inner);
      }
    } catch {
      // ignore
    }
  }
  return out;
}

function sendTick(
  sock: WsSocket,
  action: string,
  context: string,
  ticks: number,
): void {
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
}

function appear(
  sock: WsSocket,
  action: string,
  context: string,
): void {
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
}

async function startPlugin(opts: {
  backend: "com" | "uxp";
  extraEnv?: Record<string, string>;
  prepare?: (cfg: ReturnType<typeof emptyConfig>) => Promise<void>;
}): Promise<{
  events: string[];
  sock: WsSocket;
  child: Deno.ChildProcess;
  fake: Awaited<ReturnType<typeof listenWs>>;
  cfg: ReturnType<typeof emptyConfig>;
}> {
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

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-busy-"));
  const cwd = path.join(tmp, "cwd");
  const cfgDir = path.join(tmp, "cfg");
  fs.mkdirSync(cwd);
  fs.mkdirSync(cfgDir);
  const cfg = emptyConfig();
  cfg.photoshopBackend = opts.backend;
  cfg.photoshopPort = await freePort();
  cfg.lightroomPort = await freePort();
  cfg.lightroomListenPort = await freePort();
  cfg.stripSwipePort = 0;
  if (opts.prepare) await opts.prepare(cfg);
  saveConfig(cfg, cfgDir);

  const root = path.join(import.meta.dirname ?? ".", "..");
  const fakeHelper = path.join(root, "tests", "fake_ps_helper.ts");
  const env: Record<string, string> = {
    ...Deno.env.toObject(),
    LUMENDECK_CONFIG_DIR: cfgDir,
    ...(opts.extraEnv ?? {}),
  };
  if (opts.backend === "com") {
    env.LUMENDECK_PS_FAKE_HELPER = fakeHelper;
  }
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
    env,
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  const deadline = Date.now() + 12000;
  while (
    Date.now() < deadline && !events.some((e) => e.includes("registerPlugin"))
  ) {
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!events.some((e) => e.includes("registerPlugin")) || !box.ws) {
    child.kill("SIGTERM");
    await fake.close();
    throw new Error("plugin never connected");
  }
  return { events, sock: box.ws, child, fake, cfg };
}

async function stopPlugin(
  child: Deno.ChildProcess,
  fake: Awaited<ReturnType<typeof listenWs>>,
): Promise<void> {
  child.kill("SIGTERM");
  await child.status;
  await fake.close();
}

netTest(
  "busy ticks coalesce to one apply and strip shows pending",
  async () => {
    const { events, sock, child, fake } = await startPlugin({
      backend: "com",
      extraEnv: {
        FAKE_PS_BUSY_COUNT: "3",
        FAKE_PS_BUSY_DELAY_MS: "40",
      },
    });

    const context = "n4test.main.Encoder.0.0";
    const action = `${ACTION_PREFIX}.ps.dial.size`;
    appear(sock, action, context);
    await new Promise((r) => setTimeout(r, 400));

    sendTick(sock, action, context, 1);
    for (let i = 0; i < 10; i++) sendTick(sock, action, context, 1);

    const until = Date.now() + 8000;
    let settled = "";
    let sawPending = false;
    while (Date.now() < until) {
      const vals = feedbackValues(events);
      if (vals.some((v) => v.endsWith("~"))) sawPending = true;
      const last = vals.filter((v) => /^\d+$/.test(v)).at(-1);
      if (last === "31") {
        settled = last;
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    await new Promise((r) => setTimeout(r, 300));

    const vals = feedbackValues(events);
    assertEquals(
      sawPending || vals.some((v) => v.endsWith("~")),
      true,
      `expected pending mark, got ${JSON.stringify(vals)}`,
    );
    assertEquals(
      settled === "31" || vals.filter((v) => /^\d+$/.test(v)).at(-1) === "31",
      true,
      `expected final 31, got ${JSON.stringify(vals)}`,
    );
    assertEquals(
      events.some((e) => e.includes("showAlert")),
      false,
      events.join("\n"),
    );

    await stopPlugin(child, fake);
  },
);

netTest("quick Photoshop turn does not show pending mark", async () => {
  const { events, sock, child, fake } = await startPlugin({
    backend: "com",
    extraEnv: {
      FAKE_PS_BUSY_COUNT: "0",
    },
  });

  const context = "n4test.main.Encoder.0.0";
  const action = `${ACTION_PREFIX}.ps.dial.size`;
  appear(sock, action, context);
  await new Promise((r) => setTimeout(r, 500));

  sendTick(sock, action, context, 1);

  const until = Date.now() + 5000;
  let settled = "";
  while (Date.now() < until) {
    const vals = feedbackValues(events);
    const last = vals.filter((v) => /^\d+$/.test(v)).at(-1);
    if (last === "21") {
      settled = last;
      break;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 250));

  const vals = feedbackValues(events);
  assertEquals(settled, "21", `expected final 21, got ${JSON.stringify(vals)}`);
  assertEquals(
    vals.some((v) => v.endsWith("~")),
    false,
    `expected no pending mark on a quick turn, got ${JSON.stringify(vals)}`,
  );

  await stopPlugin(child, fake);
});

netTest("Lightroom turn never shows pending mark", async () => {
  const lrState = defaultLrState();
  const sendLine = (s: net.Socket, obj: unknown) => {
    s.write(`${JSON.stringify(obj)}\n`);
  };
  let lrSend: net.Socket | null = null;
  const lrListen = net.createServer();
  lrListen.on("connection", (s) => {
    s.setEncoding("utf8");
    const buf = new LineBuffer();
    s.on("data", (chunk: string) => {
      for (const line of buf.push(chunk)) {
        let msg;
        try {
          msg = parseMessage(line);
        } catch {
          continue;
        }
        if (msg.type === "cmd" && lrSend) {
          setTimeout(() => {
            const result = dispatchLightroom(
              lrState,
              msg.cmd,
              msg.params ?? {},
            );
            sendLine(lrSend!, {
              v: 1,
              type: "result",
              id: msg.id,
              ok: result.ok,
              data: result.ok ? result.data : undefined,
              error: result.ok ? undefined : result.error,
            });
          }, 250);
        }
      }
    });
  });

  const { events, sock, child, fake, cfg } = await startPlugin({
    backend: "uxp",
    prepare: async (next) => {
      await new Promise<void>((resolve, reject) => {
        lrListen.on("error", reject);
        lrListen.listen(next.lightroomListenPort, "127.0.0.1", () => resolve());
      });
    },
  });

  try {
    const connectUntil = Date.now() + 8000;
    while (Date.now() < connectUntil && !lrSend) {
      try {
        lrSend = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.connect({ host: "127.0.0.1", port: cfg.lightroomPort });
          s.on("connect", () => resolve(s));
          s.on("error", reject);
        });
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    if (!lrSend) throw new Error("never connected to plugin Lightroom port");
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
    appear(sock, action, context);
    await new Promise((r) => setTimeout(r, 400));

    sendTick(sock, action, context, 1);
    await new Promise((r) => setTimeout(r, 600));

    const vals = feedbackValues(events);
    assertEquals(
      vals.some((v) => v.endsWith("~")),
      false,
      `Lightroom must never show pending mark, got ${JSON.stringify(vals)}`,
    );
    assertEquals(
      events.some((e) => e.includes("showAlert")),
      false,
      events.join("\n"),
    );
  } finally {
    await stopPlugin(child, fake);
    lrSend?.destroy();
    await new Promise<void>((resolve) => lrListen.close(() => resolve()));
  }
});
