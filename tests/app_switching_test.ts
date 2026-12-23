import { assertEquals } from "@std/assert";
import { Buffer } from "node:buffer";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const root = path.join(import.meta.dirname ?? ".", "..");
const scriptPs1 = path.join(root, "src/app-switching/setup-app-switching.ps1");
const harnessPs1 = path.join(root, "tests/app_switching_test.ps1");

function findPwsh(): string | null {
  const paths = ["pwsh", "/usr/bin/pwsh"];
  for (const p of paths) {
    try {
      const r = new Deno.Command(p, {
        args: ["-NoProfile", "-Command", "echo ok"],
        stdout: "piped",
        stderr: "piped",
      }).outputSync();
      if (r.success) return p;
    } catch {
      // try next
    }
  }
  return null;
}

Deno.test("setup-app-switching.ps1 exists and is PowerShell 5.1-safe enough", () => {
  const src = fs.readFileSync(scriptPs1, "utf8");
  assertEquals(src.includes("param("), true);
  assertEquals(src.includes("$Force"), true);
  assertEquals(src.includes("$Remove"), true);
  assertEquals(src.includes("opendeck_default"), true);
  assertEquals(src.includes("LumenDeck Photoshop"), true);
  assertEquals(src.includes("LumenDeck Lightroom"), true);
  assertEquals(src.includes("Default.json"), true);
  assertEquals(src.includes("FileDescription"), true);
  assertEquals(src.includes("Adobe Photoshop*"), true);
  assertEquals(src.includes("UTF8Encoding"), true);
  assertEquals(src.includes("??"), false);
  assertEquals(src.includes("&&"), false);
});

Deno.test("setup-app-switching.ps1 harness", async () => {
  const pwsh = findPwsh();
  if (!pwsh) {
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ld-appsw-deno-"));
  const r = await new Deno.Command(pwsh, {
    args: ["-NoProfile", "-NonInteractive", "-File", harnessPs1],
    stdout: "piped",
    stderr: "piped",
    cwd: root,
    env: { ...Deno.env.toObject(), TMP: tmp, TEMP: tmp },
  }).output();
  const out = Buffer.from(r.stdout).toString("utf8") +
    Buffer.from(r.stderr).toString("utf8");
  if (!r.success) {
    throw new Error(`pwsh harness failed:\n${out}`);
  }
  assertEquals(out.includes("app-switching tests: OK"), true, out);
});
