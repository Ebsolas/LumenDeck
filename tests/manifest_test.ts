import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { buildManifest } from "../src/plugin/manifest.ts";
import defaults from "../data/defaults.json" with { type: "json" };
import {
  formatStampedVersion,
  parseBuildNumber,
} from "../src/shared/version.ts";

Deno.test("plugin version base is 1.1.0 and stamps 1.1.0-bN", () => {
  assertEquals(defaults.version, "1.1.0");
  assertEquals(parseBuildNumber("12\n"), 12);
  assertEquals(parseBuildNumber("nope"), 0);
  assertEquals(formatStampedVersion("1.1.0", 3), "1.1.0-b3");
  const m = buildManifest({
    codePath: "bin/plugin.cjs",
    version: "1.1.0-b3",
  });
  assertEquals(m.Version, "1.1.0-b3");
  const actions = m.Actions as Array<
    { States: Array<{ TitleAlignment: string }> }
  >;
  assertEquals(actions[0].States[0].TitleAlignment, "bottom");
});

Deno.test("CodePath is plugin.cjs and CodePathWin is the exe", () => {
  const m = buildManifest({
    codePath: "bin/plugin.cjs",
    codePathWin: "bin/lumendeck.exe",
  });
  assertEquals(m.CodePath, "bin/plugin.cjs");
  assertEquals(m.CodePathWin, "bin/lumendeck.exe");
});

Deno.test("packaged plugin manifest keeps CodePath fields", () => {
  const root = path.join(import.meta.dirname ?? ".", "..");
  const packaged = path.join(
    root,
    "dist/com.lumendeck.adobe.sdPlugin/manifest.json",
  );
  if (!fs.existsSync(packaged)) {
    throw new Error(
      "dist/com.lumendeck.adobe.sdPlugin/manifest.json missing; run scripts/build.ts",
    );
  }
  const m = JSON.parse(fs.readFileSync(packaged, "utf8")) as {
    CodePath?: string;
    CodePathWin?: string;
  };
  assertEquals(m.CodePath, "bin/plugin.cjs");
  assertEquals(m.CodePathWin, "bin/lumendeck.exe");
});
