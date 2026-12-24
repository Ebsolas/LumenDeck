import { assertEquals } from "@std/assert";
import { listenWs, type WsSocket } from "../src/shared/ws.ts";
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

netTest(
  "busy ticks coalesce to one apply and strip shows pending",
  async () => {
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
    cfg.photoshopBackend = "com";
    cfg.photoshopPort = await freePort();
    cfg.lightroomPort = await freePort();
    cfg.lightroomListenPort = await freePort();
    cfg.stripSwipePort = 0;
    saveConfig(cfg, cfgDir);

    const root = path.join(import.meta.dirname ?? ".", "..");
    const fakeHelper = path.join(root, "tests", "fake_ps_helper.ts");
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
      env: {
        ...Deno.env.toObject(),
        LUMENDECK_CONFIG_DIR: cfgDir,
        LUMENDECK_PS_FAKE_HELPER: fakeHelper,
        FAKE_PS_BUSY_COUNT: "3",
        FAKE_PS_BUSY_DELAY_MS: "40",
      },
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

    await new Promise((r) => setTimeout(r, 400));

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
    for (let i = 0; i < 10; i++) sendTick(1);

    const until = Date.now() + 8000;
    let settled = "";
    while (Date.now() < until) {
      const vals = feedbackValues(events);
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
      vals.some((v) => v.endsWith("~")),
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

    child.kill("SIGTERM");
    await child.status;
    await fake.close();
  },
);
