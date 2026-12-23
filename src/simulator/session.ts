import * as net from "node:net";
import * as fs from "node:fs";
import {
  defaultLrState,
  defaultPsState,
  dispatchLightroom,
  dispatchPhotoshop,
  type LrState,
  type PsState,
  snapshotLr,
  snapshotPs,
} from "../shared/commands.ts";
import type { LumenConfig } from "../shared/config.ts";
import {
  type BridgeMessage,
  type CmdMessage,
  encodeLine,
  encodeMessage,
  LineBuffer,
  parseMessage,
} from "../shared/protocol.ts";
import { BIND_HOST } from "../shared/netutil.ts";
import { connectWs, type WsSocket } from "../shared/ws.ts";

export type SimLog = {
  at: string;
  app: "photoshop" | "lightroom-classic";
  cmd: string;
  params: Record<string, unknown>;
};

export type SimSession = {
  config: LumenConfig;
  ps: PsState;
  lr: LrState;
  logs: SimLog[];
  logPath: string;
  connected: { photoshop: boolean; lightroom: boolean };
  onChange: () => void;
  stop: () => Promise<void>;
  pushState: () => void;
};

function stamp(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "Z");
}

function appendLog(session: SimSession, entry: SimLog): void {
  session.logs.push(entry);
  if (session.logs.length > 500) session.logs.shift();
  try {
    fs.appendFileSync(session.logPath, `${JSON.stringify(entry)}\n`, {
      encoding: "utf8",
    });
  } catch {
    // log file may be missing in some tests
  }
  session.onChange();
}

export function createSession(
  config: LumenConfig,
  logPath: string,
): SimSession {
  const session: SimSession = {
    config,
    ps: defaultPsState(),
    lr: defaultLrState(),
    logs: [],
    logPath,
    connected: { photoshop: false, lightroom: false },
    onChange: () => {},
    stop: async () => {},
    pushState: () => {},
  };
  return session;
}

export async function connectSession(session: SimSession): Promise<void> {
  let stopped = false;
  let psTimer: ReturnType<typeof setTimeout> | null = null;
  let lrTimer: ReturnType<typeof setTimeout> | null = null;

  const handleCmd = (
    app: "photoshop" | "lightroom-classic",
    msg: CmdMessage,
  ): BridgeMessage => {
    appendLog(session, {
      at: stamp(),
      app,
      cmd: msg.cmd,
      params: msg.params ?? {},
    });
    const result = app === "photoshop"
      ? dispatchPhotoshop(session.ps, msg.cmd, msg.params ?? {})
      : dispatchLightroom(session.lr, msg.cmd, msg.params ?? {});
    if (result.ok && result.data) {
      if (app === "photoshop") {
        session.ps = { ...session.ps, ...result.data } as PsState;
      }
    }
    return {
      v: 1,
      type: "result",
      id: msg.id,
      ok: result.ok,
      data: result.ok ? result.data : undefined,
      error: result.ok ? undefined : result.error,
    };
  };

  let psWs: WsSocket | null = null;
  const connectPs = async () => {
    if (stopped) return;
    try {
      const ws = await connectWs(BIND_HOST, session.config.photoshopPort);
      psWs = ws;
      ws.setHandlers({
        onMessage: (text) => {
          let msg: BridgeMessage;
          try {
            msg = parseMessage(text);
          } catch {
            return;
          }
          if (msg.type === "auth_ok") {
            session.connected.photoshop = true;
            session.onChange();
            ws.send(encodeMessage({
              v: 1,
              type: "state",
              app: "photoshop",
              data: snapshotPs(session.ps),
            }));
            return;
          }
          if (msg.type === "cmd") {
            ws.send(encodeMessage(handleCmd("photoshop", msg)));
            ws.send(encodeMessage({
              v: 1,
              type: "state",
              app: "photoshop",
              data: snapshotPs(session.ps),
            }));
            session.onChange();
          }
        },
        onClose: () => {
          session.connected.photoshop = false;
          session.onChange();
          psWs = null;
          if (!stopped) {
            psTimer = setTimeout(() => void connectPs(), 1500);
          }
        },
      });
      ws.send(encodeMessage({
        v: 1,
        type: "auth",
        token: session.config.token,
        app: "photoshop",
      }));
    } catch {
      if (!stopped) {
        psTimer = setTimeout(() => void connectPs(), 1500);
      }
    }
  };

  let lrSend: net.Socket | null = null;
  const connectLrSend = () => {
    if (stopped) return;
    const sock = net.connect({
      host: BIND_HOST,
      port: session.config.lightroomPort,
    });
    sock.setEncoding("utf8");
    sock.on("connect", () => {
      lrSend = sock;
      sock.write(encodeLine({
        v: 1,
        type: "auth",
        token: session.config.token,
        app: "lightroom-classic",
      }));
    });
    const buf = new LineBuffer();
    sock.on("data", (chunk: string) => {
      for (const line of buf.push(chunk)) {
        let msg: BridgeMessage;
        try {
          msg = parseMessage(line);
        } catch {
          continue;
        }
        if (msg.type === "auth_ok") {
          session.connected.lightroom = true;
          session.onChange();
          sock.write(encodeLine({
            v: 1,
            type: "state",
            app: "lightroom-classic",
            data: snapshotLr(session.lr),
          }));
        }
        if (msg.type === "cmd") {
          const reply = handleCmd("lightroom-classic", msg);
          sock.write(encodeLine(reply));
          sock.write(encodeLine({
            v: 1,
            type: "state",
            app: "lightroom-classic",
            data: snapshotLr(session.lr),
          }));
          session.onChange();
        }
      }
    });
    sock.on("close", () => {
      if (lrSend === sock) lrSend = null;
      session.connected.lightroom = false;
      session.onChange();
      if (!stopped) {
        lrTimer = setTimeout(connectLrSend, 1500);
      }
    });
    sock.on("error", () => sock.destroy());
  };

  const lrListen = net.createServer((sock) => {
    sock.setEncoding("utf8");
    const buf = new LineBuffer();
    sock.on("data", (chunk: string) => {
      for (const line of buf.push(chunk)) {
        let msg: BridgeMessage;
        try {
          msg = parseMessage(line);
        } catch {
          continue;
        }
        if (msg.type === "auth") continue;
        if (msg.type === "cmd") {
          const reply = handleCmd("lightroom-classic", msg);
          if (lrSend && !lrSend.destroyed) {
            lrSend.write(encodeLine(reply));
            lrSend.write(encodeLine({
              v: 1,
              type: "state",
              app: "lightroom-classic",
              data: snapshotLr(session.lr),
            }));
          }
          session.onChange();
        }
      }
    });
    sock.on("error", () => sock.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    lrListen.listen(
      session.config.lightroomListenPort,
      BIND_HOST,
      () => resolve(),
    );
    lrListen.on("error", reject);
  });
  session.pushState = () => {
    if (psWs) {
      psWs.send(encodeMessage({
        v: 1,
        type: "state",
        app: "photoshop",
        data: snapshotPs(session.ps),
      }));
    }
    if (lrSend && !lrSend.destroyed) {
      lrSend.write(encodeLine({
        v: 1,
        type: "state",
        app: "lightroom-classic",
        data: snapshotLr(session.lr),
      }));
    }
    session.onChange();
  };

  session.stop = async () => {
    stopped = true;
    if (psTimer) clearTimeout(psTimer);
    if (lrTimer) clearTimeout(lrTimer);
    psWs?.close();
    lrSend?.destroy();
    await new Promise<void>((resolve) => lrListen.close(() => resolve()));
  };

  void connectPs();
  connectLrSend();
}
