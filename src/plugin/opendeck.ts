import { connectWs, type WsSocket } from "../shared/ws.ts";

export type OdEvent = {
  event: string;
  action?: string;
  context?: string;
  device?: string;
  payload?: Record<string, unknown>;
};

export type OdArgs = {
  port: number;
  pluginUUID: string;
  registerEvent: string;
  info: string;
};

export function parseArgv(argv: string[]): OdArgs {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (
      a === "-port" || a === "-pluginUUID" || a === "-registerEvent" ||
      a === "-info"
    ) {
      out[a.slice(1)] = argv[++i] ?? "";
    }
  }
  const port = Number(out.port);
  if (!Number.isInteger(port) || port <= 0) throw new Error("missing -port");
  if (!out.pluginUUID) throw new Error("missing -pluginUUID");
  return {
    port,
    pluginUUID: out.pluginUUID,
    registerEvent: out.registerEvent || "registerPlugin",
    info: out.info || "{}",
  };
}

export class OpenDeckClient {
  #ws: WsSocket;
  uuid: string;
  onEvent: (ev: OdEvent) => void = () => {};

  constructor(ws: WsSocket, uuid: string) {
    this.#ws = ws;
    this.uuid = uuid;
    ws.setHandlers({
      onMessage: (text) => {
        try {
          const ev = JSON.parse(text) as OdEvent;
          this.onEvent(ev);
        } catch {
          // ignore malformed
        }
      },
    });
  }

  static async connect(args: OdArgs): Promise<OpenDeckClient> {
    const ws = await connectWs("127.0.0.1", args.port);
    const client = new OpenDeckClient(ws, args.pluginUUID);
    ws.send(
      JSON.stringify({ event: args.registerEvent, uuid: args.pluginUUID }),
    );
    return client;
  }

  send(msg: Record<string, unknown>): void {
    this.#ws.send(JSON.stringify(msg));
  }

  setTitle(context: string, title: string): void {
    this.send({ event: "setTitle", context, payload: { title } });
  }

  setFeedback(context: string, payload: Record<string, unknown>): void {
    this.send({ event: "setFeedback", context, payload });
  }

  setFeedbackLayout(context: string, layout: string): void {
    this.send({ event: "setFeedbackLayout", context, payload: { layout } });
  }

  showAlert(context: string): void {
    this.send({ event: "showAlert", context });
  }

  showOk(context: string): void {
    this.send({ event: "showOk", context });
  }

  setGlobalSettings(payload: Record<string, unknown>): void {
    this.send({ event: "setGlobalSettings", context: this.uuid, payload });
  }

  getGlobalSettings(): void {
    this.send({ event: "getGlobalSettings", context: this.uuid });
  }

  logMessage(message: string): void {
    this.send({ event: "logMessage", payload: { message } });
  }

  close(): void {
    this.#ws.close();
  }
}
