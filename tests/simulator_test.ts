import { assertEquals } from "@std/assert";
import { BridgeHub } from "../src/plugin/bridge.ts";
import { emptyConfig, saveConfig } from "../src/shared/config.ts";
import { startSimulator } from "../src/simulator/main.ts";
import { netTest } from "./async_net.ts";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { URL } from "node:url";
import { Buffer } from "node:buffer";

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

async function wait(
  timeoutMs: number,
  label: string,
  ok: () => boolean | Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${label} timeout`);
}

function request(opts: {
  origin: string;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; text: string }> {
  const u = new URL(opts.path, opts.origin);
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body) {
    headers["Content-Length"] = String(Buffer.byteLength(opts.body));
  }
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: u.hostname,
      port: Number(u.port),
      path: u.pathname,
      method: opts.method ?? "GET",
      headers,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: res.statusCode ?? 0,
          text: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.setTimeout(4000, () => {
      req.destroy(new Error("request timeout"));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

netTest(
  "simulator speaks the real protocol and keeps the token off the UI",
  async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-sim-"));
    const cfgDir = path.join(tmp, "cfg");
    fs.mkdirSync(cfgDir);
    const cfg = emptyConfig();
    cfg.photoshopBackend = "uxp";
    cfg.token = "simulator-test-token-do-not-leak-0123456789abcdef";
    cfg.photoshopPort = await freePort();
    cfg.lightroomPort = await freePort();
    cfg.lightroomListenPort = await freePort();
    cfg.stripSwipePort = 0;
    saveConfig(cfg, cfgDir);
    const logPath = path.join(tmp, "simulator.log");

    const hub = new BridgeHub(cfg, {
      onState: () => {},
      onClient: () => {},
    });
    await hub.start();

    const uiPort = await freePort();
    const sim = await startSimulator({
      configDir: cfgDir,
      uiPort,
      logPath,
      console: false,
    });

    try {
      await wait(15000, "photoshop client", () => hub.photoshopConnected);
      await wait(15000, "lightroom client", () => hub.lightroomConnected);
      await wait(15000, "simulator UI", async () => {
        try {
          const r = await request({
            origin: sim.origin,
            path: "/api/state",
            headers: { "X-CSRF-Token": sim.csrf },
          });
          if (r.status !== 200) return false;
          const s = JSON.parse(r.text) as {
            connected: { photoshop: boolean; lightroom: boolean };
          };
          return s.connected.photoshop && s.connected.lightroom;
        } catch {
          return false;
        }
      });

      const size = await hub.sendCommand("photoshop", "ps.brush.size.set", {
        value: 42,
      });
      assertEquals(size.brushSize, 42);

      const lr = await hub.sendCommand("lightroom-classic", "lr.slider.set", {
        param: "exposure",
        value: 1.25,
      });
      const values = lr.values as Record<string, number>;
      assertEquals(values.exposure, 1.25);

      await wait(4000, "log has both commands", () => {
        const text = fs.readFileSync(logPath, "utf8");
        return text.includes("ps.brush.size.set") &&
          text.includes("lr.slider.set");
      });
      const logText = fs.readFileSync(logPath, "utf8");
      assertEquals(logText.includes(cfg.token), false);

      const html = await request({ origin: sim.origin, path: "/" });
      assertEquals(html.status, 200);
      assertEquals(html.text.includes(cfg.token), false);
      assertEquals(html.text.includes(sim.csrf), true);

      const noCsrf = await request({ origin: sim.origin, path: "/api/state" });
      assertEquals(noCsrf.status, 403);

      const stateRes = await request({
        origin: sim.origin,
        path: "/api/state",
        headers: { "X-CSRF-Token": sim.csrf },
      });
      assertEquals(stateRes.status, 200);
      assertEquals(stateRes.text.includes(cfg.token), false);
      const state = JSON.parse(stateRes.text) as {
        ps: { brushSize: number };
        lr: { values: { exposure: number } };
      };
      assertEquals(state.ps.brushSize, 42);
      assertEquals(state.lr.values.exposure, 1.25);

      const body99 = JSON.stringify({
        app: "photoshop",
        id: "brushSize",
        value: 99,
      });
      const badCsrf = await request({
        origin: sim.origin,
        path: "/api/set",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": "nope",
        },
        body: body99,
      });
      assertEquals(badCsrf.status, 403);

      const evil = await request({
        origin: sim.origin,
        path: "/api/set",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": sim.csrf,
          Origin: "http://evil.example",
        },
        body: body99,
      });
      assertEquals(evil.status, 403);

      const setOk = await request({
        origin: sim.origin,
        path: "/api/set",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": sim.csrf,
        },
        body: JSON.stringify({
          app: "photoshop",
          id: "opacity",
          value: 55,
        }),
      });
      assertEquals(setOk.status, 200);
      const after = JSON.parse(setOk.text) as { ps: { opacity: number } };
      assertEquals(after.ps.opacity, 55);
      assertEquals(setOk.text.includes(cfg.token), false);
    } finally {
      await sim.stop();
      await hub.stop();
    }
  },
);
