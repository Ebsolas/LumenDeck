import { assertEquals } from "@std/assert";
import {
  BIND_HOST,
  isLoopbackAddress,
  refuseNonLocal,
} from "../src/shared/netutil.ts";
import {
  checkToken,
  encodeMessage,
  parseMessage,
} from "../src/shared/protocol.ts";
import { connectWs, listenWs } from "../src/shared/ws.ts";
import { generateToken, normalizeConfig } from "../src/shared/config.ts";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import { loadOrCreateConfig, saveConfig } from "../src/shared/config.ts";
import { netTest } from "./async_net.ts";

Deno.test("loopback detection", () => {
  assertEquals(isLoopbackAddress("127.0.0.1"), true);
  assertEquals(isLoopbackAddress("::1"), true);
  assertEquals(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assertEquals(isLoopbackAddress("8.8.8.8"), false);
  assertEquals(refuseNonLocal("10.0.0.5") !== null, true);
  assertEquals(refuseNonLocal("127.0.0.1"), null);
  assertEquals(BIND_HOST, "127.0.0.1");
});

Deno.test({
  name: "websocket echo on localhost",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const server = await listenWs(0, (ws) => {
      ws.setHandlers({
        onMessage: (t) => ws.send(t),
      });
    });
    assertEquals(server.host, "127.0.0.1");
    const client = await connectWs("127.0.0.1", server.port);
    const got = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("echo timeout")), 3000);
      client.setHandlers({
        onMessage: (text) => {
          clearTimeout(t);
          resolve(text);
        },
        onError: (e) => reject(e),
      });
      client.send("hello");
    });
    assertEquals(got, "hello");
    client.close();
    await server.close();
  },
});

Deno.test("auth helpers", () => {
  const token = generateToken();
  assertEquals(token.length, 64);
  assertEquals(checkToken(token, token), true);
  const msg = parseMessage(
    encodeMessage({ v: 1, type: "auth", token, app: "photoshop" }),
  );
  assertEquals(msg.type, "auth");
});

Deno.test("config roundtrip", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-"));
  const { config, created } = loadOrCreateConfig(dir);
  assertEquals(created, true);
  assertEquals(config.photoshopPort, 19841);
  config.photoshopPort = 19999;
  saveConfig(config, dir);
  const again = loadOrCreateConfig(dir);
  assertEquals(again.created, false);
  assertEquals(again.config.photoshopPort, 19999);
  assertEquals(normalizeConfig({ token: "x" }).photoshopPort, 19841);
});

netTest("TCP bind is loopback only", async () => {
  const server = net.createServer();
  await new Promise<void>((res) => server.listen(0, BIND_HOST, () => res()));
  const addr = server.address() as net.AddressInfo;
  assertEquals(addr.address, "127.0.0.1");
  await new Promise<void>((res) => server.close(() => res()));
});
