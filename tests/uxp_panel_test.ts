import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as path from "node:path";

Deno.test("UXP manifest has a panel entrypoint and HTML main", () => {
  const root = path.join(import.meta.dirname ?? ".", "..", "src/photoshop");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "manifest.json"), "utf8"),
  ) as {
    main: string;
    entrypoints: Array<{ type: string; id: string }>;
  };
  assertEquals(manifest.main, "index.html");
  const types = manifest.entrypoints.map((e) => e.type);
  assertEquals(types.includes("panel"), true);
  assertEquals(types.includes("command"), true);
  const panel = manifest.entrypoints.find((e) => e.type === "panel");
  assertEquals(panel?.id, "lumendeck.panel");
});

Deno.test("UXP panel HTML has a token field", () => {
  const html = fs.readFileSync(
    path.join(import.meta.dirname ?? ".", "..", "src/photoshop/index.html"),
    "utf8",
  );
  assertEquals(html.includes('id="token"'), true);
  assertEquals(html.includes("Save &amp; Connect"), true);
  const js = fs.readFileSync(
    path.join(import.meta.dirname ?? ".", "..", "src/photoshop/index.js"),
    "utf8",
  );
  assertEquals(js.includes("entrypoints.setup"), true);
  assertEquals(js.includes("lumendeck.panel"), true);
  assertEquals(js.includes("localStorage"), true);
});
