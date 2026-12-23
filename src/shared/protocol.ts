export const PROTOCOL_VERSION = 1;

export type AppKind = "photoshop" | "lightroom-classic";

export type AuthMessage = {
  v: 1;
  type: "auth";
  token: string;
  app: AppKind;
};

export type AuthOkMessage = { v: 1; type: "auth_ok" };
export type AuthErrorMessage = { v: 1; type: "auth_error"; error: string };

export type CmdMessage = {
  v: 1;
  type: "cmd";
  id: string;
  cmd: string;
  params?: Record<string, unknown>;
};

export type ResultMessage = {
  v: 1;
  type: "result";
  id: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
};

export type StateMessage = {
  v: 1;
  type: "state";
  app: AppKind;
  data: Record<string, unknown>;
};

export type PingMessage = { v: 1; type: "ping" };
export type PongMessage = { v: 1; type: "pong" };

export type BridgeMessage =
  | AuthMessage
  | AuthOkMessage
  | AuthErrorMessage
  | CmdMessage
  | ResultMessage
  | StateMessage
  | PingMessage
  | PongMessage;

export type Envelope = { v?: unknown; type?: unknown };

export function encodeMessage(msg: BridgeMessage): string {
  return JSON.stringify(msg);
}

export function encodeLine(msg: BridgeMessage): string {
  return `${JSON.stringify(msg)}\n`;
}

export function parseMessage(raw: string): BridgeMessage {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) throw new Error("empty message");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("invalid json");
  }
  return validateMessage(value);
}

export function validateMessage(value: unknown): BridgeMessage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("message must be an object");
  }
  const obj = value as Envelope;
  if (obj.v !== PROTOCOL_VERSION) {
    throw new Error("unsupported protocol version");
  }
  if (typeof obj.type !== "string") throw new Error("missing type");
  const type = obj.type;
  const rec = value as Record<string, unknown>;
  switch (type) {
    case "auth":
      if (typeof rec.token !== "string" || rec.token.length === 0) {
        throw new Error("auth requires token");
      }
      if (rec.app !== "photoshop" && rec.app !== "lightroom-classic") {
        throw new Error("auth requires app");
      }
      return { v: 1, type: "auth", token: rec.token, app: rec.app };
    case "auth_ok":
      return { v: 1, type: "auth_ok" };
    case "auth_error":
      return {
        v: 1,
        type: "auth_error",
        error: String(rec.error ?? "unauthorized"),
      };
    case "cmd":
      if (typeof rec.id !== "string" || rec.id.length === 0) {
        throw new Error("cmd requires id");
      }
      if (typeof rec.cmd !== "string" || rec.cmd.length === 0) {
        throw new Error("cmd requires cmd");
      }
      return {
        v: 1,
        type: "cmd",
        id: rec.id,
        cmd: rec.cmd,
        params: isPlainObject(rec.params) ? rec.params : {},
      };
    case "result":
      if (typeof rec.id !== "string") throw new Error("result requires id");
      return {
        v: 1,
        type: "result",
        id: rec.id,
        ok: rec.ok === true,
        data: isPlainObject(rec.data) ? rec.data : undefined,
        error: typeof rec.error === "string" ? rec.error : undefined,
      };
    case "state":
      if (rec.app !== "photoshop" && rec.app !== "lightroom-classic") {
        throw new Error("state requires app");
      }
      return {
        v: 1,
        type: "state",
        app: rec.app,
        data: isPlainObject(rec.data) ? rec.data : {},
      };
    case "ping":
      return { v: 1, type: "ping" };
    case "pong":
      return { v: 1, type: "pong" };
    default:
      throw new Error(`unknown type: ${type}`);
  }
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function checkToken(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export class LineBuffer {
  #buf = "";
  push(chunk: string): string[] {
    this.#buf += chunk;
    const lines: string[] = [];
    while (true) {
      const i = this.#buf.indexOf("\n");
      if (i < 0) break;
      const line = this.#buf.slice(0, i).replace(/\r$/, "");
      this.#buf = this.#buf.slice(i + 1);
      if (line.length > 0) lines.push(line);
    }
    if (this.#buf.length > 1024 * 1024) throw new Error("line too long");
    return lines;
  }
}
