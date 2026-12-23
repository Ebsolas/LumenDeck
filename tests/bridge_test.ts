import { assertEquals, assertRejects } from "@std/assert";
import { BridgeHub } from "../src/plugin/bridge.ts";
import { connectWs } from "../src/shared/ws.ts";
import {
  encodeLine,
  encodeMessage,
  LineBuffer,
  parseMessage,
} from "../src/shared/protocol.ts";
import { emptyConfig, type LumenConfig } from "../src/shared/config.ts";
import * as net from "node:net";
import { defaultPsState, dispatchPhotoshop } from "../src/shared/commands.ts";
import { netTest } from "./async_net.ts";

function cfg(): LumenConfig {
  return {
    ...emptyConfig(),
    token: "a".repeat(32),
    photoshopPort: 0,
    lightroomPort: 0,
    lightroomListenPort: 0,
  };
}

function waitText(
  timeoutMs: number,
  label: string,
): { promise: Promise<string>; resolve: (s: string) => void } {
  let resolve!: (s: string) => void;
  const promise = new Promise<string>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${label} timeout`)), timeoutMs);
    resolve = (s: string) => {
      clearTimeout(t);
      res(s);
    };
  });
  return { promise, resolve };
}

netTest(
  "photoshop auth: missing and bad token rejected, good accepted",
  async () => {
    const c = cfg();
    const states: string[] = [];
    const hub = new BridgeHub(c, {
      onState: () => {},
      onClient: (app, on) => states.push(`${app}:${on}`),
    });
    await hub.start();

    async function once(
      token: string,
      app: "photoshop" | "lightroom-classic" | "ping",
    ): Promise<string> {
      return await new Promise<string>((resolve, reject) => {
        const t = setTimeout(
          () => reject(new Error("auth wait timeout")),
          4000,
        );
        connectWs("127.0.0.1", hub.photoshopPort, {
          onMessage: (text) => {
            clearTimeout(t);
            resolve(text);
          },
          onError: (e) => {
            clearTimeout(t);
            reject(e);
          },
        }).then((ws) => {
          if (app === "ping") {
            ws.send(JSON.stringify({ v: 1, type: "ping" }));
          } else {
            ws.send(encodeMessage({ v: 1, type: "auth", token, app }));
          }
        }, reject);
      });
    }

    const badMsg = await once("nope", "photoshop");
    assertEquals(parseMessage(badMsg).type, "auth_error");
    const missingMsg = await once("x", "ping");
    assertEquals(parseMessage(missingMsg).type, "auth_error");
    const ok = await once(c.token, "photoshop");
    assertEquals(parseMessage(ok).type, "auth_ok");
    assertEquals(states.includes("photoshop:true"), true);

    await hub.stop();
  },
);

netTest("command round trip with mock photoshop", async () => {
  const c = cfg();
  const hub = new BridgeHub(c, { onState: () => {}, onClient: () => {} });
  await hub.start();
  const state = defaultPsState();
  const authed = waitText(4000, "ps auth");
  const ws = await connectWs("127.0.0.1", hub.photoshopPort, {
    onMessage: (text) => {
      const msg = parseMessage(text);
      if (msg.type === "auth_ok") {
        authed.resolve(text);
        return;
      }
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
    encodeMessage({ v: 1, type: "auth", token: c.token, app: "photoshop" }),
  );
  await authed.promise;
  const data = await hub.sendCommand("photoshop", "ps.tool.set", {
    tool: "eraser",
  });
  assertEquals(data.tool, "eraser");
  ws.close();
  await hub.stop();
});

netTest("lightroom TCP auth and reconnect", async () => {
  const c = cfg();
  const clients: boolean[] = [];
  const hub = new BridgeHub(c, {
    onState: () => {},
    onClient: (_app, on) => clients.push(on),
  });
  await hub.start();

  function lrOnce(
    token: string,
  ): Promise<{ line: string; sock: net.Socket }> {
    return new Promise((resolve, reject) => {
      const sock = net.connect({
        host: "127.0.0.1",
        port: hub.lightroomPort,
      });
      const buf = new LineBuffer();
      const t = setTimeout(() => {
        sock.destroy();
        reject(new Error("lr auth timeout"));
      }, 4000);
      sock.setEncoding("utf8");
      sock.on("data", (chunk: string) => {
        for (const line of buf.push(chunk)) {
          clearTimeout(t);
          resolve({ line, sock });
          return;
        }
      });
      sock.on("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
      sock.on("connect", () => {
        sock.write(
          encodeLine({
            v: 1,
            type: "auth",
            token,
            app: "lightroom-classic",
          }),
        );
      });
    });
  }

  const first = await lrOnce("wrong");
  assertEquals(parseMessage(first.line).type, "auth_error");
  first.sock.destroy();

  const second = await lrOnce(c.token);
  assertEquals(parseMessage(second.line).type, "auth_ok");
  second.sock.destroy();

  const until = Date.now() + 2000;
  while (Date.now() < until && !clients.includes(false)) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assertEquals(clients.includes(true), true);
  assertEquals(clients.includes(false), true);

  const third = await lrOnce(c.token);
  assertEquals(parseMessage(third.line).type, "auth_ok");
  third.sock.destroy();

  await hub.stop();
});

netTest("command fails when photoshop disconnected", async () => {
  const c = cfg();
  const hub = new BridgeHub(c, { onState: () => {}, onClient: () => {} });
  await hub.start();
  await assertRejects(() => hub.sendCommand("photoshop", "ps.undo", {}));
  await hub.stop();
});

netTest("rebind moves listeners and applies lightroomListenPort", async () => {
  const c = cfg();
  const hub = new BridgeHub(c, { onState: () => {}, onClient: () => {} });
  await hub.start();
  const oldPs = hub.photoshopPort;
  const oldLr = hub.lightroomPort;

  const lrListen = await new Promise<net.Server>((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => resolve(s));
    s.on("error", reject);
  });
  const listenPort = (lrListen.address() as net.AddressInfo).port;
  const gotCmd = new Promise<void>((resolve) => {
    lrListen.once("connection", (sock) => {
      sock.once("data", () => resolve());
    });
  });

  await hub.rebind({
    ...c,
    photoshopPort: 0,
    lightroomPort: 0,
    lightroomListenPort: listenPort,
  });
  const newPs = hub.photoshopPort;
  assertEquals(newPs > 0, true);
  const ws = await connectWs("127.0.0.1", newPs);
  const reply = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("rebind auth timeout")), 4000);
    ws.setHandlers({
      onMessage: (text) => {
        clearTimeout(t);
        resolve(text);
      },
    });
    ws.send(
      encodeMessage({ v: 1, type: "auth", token: c.token, app: "photoshop" }),
    );
  });
  assertEquals(parseMessage(reply).type, "auth_ok");
  ws.close();

  await Promise.race([
    gotCmd,
    new Promise((_, rej) =>
      setTimeout(() => rej(new Error("lr listen not connected")), 4000)
    ),
  ]);

  if (oldPs !== newPs) {
    let oldStillOpen = false;
    try {
      const stale = await connectWs("127.0.0.1", oldPs);
      stale.close();
      oldStillOpen = true;
    } catch {
      oldStillOpen = false;
    }
    assertEquals(oldStillOpen, false);
  }
  void oldLr;
  await hub.stop();
  lrListen.close();
});
