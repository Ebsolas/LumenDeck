import * as net from "node:net";
import * as crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { BIND_HOST, refuseNonLocal } from "./netutil.ts";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export type WsHandlers = {
  onMessage?: (text: string) => void;
  onClose?: () => void;
  onError?: (err: Error) => void;
};

export class WsSocket {
  #sock: net.Socket;
  #buf = Buffer.alloc(0);
  #handlers: WsHandlers;
  #client: boolean;
  #closed = false;

  constructor(sock: net.Socket, handlers: WsHandlers, client: boolean) {
    this.#sock = sock;
    this.#handlers = handlers;
    this.#client = client;
    sock.on("data", (d) => this.#onData(d));
    sock.on("close", () => this.#emitClose());
    sock.on("error", (e) => this.#handlers.onError?.(e));
  }

  setHandlers(handlers: WsHandlers): void {
    this.#handlers = { ...this.#handlers, ...handlers };
  }

  get remoteAddress(): string | undefined {
    return this.#sock.remoteAddress;
  }

  send(text: string): void {
    if (this.#closed) return;
    this.#sock.write(encodeFrame(1, Buffer.from(text, "utf8"), this.#client));
  }

  ping(): void {
    if (this.#closed) return;
    this.#sock.write(encodeFrame(9, Buffer.alloc(0), this.#client));
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#sock.write(encodeFrame(8, Buffer.alloc(0), this.#client));
    } catch {
      // ignore
    }
    this.#sock.end();
  }

  #emitClose(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#handlers.onClose?.();
  }

  #onData(chunk: Buffer): void {
    this.#buf = Buffer.concat([this.#buf, chunk]);
    let guard = 0;
    while (true) {
      if (++guard > 10000) throw new Error("ws frame loop");
      const parsed = decodeFrame(this.#buf);
      if (!parsed) return;
      this.#buf = Buffer.from(parsed.rest);
      const { opcode, payload } = parsed;
      if (opcode === 1) {
        this.#handlers.onMessage?.(payload.toString("utf8"));
      } else if (opcode === 8) {
        this.close();
      } else if (opcode === 9) {
        this.#sock.write(encodeFrame(10, payload, this.#client));
      }
    }
  }
}

export function acceptKey(key: string): string {
  return crypto.createHash("sha1").update(key + GUID).digest("base64");
}

function encodeFrame(opcode: number, payload: Buffer, mask: boolean): Buffer {
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len <= 65535) headerLen += 2;
  else if (len > 65535) headerLen += 8;
  if (mask) headerLen += 4;
  const buf = Buffer.alloc(headerLen + len);
  buf[0] = 0x80 | opcode;
  let offset = 2;
  if (len < 126) {
    buf[1] = (mask ? 0x80 : 0) | len;
  } else if (len <= 65535) {
    buf[1] = (mask ? 0x80 : 0) | 126;
    buf.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    buf[1] = (mask ? 0x80 : 0) | 127;
    buf.writeUInt32BE(0, 2);
    buf.writeUInt32BE(len, 6);
    offset = 10;
  }
  let data = payload;
  if (mask) {
    const m = crypto.randomBytes(4);
    m.copy(buf, offset);
    offset += 4;
    data = Buffer.from(payload);
    for (let i = 0; i < data.length; i++) data[i] ^= m[i & 3];
  }
  data.copy(buf, offset);
  return buf;
}

function decodeFrame(
  buf: Buffer,
): { opcode: number; payload: Buffer; rest: Buffer } | null {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    const hi = buf.readUInt32BE(2);
    const lo = buf.readUInt32BE(6);
    if (hi !== 0 || lo > 1024 * 1024) throw new Error("frame too large");
    len = lo;
    offset = 10;
  }
  if (masked) offset += 4;
  if (buf.length < offset + len) return null;
  let payload = buf.subarray(offset, offset + len);
  if (masked) {
    const m = buf.subarray(offset - 4, offset);
    payload = Buffer.from(payload);
    for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
  }
  return { opcode, payload, rest: buf.subarray(offset + len) };
}

export function connectWs(
  host: string,
  port: number,
  handlers: WsHandlers = {},
): Promise<WsSocket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error("websocket connect timeout"));
    }, 5000);
    const fail = (err: Error) => {
      clearTimeout(timer);
      sock.destroy();
      reject(err);
    };
    sock.on("error", fail);
    sock.on("connect", () => {
      const key = crypto.randomBytes(16).toString("base64");
      const req = [
        "GET / HTTP/1.1",
        `Host: ${host}:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
        "",
        "",
      ].join("\r\n");
      sock.write(req);
      let buf = Buffer.alloc(0);
      const onData = (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        sock.off("data", onData);
        const head = buf.subarray(0, idx).toString("utf8");
        const rest = buf.subarray(idx + 4);
        if (!/101/.test(head.split("\r\n")[0] ?? "")) {
          fail(
            new Error(`websocket handshake failed: ${head.split("\r\n")[0]}`),
          );
          return;
        }
        clearTimeout(timer);
        sock.off("error", fail);
        const ws = new WsSocket(sock, handlers, true);
        if (rest.length) sock.emit("data", rest);
        resolve(ws);
      };
      sock.on("data", onData);
    });
  });
}

export type WsServer = {
  port: number;
  host: string;
  close: () => Promise<void>;
  address: () => net.AddressInfo;
};

export function listenWs(
  port: number,
  onClient: (ws: WsSocket, reqUrl: string) => void,
  host = BIND_HOST,
): Promise<WsServer> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<net.Socket>();
    const server = net.createServer((sock) => {
      sockets.add(sock);
      sock.on("close", () => sockets.delete(sock));
      const refused = refuseNonLocal(sock.remoteAddress);
      if (refused) {
        sock.destroy();
        return;
      }
      let buf = Buffer.alloc(0);
      const onData = (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        sock.off("data", onData);
        const head = buf.subarray(0, idx).toString("utf8");
        const rest = buf.subarray(idx + 4);
        const lines = head.split("\r\n");
        const reqLine = lines[0] ?? "";
        const headers: Record<string, string> = {};
        for (const line of lines.slice(1)) {
          const c = line.indexOf(":");
          if (c > 0) {
            headers[line.slice(0, c).trim().toLowerCase()] = line.slice(c + 1)
              .trim();
          }
        }
        const key = headers["sec-websocket-key"];
        if (!key) {
          sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
          return;
        }
        const accept = acceptKey(key);
        sock.write(
          [
            "HTTP/1.1 101 Switching Protocols",
            "Upgrade: websocket",
            "Connection: Upgrade",
            `Sec-WebSocket-Accept: ${accept}`,
            "",
            "",
          ].join("\r\n"),
        );
        const ws = new WsSocket(sock, {}, false);
        const url = reqLine.split(" ")[1] ?? "/";
        onClient(ws, url);
        if (rest.length) sock.emit("data", rest);
      };
      sock.on("data", onData);
      sock.on("error", () => sock.destroy());
    });
    server.on("error", reject);
    server.listen(port, host, () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        host: addr.address,
        address: () => addr,
        close: () =>
          new Promise((res, rej) => {
            for (const s of sockets) {
              try {
                s.destroy();
              } catch {
                // ignore
              }
            }
            sockets.clear();
            server.close((err) => (err ? rej(err) : res()));
          }),
      });
    });
  });
}

export class OnceEmitter extends EventEmitter {}
