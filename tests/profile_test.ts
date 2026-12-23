import { assertEquals } from "@std/assert";
import { PROFILES, validateDiskProfile } from "../src/profiles/build.ts";
import { ACTIONS } from "../src/shared/catalog.ts";
import { makeIcon } from "../src/shared/png.ts";
import defaults from "../data/defaults.json" with { type: "json" };

Deno.test("N4 Pro geometry", () => {
  assertEquals(defaults.n4pro.rows * defaults.n4pro.columns, 10);
  assertEquals(defaults.n4pro.encoders, 4);
  assertEquals(defaults.n4pro.touchpoints, 0);
  assertEquals(defaults.n4pro.infobars, 0);
  assertEquals(defaults.n4pro.namespace, "n4");
});

Deno.test("every shipped profile matches OpenDeck disk schema", () => {
  for (const [name, build] of Object.entries(PROFILES)) {
    const p = build();
    const errors = validateDiskProfile(p);
    assertEquals(errors, [], `${name}: ${errors.join(", ")}`);
  }
});

Deno.test("icon generator produces PNG signature", () => {
  const png = makeIcon("PS", [20, 40, 80]);
  assertEquals(png.subarray(0, 8).toString("binary"), "\x89PNG\r\n\x1a\n");
  assertEquals(png.length > 100, true);
});

Deno.test("action catalog is non-empty and unique", () => {
  const uuids = ACTIONS.map((a) => a.uuid);
  assertEquals(new Set(uuids).size, uuids.length);
  assertEquals(ACTIONS.length > 30, true);
});
