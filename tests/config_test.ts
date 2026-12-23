import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  emptyConfig,
  isInstalledPluginDir,
  maybeWritePairingCopy,
} from "../src/shared/config.ts";

Deno.test("pairing.json is not written to a repo-like cwd", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-pair-"));
  const repoLike = path.join(tmp, "repo");
  const cfgDir = path.join(tmp, "cfg");
  fs.mkdirSync(repoLike);
  const cfg = emptyConfig();
  const written = maybeWritePairingCopy(cfg, repoLike, cfgDir);
  assertEquals(fs.existsSync(path.join(repoLike, "pairing.json")), false);
  assertEquals(fs.existsSync(written.configDirFile), true);
  assertEquals(written.pluginDirFile, undefined);
  assertEquals(isInstalledPluginDir(repoLike), false);
});

Deno.test("pairing.json is written into an installed .sdPlugin dir", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumendeck-pair-"));
  const pluginDir = path.join(tmp, "com.lumendeck.adobe.sdPlugin");
  const cfgDir = path.join(tmp, "cfg");
  fs.mkdirSync(pluginDir);
  fs.writeFileSync(path.join(pluginDir, "manifest.json"), "{}\n");
  const cfg = emptyConfig();
  const written = maybeWritePairingCopy(cfg, pluginDir, cfgDir);
  assertEquals(isInstalledPluginDir(pluginDir), true);
  assertEquals(fs.existsSync(path.join(pluginDir, "pairing.json")), true);
  assertEquals(written.pluginDirFile, path.join(pluginDir, "pairing.json"));
});
