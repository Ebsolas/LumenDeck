import process from "node:process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { loadOrCreateConfig } from "../shared/config.ts";
import { connectSession, createSession } from "./session.ts";
import { startHttp } from "./http.ts";

export type SimulatorHandle = {
  uiPort: number;
  origin: string;
  csrf: string;
  logPath: string;
  stop: () => Promise<void>;
};

export type SimulatorOpts = {
  configDir?: string;
  uiPort?: number;
  logPath?: string;
  console?: boolean;
};

export async function startSimulator(
  opts: SimulatorOpts = {},
): Promise<SimulatorHandle> {
  const loaded = loadOrCreateConfig(opts.configDir);
  const config = loaded.config;
  const dir = path.dirname(loaded.path);
  const logPath = opts.logPath ?? path.join(dir, "simulator.log");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.writeFileSync(logPath, "", { encoding: "utf8" });

  const session = createSession(config, logPath);
  if (opts.console !== false) {
    session.onChange = () => {
      const last = session.logs[session.logs.length - 1];
      if (last) {
        process.stdout.write(
          `${last.at} ${last.app} ${last.cmd} ${JSON.stringify(last.params)}\n`,
        );
      }
    };
  }
  await connectSession(session);
  const uiPort = opts.uiPort ?? 19840;
  const http = await startHttp(session, uiPort);
  if (opts.console !== false) {
    process.stdout.write(
      `LumenDeck Simulator UI ${http.origin} (127.0.0.1 only)\n`,
    );
    process.stdout.write(`log ${logPath}\n`);
  }
  return {
    uiPort: http.port,
    origin: http.origin,
    csrf: http.csrf,
    logPath,
    stop: async () => {
      await http.close();
      await session.stop();
    },
  };
}

function parseArgs(argv: string[]): SimulatorOpts {
  const out: SimulatorOpts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--ui-port") out.uiPort = Number(argv[++i]);
    else if (a === "--log") out.logPath = argv[++i];
    else if (a === "--config-dir") out.configDir = argv[++i];
    else if (a === "--quiet") out.console = false;
  }
  return out;
}

function invokedDirectly(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return import.meta.url === pathToFileURL(path.resolve(argv1)).href;
  } catch {
    return false;
  }
}

if ((import.meta as { main?: boolean }).main === true || invokedDirectly()) {
  startSimulator(parseArgs(process.argv.slice(2))).catch((err) => {
    process.stderr.write(
      String(err instanceof Error ? err.stack ?? err.message : err) + "\n",
    );
    process.exit(1);
  });
}
