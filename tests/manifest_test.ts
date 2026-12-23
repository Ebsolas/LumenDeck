import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { buildManifest } from "../src/plugin/manifest.ts";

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
