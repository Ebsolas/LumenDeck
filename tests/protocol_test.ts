import { assertEquals, assertThrows } from "@std/assert";
import {
  checkToken,
  encodeLine,
  LineBuffer,
  parseMessage,
  PROTOCOL_VERSION,
} from "../src/shared/protocol.ts";

Deno.test("protocol version is 1", () => {
  assertEquals(PROTOCOL_VERSION, 1);
});

Deno.test("parse auth and cmd", () => {
  const auth = parseMessage(
    JSON.stringify({ v: 1, type: "auth", token: "abc", app: "photoshop" }),
  );
  assertEquals(auth.type, "auth");
  const cmd = parseMessage('{"v":1,"type":"cmd","id":"1","cmd":"ps.undo"}');
  assertEquals(cmd.type, "cmd");
});

Deno.test("rejects bad messages", () => {
  assertThrows(() => parseMessage("{}"));
  assertThrows(() => parseMessage('{"v":2,"type":"ping"}'));
  assertThrows(() => parseMessage("not-json"));
  assertThrows(() => parseMessage('{"v":1,"type":"nope"}'));
  assertThrows(() =>
    parseMessage('{"v":1,"type":"auth","token":"x","app":"excel"}')
  );
});

Deno.test("token compare is length-safe", () => {
  assertEquals(checkToken("aa", "aa"), true);
  assertEquals(checkToken("aa", "ab"), false);
  assertEquals(checkToken("a", "aa"), false);
});

Deno.test("line buffer splits newline json", () => {
  const b = new LineBuffer();
  assertEquals(b.push('{"a":1}\n{"b":2}\n'), ['{"a":1}', '{"b":2}']);
  assertEquals(b.push("partial"), []);
  assertEquals(b.push("line\n"), ["partialline"]);
});

Deno.test("encodeLine ends with newline", () => {
  const s = encodeLine({ v: 1, type: "ping" });
  assertEquals(s.endsWith("\n"), true);
});
