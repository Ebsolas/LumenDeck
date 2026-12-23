import { assertEquals } from "@std/assert";
import * as fs from "node:fs";
import * as path from "node:path";

Deno.test("Lightroom init buffers lines, auths receive socket, writes catalog", () => {
  const src = fs.readFileSync(
    path.join(
      import.meta.dirname ?? ".",
      "..",
      "src/lightroom/LumenDeck.lrplugin/Init.lua",
    ),
    "utf8",
  );
  assertEquals(src.includes("Protocol.push_chunk"), true);
  assertEquals(src.includes("receiveAuthed"), true);
  assertEquals(src.includes("withWriteAccessDo"), true);
  assertEquals(src.includes("LrTasks.startAsyncTask"), true);
  assertEquals(src.includes("applyDevelopPreset"), true);
});

Deno.test("Lightroom auto tone syncs from LrDevelopController", () => {
  const src = fs.readFileSync(
    path.join(
      import.meta.dirname ?? ".",
      "..",
      "src/lightroom/LumenDeck.lrplugin/Commands.lua",
    ),
    "utf8",
  );
  assertEquals(src.includes("Commands.sync_from_lr"), true);
  assertEquals(src.includes("exposure = 0.25"), false);
  assertEquals(src.includes("contrast = 10"), false);
});
