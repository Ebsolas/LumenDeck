import * as net from "node:net";
import {
  type AppKind,
  type BridgeMessage,
  checkToken,
  type CmdMessage,
  encodeLine,
  encodeMessage,
  LineBuffer,
  parseMessage,
} from "../shared/protocol.ts";
import { BIND_HOST, refuseNonLocal } from "../shared/netutil.ts";
import { listenWs, type WsServer, type WsSocket } from "../shared/ws.ts";
import type { LumenConfig } from "../shared/config.ts";

export type ClientSession = {
  app: AppKind;
  send: (msg: BridgeMessage) => void;
};

export type BridgeHandlers = {
  onState: (app: AppKind, data: Record<string, unknown>) => void;
  onClient: (app: AppKind, connected: boolean) => void;
};

type Pending = {
  resolve: (v: Record<string, unknown>) => void;
  reject: (e: Error) => void;
};

export class BridgeHub {
  #config: LumenConfig;
  #handlers: BridgeHandlers;
  #ps: ClientSession | null = null;
  #lr: ClientSession | null = null;
  #pending = new Map<string, Pending>();
  #id = 1;
  #wsServer: WsServer | null = null;
  #tcpServer: net.Server | null = null;
  #tcpSocks = new Set<net.Socket>();
  #lrCmdSock: net.Socket | null = null;
  #lrReconnect: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  constructor(config: LumenConfig, handlers: BridgeHandlers) {
    this.#config = config;
    this.#handlers = handlers;
  }

  get photoshopConnected(): boolean {
    return this.#ps !== null;
  }
  get lightroomConnected(): boolean {
    return this.#lr !== null;
  }
  get photoshopPort(): number {
    return this.#wsServer?.port ?? this.#config.photoshopPort;
  }
  get lightroomPort(): number {
    const addr = this.#tcpServer?.address();
    if (addr && typeof addr === "object") return addr.port;
    return this.#config.lightroomPort;
  }

  get lightroomListenPort(): number {
    return this.#config.lightroomListenPort;
  }

  async start(): Promise<void> {
    this.#closed = false;
    if (this.#config.photoshopBackend === "uxp") {
      this.#wsServer = await listenWs(
        this.#config.photoshopPort,
        (ws) => this.#onPsSocket(ws),
      );
    }
    await this.#listenLr();
    this.#connectLrCommands();
  }

  async stop(): Promise<void> {
    this.#closed = true;
    await this.#teardown();
  }

  /** Drop current listeners and bind again, including lightroomListenPort. */
  async rebind(config: LumenConfig): Promise<void> {
    this.#closed = true;
    await this.#teardown();
    this.#config = config;
    await this.start();
  }

  async #teardown(): Promise<void> {
    if (this.#lrReconnect) {
      clearTimeout(this.#lrReconnect);
      this.#lrReconnect = null;
    }
    if (this.#lrCmdSock) {
      this.#lrCmdSock.destroy();
      this.#lrCmdSock = null;
    }
    for (const s of this.#tcpSocks) {
      try {
        s.destroy();
      } catch {
        // ignore
      }
    }
    this.#tcpSocks.clear();
    this.#ps = null;
    this.#lr = null;
    for (const p of this.#pending.values()) {
      p.reject(new Error("bridge stopped"));
    }
    this.#pending.clear();
    const tcp = this.#tcpServer;
    this.#tcpServer = null;
    const ws = this.#wsServer;
    this.#wsServer = null;
    if (ws) await ws.close();
    if (tcp) {
      await new Promise<void>((resolve) => {
        tcp.close(() => resolve());
      });
    }
  }

  sendCommand(
    app: AppKind,
    cmd: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = String(this.#id++);
    const msg: CmdMessage = { v: 1, type: "cmd", id, cmd, params };
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error("command timeout"));
      }, 8000);
      this.#pending.set(id, {
        resolve: (v) => {
          clearTimeout(t);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
      if (app === "photoshop") {
        if (!this.#ps) {
          clearTimeout(t);
          this.#pending.delete(id);
          reject(new Error("photoshop is not connected"));
          return;
        }
        this.#ps.send(msg);
      } else {
        this.sendLrDirect(msg);
      }
    });
  }

  #onPsSocket(ws: WsSocket): void {
    const refused = refuseNonLocal(ws.remoteAddress);
    if (refused) {
      ws.close();
      return;
    }
    let authed = false;
    ws.setHandlers({
      onMessage: (text) => {
        let msg: BridgeMessage;
        try {
          msg = parseMessage(text);
        } catch {
          ws.send(
            encodeMessage({ v: 1, type: "auth_error", error: "invalid json" }),
          );
          return;
        }
        if (!authed) {
          if (
            msg.type !== "auth" || msg.app !== "photoshop" ||
            !checkToken(msg.token, this.#config.token)
          ) {
            ws.send(
              encodeMessage({
                v: 1,
                type: "auth_error",
                error: "unauthorized",
              }),
            );
            return;
          }
          authed = true;
          this.#ps = {
            app: "photoshop",
            send: (m) => ws.send(encodeMessage(m)),
          };
          this.#handlers.onClient("photoshop", true);
          ws.send(encodeMessage({ v: 1, type: "auth_ok" }));
          return;
        }
        this.#handleAuthed("photoshop", msg);
      },
      onClose: () => {
        if (this.#ps) {
          this.#ps = null;
          this.#handlers.onClient("photoshop", false);
        }
      },
    });
  }

  #listenLr(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((sock) => {
        this.#tcpSocks.add(sock);
        sock.on("close", () => this.#tcpSocks.delete(sock));
        const refused = refuseNonLocal(sock.remoteAddress);
        if (refused) {
          sock.destroy();
          return;
        }
        const buf = new LineBuffer();
        let authed = false;
        const send = (m: BridgeMessage) => sock.write(encodeLine(m));
        sock.setEncoding("utf8");
        sock.on("data", (chunk: string) => {
          let lines: string[];
          try {
            lines = buf.push(chunk);
          } catch {
            sock.destroy();
            return;
          }
          for (const line of lines) {
            let msg: BridgeMessage;
            try {
              msg = parseMessage(line);
            } catch {
              send({ v: 1, type: "auth_error", error: "invalid json" });
              sock.destroy();
              return;
            }
            if (!authed) {
              if (
                msg.type !== "auth" || msg.app !== "lightroom-classic" ||
                !checkToken(msg.token, this.#config.token)
              ) {
                send({ v: 1, type: "auth_error", error: "unauthorized" });
                sock.end();
                return;
              }
              authed = true;
              this.#lr = { app: "lightroom-classic", send };
              this.#handlers.onClient("lightroom-classic", true);
              send({ v: 1, type: "auth_ok" });
              continue;
            }
            this.#handleAuthed("lightroom-classic", msg);
          }
        });
        sock.on("close", () => {
          if (this.#lr && authed) {
            this.#lr = null;
            this.#handlers.onClient("lightroom-classic", false);
          }
        });
        sock.on("error", () => sock.destroy());
      });
      server.on("error", reject);
      server.listen(this.#config.lightroomPort, BIND_HOST, () => {
        this.#tcpServer = server;
        resolve();
      });
    });
  }

  #connectLrCommands(): void {
    if (this.#closed) return;
    if (!this.#config.lightroomListenPort) return;
    const sock = net.connect({
      host: BIND_HOST,
      port: this.#config.lightroomListenPort,
    });
    sock.on("connect", () => {
      this.#lrCmdSock = sock;
      sock.write(
        encodeLine({
          v: 1,
          type: "auth",
          token: this.#config.token,
          app: "lightroom-classic",
        }),
      );
    });
    sock.on("error", () => {
      sock.destroy();
    });
    sock.on("close", () => {
      this.#lrCmdSock = null;
      if (!this.#closed) {
        this.#lrReconnect = setTimeout(() => this.#connectLrCommands(), 1500);
      }
    });
  }

  sendLrDirect(msg: BridgeMessage): void {
    if (this.#lrCmdSock && !this.#lrCmdSock.destroyed) {
      this.#lrCmdSock.write(encodeLine(msg));
    } else this.#lr?.send(msg);
  }

  #handleAuthed(app: AppKind, msg: BridgeMessage): void {
    if (msg.type === "state") this.#handlers.onState(app, msg.data);
    if (msg.type === "result") {
      const p = this.#pending.get(msg.id);
      if (!p) return;
      this.#pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.data ?? {});
      else p.reject(new Error(msg.error ?? "command failed"));
    }
    if (msg.type === "ping") {
      const session = app === "photoshop" ? this.#ps : this.#lr;
      session?.send({ v: 1, type: "pong" });
    }
  }
}
