import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isPlainObject, LineBuffer } from "../shared/protocol.ts";
import { photoshopCommandPlan, photoshopStateScript } from "./ps-com-script.ts";

export type SpawnHelper = () => ChildProcess;

export type PhotoshopComHandlers = {
  onState?: (data: Record<string, unknown>) => void;
  onLog?: (message: string) => void;
};

const NOT_RUNNING = "not running";
export const BUSY_ERROR = "busy";
export const TIMEOUT_ERROR = "command timeout";
const DEFAULT_CMD_TIMEOUT_MS = 8000;
const DEFAULT_POLL_MS = 1000;
const DEFAULT_IDLE_POLL_MS = 4000;
const MAX_BACKOFF_MS = 5000;
const HANG_GRACE_MS = 2000;

export function isBusyError(err: unknown): boolean {
  return err instanceof Error && err.message === BUSY_ERROR;
}

export function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.message === TIMEOUT_ERROR;
}

export function isRetryableComError(err: unknown): boolean {
  return isBusyError(err) || isTimeoutError(err);
}

export function helperScriptPath(): string {
  const env = process.env.LUMENDECK_PS_HELPER;
  if (env && fs.existsSync(env)) return env;
  const candidates = [
    path.join(path.dirname(process.execPath), "ps-com-helper.ps1"),
    path.join(process.cwd(), "bin", "ps-com-helper.ps1"),
    path.join(process.cwd(), "src", "plugin", "ps-com-helper.ps1"),
  ];
  try {
    candidates.push(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "ps-com-helper.ps1",
      ),
    );
  } catch {
    // bundled cjs may not have import.meta.url
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error("ps-com-helper.ps1 not found");
}

export function readPsComHelperSource(): string {
  return fs.readFileSync(helperScriptPath(), "utf8");
}

export function powershellExe(): string {
  const root = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  return path.join(
    root,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

export function writeHelperTemp(): string {
  const dir = path.join(os.tmpdir(), "LumenDeck");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "ps-com-helper.ps1");
  fs.writeFileSync(file, readPsComHelperSource(), "utf8");
  return file;
}

export function defaultSpawnHelper(): ChildProcess {
  const script = writeHelperTemp();
  return spawn(
    powershellExe(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      script,
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
}

type Pending = {
  resolve: (v: Record<string, unknown>) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class PhotoshopComClient {
  #spawnFn: SpawnHelper | null;
  #handlers: PhotoshopComHandlers;
  #timeoutMs: number;
  #pollMs: number;
  #idlePollMs: number;
  #child: ChildProcess | null = null;
  #pending = new Map<string, Pending>();
  #id = 1;
  #buf = new LineBuffer();
  #closed = true;
  #backoffMs = 500;
  #restartTimer: ReturnType<typeof setTimeout> | null = null;
  #pollTimer: ReturnType<typeof setTimeout> | null = null;
  #running = false;
  #chain: Promise<void> = Promise.resolve();
  #linuxDisabled = false;
  #userCmds = 0;
  #helperBusy = false;
  #helperWaiters: Array<() => void> = [];
  #hangTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    opts: {
      spawn?: SpawnHelper | null;
      commandTimeoutMs?: number;
      pollMs?: number;
      idlePollMs?: number;
      handlers?: PhotoshopComHandlers;
    } = {},
  ) {
    this.#spawnFn = opts.spawn === undefined
      ? (process.platform === "win32" ? defaultSpawnHelper : null)
      : opts.spawn;
    this.#timeoutMs = opts.commandTimeoutMs ?? DEFAULT_CMD_TIMEOUT_MS;
    this.#pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
    this.#idlePollMs = opts.idlePollMs ?? DEFAULT_IDLE_POLL_MS;
    this.#handlers = opts.handlers ?? {};
    if (this.#spawnFn === null && process.platform !== "win32") {
      this.#linuxDisabled = true;
    }
  }

  get photoshopRunning(): boolean {
    return this.#running;
  }

  start(): void {
    this.#closed = false;
    this.#launch();
    this.#armPoll();
  }

  stop(): Promise<void> {
    this.#closed = true;
    if (this.#restartTimer) {
      clearTimeout(this.#restartTimer);
      this.#restartTimer = null;
    }
    if (this.#pollTimer) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = null;
    }
    this.#clearHangKill();
    this.#failAll(new Error("photoshop COM helper stopped"));
    this.#killChild();
    return Promise.resolve();
  }

  sendCommand(
    cmd: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    if (this.#closed) {
      return Promise.reject(new Error(NOT_RUNNING));
    }
    if (this.#linuxDisabled) {
      return Promise.reject(new Error(NOT_RUNNING));
    }
    const plan = photoshopCommandPlan(cmd, params);
    if (!plan.ok) return Promise.reject(new Error(plan.error));
    this.#userCmds++;
    return this.#request({
      v: 1,
      type: "cmd",
      cmd: plan.cmd,
      script: plan.script,
      params,
    }).finally(() => {
      this.#userCmds--;
    });
  }

  /** Used by tests to drive helper framing without an ExtendScript plan. */
  sendRawCommand(
    cmd: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    if (this.#closed) return Promise.reject(new Error(NOT_RUNNING));
    this.#userCmds++;
    return this.#request({
      v: 1,
      type: "cmd",
      cmd,
      script: "",
      params,
    }).finally(() => {
      this.#userCmds--;
    });
  }

  #launch(): void {
    if (this.#closed || this.#linuxDisabled) return;
    if (!this.#spawnFn) {
      this.#linuxDisabled = true;
      return;
    }
    try {
      this.#killChild();
      const child = this.#spawnFn();
      this.#child = child;
      this.#buf = new LineBuffer();
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        try {
          for (const line of this.#buf.push(chunk)) this.#onLine(line);
        } catch (err) {
          this.#handlers.onLog?.(
            `COM helper framing: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      });
      child.stderr?.on("data", (chunk: string) => {
        const t = String(chunk).trim();
        if (t) this.#handlers.onLog?.(`COM helper: ${t}`);
      });
      child.on("exit", () => {
        if (this.#child !== child) return;
        this.#child = null;
        this.#running = false;
        this.#failAll(new Error("photoshop COM helper exited"));
        if (!this.#closed) this.#scheduleRestart();
      });
      child.on("error", (err) => {
        this.#handlers.onLog?.(
          `COM helper spawn: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
      this.#backoffMs = 500;
    } catch (err) {
      this.#handlers.onLog?.(
        `COM helper launch: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      if (!this.#closed) this.#scheduleRestart();
    }
  }

  #scheduleRestart(): void {
    if (this.#closed || this.#restartTimer) return;
    const wait = this.#backoffMs;
    this.#backoffMs = Math.min(this.#backoffMs * 2, MAX_BACKOFF_MS);
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null;
      this.#launch();
    }, wait);
  }

  #killChild(): void {
    const child = this.#child;
    this.#child = null;
    if (!child) return;
    try {
      child.kill();
    } catch {
      // ignore
    }
  }

  #failAll(err: Error): void {
    this.#clearHangKill();
    for (const p of this.#pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.#pending.clear();
  }

  #acquireHelper(): Promise<() => void> {
    return new Promise((resolve) => {
      const grant = () => {
        this.#helperBusy = true;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.#helperBusy = false;
          const next = this.#helperWaiters.shift();
          if (next) next();
        });
      };
      if (!this.#helperBusy) grant();
      else this.#helperWaiters.push(grant);
    });
  }

  #clearHangKill(): void {
    if (this.#hangTimer) {
      clearTimeout(this.#hangTimer);
      this.#hangTimer = null;
    }
  }

  #armHangKill(id: string): void {
    this.#clearHangKill();
    this.#hangTimer = setTimeout(() => {
      this.#hangTimer = null;
      if (!this.#pending.has(id)) return;
      this.#handlers.onLog?.(
        "COM helper hung after timeout; restarting helper",
      );
      this.#killChild();
      if (!this.#closed) this.#launch();
      this.#failAll(new Error(TIMEOUT_ERROR));
    }, HANG_GRACE_MS);
  }

  #armPoll(): void {
    if (this.#pollTimer) clearTimeout(this.#pollTimer);
    if (this.#closed) return;
    const ms = this.#running ? this.#pollMs : this.#idlePollMs;
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = null;
      this.#poll().finally(() => this.#armPoll());
    }, ms);
  }

  #poll(): Promise<void> {
    if (
      this.#closed || this.#linuxDisabled || !this.#child ||
      this.#pending.size > 0 || this.#userCmds > 0
    ) {
      return Promise.resolve();
    }
    const id = String(this.#id++);
    const msg = {
      v: 1,
      type: "poll",
      id,
      script: photoshopStateScript(),
    };
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        resolve();
      }, this.#timeoutMs);
      this.#pending.set(id, {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: () => {
          clearTimeout(timer);
          resolve();
        },
        timer,
      });
      this.#write(msg);
    });
  }

  async #request(
    extra: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const release = await this.#acquireHelper();
    const id = String(this.#id++);
    const msg = { ...extra, v: 1, id };
    let callerSettled = false;
    const settle = (
      ok: boolean,
      value: Record<string, unknown> | Error,
      resolve: (v: Record<string, unknown>) => void,
      reject: (e: Error) => void,
    ) => {
      if (callerSettled) return;
      callerSettled = true;
      if (ok) resolve(value as Record<string, unknown>);
      else reject(value instanceof Error ? value : new Error(String(value)));
    };
    try {
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        if (!this.#child || !this.#child.stdin) {
          release();
          reject(new Error(NOT_RUNNING));
          return;
        }
        const timer = setTimeout(() => {
          settle(false, new Error(TIMEOUT_ERROR), resolve, reject);
          this.#armHangKill(id);
        }, this.#timeoutMs);
        this.#pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            this.#clearHangKill();
            this.#pending.delete(id);
            release();
            settle(true, v, resolve, reject);
          },
          reject: (e) => {
            clearTimeout(timer);
            this.#clearHangKill();
            this.#pending.delete(id);
            release();
            settle(false, e, resolve, reject);
          },
          timer,
        });
        this.#write(msg);
      });
    } catch (err) {
      if (!isTimeoutError(err)) {
        if (this.#pending.get(id)) {
          this.#pending.delete(id);
          release();
        }
      }
      throw err;
    }
  }

  #write(msg: Record<string, unknown>): void {
    const stdin = this.#child?.stdin;
    if (!stdin || stdin.destroyed) {
      const id = typeof msg.id === "string" ? msg.id : "";
      const p = this.#pending.get(id);
      if (p) {
        this.#pending.delete(id);
        clearTimeout(p.timer);
        p.reject(new Error(NOT_RUNNING));
      }
      return;
    }
    this.#chain = this.#chain.then(() => {
      return new Promise<void>((resolve, reject) => {
        const line = `${JSON.stringify(msg)}\n`;
        try {
          stdin.write(line, "utf8", (err) => {
            if (err) reject(err);
            else resolve();
          });
        } catch (err) {
          reject(err);
        }
      });
    }).catch(() => {});
  }

  #onLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type;
    if (type === "ready") {
      this.#backoffMs = 500;
      return;
    }
    if (type === "status") {
      this.#running = msg.running === true;
      const id = typeof msg.id === "string" ? msg.id : "";
      const p = this.#pending.get(id);
      if (p) {
        this.#pending.delete(id);
        clearTimeout(p.timer);
        p.resolve({});
      }
      return;
    }
    if (type === "state") {
      if (isPlainObject(msg.data)) {
        this.#running = true;
        this.#handlers.onState?.(msg.data);
      }
      const id = typeof msg.id === "string" ? msg.id : "";
      const p = this.#pending.get(id);
      if (p) {
        this.#pending.delete(id);
        clearTimeout(p.timer);
        p.resolve(isPlainObject(msg.data) ? msg.data : {});
      }
      return;
    }
    if (type === "result") {
      const id = typeof msg.id === "string" ? msg.id : "";
      const p = this.#pending.get(id);
      if (!p) return;
      this.#pending.delete(id);
      clearTimeout(p.timer);
      if (msg.ok === true) {
        const data = isPlainObject(msg.data) ? msg.data : {};
        this.#running = true;
        this.#handlers.onState?.(data);
        p.resolve(data);
      } else {
        const err = String(msg.error ?? "command failed");
        if (err === NOT_RUNNING) this.#running = false;
        p.reject(new Error(err));
      }
    }
  }
}
