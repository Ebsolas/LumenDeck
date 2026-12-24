import { assertEquals, assertRejects } from "@std/assert";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { BridgeHub } from "../src/plugin/bridge.ts";
import { PhotoshopComClient } from "../src/plugin/ps-com.ts";
import {
  BRUSH_PERCENT_MAX,
  BRUSH_PERCENT_MIN,
  BRUSH_SIZE_MAX,
  BRUSH_SIZE_MIN,
  photoshopCommandPlan,
  photoshopStateScript,
  PS_BLENDS_COM,
  PS_COM_COMMANDS,
  PS_TOOLS_COM,
} from "../src/plugin/ps-com-script.ts";
import {
  emptyConfig,
  loadOrCreateConfig,
  type LumenConfig,
  normalizeConfig,
  resolvePhotoshopBackend,
} from "../src/shared/config.ts";
import { COMMAND_IDS } from "../src/shared/catalog.ts";
import { netTest } from "./async_net.ts";

const root = path.join(import.meta.dirname ?? ".", "..");
const helperPs1 = path.join(root, "src/plugin/ps-com-helper.ps1");
const fakeHelper = path.join(root, "tests/fake_ps_helper.ts");

function spawnFake(env: Record<string, string> = {}) {
  return () =>
    spawn("deno", ["run", "-A", fakeHelper], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...Deno.env.toObject(), ...env },
    });
}

Deno.test("photoshop backend defaults and env override", () => {
  assertEquals(resolvePhotoshopBackend(undefined, "win32", undefined), "com");
  assertEquals(resolvePhotoshopBackend(undefined, "linux", undefined), "uxp");
  assertEquals(resolvePhotoshopBackend("uxp", "win32", undefined), "uxp");
  assertEquals(resolvePhotoshopBackend("com", "linux", undefined), "com");
  assertEquals(resolvePhotoshopBackend("nope", "win32", undefined), "com");
  assertEquals(resolvePhotoshopBackend("uxp", "win32", "com"), "com");
  assertEquals(resolvePhotoshopBackend("com", "linux", "uxp"), "uxp");
});

Deno.test("old config without photoshopBackend still loads", () => {
  const cfg = normalizeConfig({
    token: "a".repeat(32),
    photoshopPort: 19841,
    lightroomPort: 19842,
    lightroomListenPort: 19843,
  });
  assertEquals(cfg.token.length >= 16, true);
  assertEquals(cfg.photoshopPort, 19841);
  assertEquals(
    cfg.photoshopBackend === "com" || cfg.photoshopBackend === "uxp",
    true,
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-be-"));
  fs.writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({
      token: "b".repeat(32),
      photoshopPort: 19841,
      lightroomPort: 19842,
      lightroomListenPort: 19843,
    }) + "\n",
  );
  const loaded = loadOrCreateConfig(dir);
  assertEquals(loaded.created, false);
  assertEquals(loaded.config.token, "b".repeat(32));
  assertEquals(
    loaded.config.photoshopBackend === "com" ||
      loaded.config.photoshopBackend === "uxp",
    true,
  );
});

Deno.test("command translation covers every ps.* command", () => {
  const samples: Record<string, Record<string, unknown>> = {
    "ps.tool.set": { tool: "healingBrush" },
    "ps.adjustment.add": { kind: "curves" },
    "ps.canvas.flip": { axis: "horizontal" },
    "ps.action.run": { name: "Foo", set: "Set" },
    "ps.history.step": { ticks: -2 },
    "ps.zoom.set": { value: 50 },
    "ps.zoom.adjust": { ticks: 2 },
    "ps.view.rotate": { delta: 15 },
    "ps.blendMode.cycle": { delta: 1 },
    "ps.brush.size.set": { value: 40 },
    "ps.brush.size.adjust": { ticks: 3 },
    "ps.brush.hardness.set": { value: 80 },
    "ps.brush.hardness.adjust": { ticks: -1 },
    "ps.brush.opacity.set": { value: 70 },
    "ps.brush.opacity.adjust": { ticks: 1 },
    "ps.brush.flow.set": { value: 60 },
    "ps.brush.flow.adjust": { ticks: 1 },
  };
  for (const cmd of PS_COM_COMMANDS) {
    const plan = photoshopCommandPlan(cmd, samples[cmd] ?? {});
    assertEquals(plan.ok, true, `${cmd} ${!plan.ok ? plan.error : ""}`);
    if (plan.ok) {
      assertEquals(plan.script.includes("collectState"), true, cmd);
      assertEquals(plan.script.includes("stateJSON"), true, cmd);
    }
  }
  const catalogPs = COMMAND_IDS.filter((c) => c.startsWith("ps."));
  for (const cmd of catalogPs) {
    const plan = photoshopCommandPlan(
      cmd,
      samples[cmd] ?? {
        tool: "brush",
        kind: "levels",
        axis: "vertical",
        name: "Bar",
        set: "Default Actions",
      },
    );
    assertEquals(plan.ok, true, `catalog ${cmd}`);
  }
  const undo = photoshopCommandPlan("ps.undo", {});
  assertEquals(
    undo.ok && undo.script.includes("historyState") &&
      undo.script.includes("previous"),
    true,
  );
  const redo = photoshopCommandPlan("ps.redo", {});
  assertEquals(
    redo.ok && redo.script.includes("historyState") &&
      redo.script.includes("next"),
    true,
  );
  const heal = photoshopCommandPlan("ps.tool.set", { tool: "healingBrush" });
  assertEquals(
    heal.ok && heal.script.includes(PS_TOOLS_COM.healingBrush),
    true,
  );
  const merge = photoshopCommandPlan("ps.layer.mergeDown", {});
  assertEquals(merge.ok && merge.script.includes("mergeLayers"), true);
  const mask = photoshopCommandPlan("ps.layer.addMask", {});
  assertEquals(mask.ok && mask.script.includes('"mask"'), true);
  const inv = photoshopCommandPlan("ps.mask.invert", {});
  assertEquals(inv.ok && inv.script.includes("invert"), true);
  const curves = photoshopCommandPlan("ps.adjustment.add", { kind: "curves" });
  assertEquals(curves.ok && curves.script.includes("curves"), true);
  const flip = photoshopCommandPlan("ps.canvas.flip", { axis: "vertical" });
  assertEquals(flip.ok && flip.script.includes("vertical"), true);
  const play = photoshopCommandPlan("ps.action.run", {
    name: "Foo",
    set: "Set",
  });
  assertEquals(play.ok && play.script.includes("play"), true);
  const zin = photoshopCommandPlan("ps.zoom.adjust", { ticks: 2 });
  assertEquals(zin.ok && zin.script.includes("zoomIn"), true);
  const zout = photoshopCommandPlan("ps.zoom.adjust", { ticks: -1 });
  assertEquals(zout.ok && zout.script.includes("zoomOut"), true);
  const brush = photoshopCommandPlan("ps.brush.size.adjust", { ticks: 1 });
  assertEquals(
    brush.ok &&
      brush.script.includes(String(BRUSH_SIZE_MIN)) &&
      brush.script.includes(String(BRUSH_SIZE_MAX)),
    true,
  );
  const hard = photoshopCommandPlan("ps.brush.hardness.set", { value: 10 });
  assertEquals(
    hard.ok &&
      hard.script.includes(String(BRUSH_PERCENT_MIN)) &&
      hard.script.includes(String(BRUSH_PERCENT_MAX)),
    true,
  );
  const blend = photoshopCommandPlan("ps.blendMode.cycle", { delta: 1 });
  assertEquals(
    blend.ok && blend.script.includes(PS_BLENDS_COM[0]) &&
      blend.script.includes("multiply"),
    true,
  );
  const state = photoshopStateScript();
  assertEquals(state.includes("brushSize"), true);
  assertEquals(state.includes("getEnumerationType"), true);
  assertEquals(state.includes("currentToolOptions"), true);
  const zset100 = photoshopCommandPlan("ps.zoom.set", { value: 100 });
  assertEquals(zset100.ok && zset100.script.includes("actualPixels"), true);
  const zset25 = photoshopCommandPlan("ps.zoom.set", { value: 25 });
  assertEquals(
    zset25.ok && zset25.script.includes("zoomTo") &&
      zset25.script.includes("menuItemType"),
    true,
  );
  const zinMenu = photoshopCommandPlan("ps.zoom.adjust", { ticks: 1 });
  assertEquals(
    zinMenu.ok && zinMenu.script.includes("selectMenu") &&
      zinMenu.script.includes("menuItemClass"),
    true,
  );
  const brShape = photoshopCommandPlan("ps.brush.size.set", { value: 40 });
  assertEquals(brShape.ok && brShape.script.includes('c2t("Brsh")'), true);
  const opPaint = photoshopCommandPlan("ps.brush.opacity.set", { value: 90 });
  assertEquals(
    opPaint.ok && opPaint.script.includes("setToolPaint") &&
      opPaint.script.includes('c2t("T   ")'),
    true,
  );
  const rot = photoshopCommandPlan("ps.view.rotate", { delta: 15 });
  assertEquals(
    rot.ok && rot.script.includes("view rotate is not available"),
    true,
  );
  assertEquals(photoshopCommandPlan("ps.tool.set", { tool: "nope" }).ok, false);
  assertEquals(
    photoshopCommandPlan("ps.adjustment.add", { kind: "nope" }).ok,
    false,
  );
  assertEquals(
    photoshopCommandPlan("ps.action.run", { name: "" }).ok,
    false,
  );
  assertEquals(photoshopCommandPlan("ps.nope", {}).ok, false);
});

Deno.test("COM helper never launches Photoshop", () => {
  const src = fs.readFileSync(helperPs1, "utf8");
  assertEquals(/New-Object\s+-ComObject\s+Photoshop/i.test(src), false);
  assertEquals(/CreateObject\s*\(\s*['"]Photoshop/i.test(src), false);
  assertEquals(src.includes("GetActiveObject"), true);
  assertEquals(src.includes("Get-Process -Name 'Photoshop'"), true);
  assertEquals(src.includes("InvalidOperationException 'busy'"), true);
  assertEquals(src.includes("Start-Sleep -Milliseconds 200"), false);
  assertEquals(src.includes("Start-Sleep -Milliseconds 40"), true);
  assertEquals(src.includes("-2147418102"), true);
});

netTest("newline JSON framing with fake helper", async () => {
  const states: Record<string, unknown>[] = [];
  const client = new PhotoshopComClient({
    spawn: spawnFake(),
    commandTimeoutMs: 3000,
    pollMs: 30_000,
    idlePollMs: 30_000,
    handlers: { onState: (d) => states.push(d) },
  });
  client.start();
  const data = await client.sendCommand("ps.tool.set", { tool: "eraser" });
  assertEquals(data.tool, "eraser");
  assertEquals(states.some((s) => s.tool === "eraser"), true);
  await client.stop();
});

netTest("not-running handling", async () => {
  const client = new PhotoshopComClient({
    spawn: spawnFake({ FAKE_PS_RUNNING: "0" }),
    commandTimeoutMs: 3000,
    pollMs: 30_000,
    idlePollMs: 30_000,
  });
  client.start();
  await assertRejects(
    () => client.sendCommand("ps.undo", {}),
    Error,
    "not running",
  );
  await client.stop();
});

netTest("helper crash restarts", async () => {
  const client = new PhotoshopComClient({
    spawn: spawnFake(),
    commandTimeoutMs: 3000,
    pollMs: 30_000,
    idlePollMs: 30_000,
  });
  client.start();
  await assertRejects(() => client.sendRawCommand("ps.__crash", {}));
  const until = Date.now() + 4000;
  let ok = false;
  while (Date.now() < until) {
    try {
      const data = await client.sendCommand("ps.undo", {});
      assertEquals(typeof data.tool, "string");
      ok = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  assertEquals(ok, true, "helper did not restart");
  await client.stop();
});

netTest("command timeout", async () => {
  const client = new PhotoshopComClient({
    spawn: spawnFake(),
    commandTimeoutMs: 200,
    pollMs: 30_000,
    idlePollMs: 30_000,
  });
  client.start();
  await assertRejects(
    () => client.sendRawCommand("ps.__hang", {}),
    Error,
    "command timeout",
  );
  await client.stop();
});

netTest(
  "busy is a distinct error and does not restart the helper",
  async () => {
    const client = new PhotoshopComClient({
      spawn: spawnFake({ FAKE_PS_BUSY_COUNT: "2" }),
      commandTimeoutMs: 3000,
      pollMs: 30_000,
      idlePollMs: 30_000,
    });
    client.start();
    await assertRejects(
      () => client.sendCommand("ps.undo", {}),
      Error,
      "busy",
    );
    await assertRejects(
      () => client.sendCommand("ps.undo", {}),
      Error,
      "busy",
    );
    const data = await client.sendCommand("ps.undo", {});
    assertEquals(typeof data.tool, "string");
    await client.stop();
  },
);

netTest(
  "commands do not pile up while a timed-out call is still in the helper",
  async () => {
    const client = new PhotoshopComClient({
      spawn: spawnFake(),
      commandTimeoutMs: 150,
      pollMs: 30_000,
      idlePollMs: 30_000,
    });
    client.start();
    const hung = client.sendRawCommand("ps.__hang", {});
    const second = client.sendCommand("ps.undo", {});
    await assertRejects(() => hung, Error, "command timeout");
    const started = Date.now();
    const data = await second;
    assertEquals(typeof data.tool, "string");
    assertEquals(
      Date.now() - started >= 1000,
      true,
      "second command must wait for hang restart",
    );
    await client.stop();
  },
);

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

netTest("COM mode does not bind Photoshop WebSocket", async () => {
  const c: LumenConfig = {
    ...emptyConfig(),
    token: "c".repeat(32),
    photoshopBackend: "com",
    photoshopPort: await freePort(),
    lightroomPort: 0,
    lightroomListenPort: 0,
  };
  const hub = new BridgeHub(c, { onState: () => {}, onClient: () => {} });
  await hub.start();
  await assertRejects(async () => {
    await new Promise<void>((resolve, reject) => {
      const sock = net.connect({ host: "127.0.0.1", port: c.photoshopPort });
      const t = setTimeout(() => {
        sock.destroy();
        reject(new Error("connect timeout"));
      }, 400);
      sock.on("connect", () => {
        clearTimeout(t);
        sock.destroy();
        resolve();
      });
      sock.on("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
  });
  await hub.stop();
});
