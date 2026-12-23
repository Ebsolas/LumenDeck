/** Fake Photoshop COM helper: newline JSON on stdin/stdout. */
const running = Deno.env.get("FAKE_PS_RUNNING") !== "0";

const state: Record<string, unknown> = {
  tool: "brush",
  brushSize: 20,
  brushHardness: 100,
  opacity: 100,
  flow: 100,
  zoom: 100,
  layerName: "Background",
  blendMode: "normal",
  historyIndex: 0,
  viewRotation: 0,
};

function emit(obj: Record<string, unknown>): void {
  Deno.stdout.writeSync(
    new TextEncoder().encode(`${JSON.stringify(obj)}\n`),
  );
}

function handle(line: string): void {
  const msg = JSON.parse(line) as {
    type?: string;
    id?: string;
    cmd?: string;
    params?: Record<string, unknown>;
  };
  if (msg.type === "poll") {
    if (!running) {
      emit({ v: 1, type: "status", id: msg.id, running: false });
      return;
    }
    emit({
      v: 1,
      type: "state",
      id: msg.id,
      app: "photoshop",
      data: { ...state },
    });
    emit({ v: 1, type: "status", id: msg.id, running: true });
    return;
  }
  if (msg.type !== "cmd") return;
  if (msg.cmd === "ps.__hang") return;
  if (msg.cmd === "ps.__crash") Deno.exit(1);
  if (msg.cmd === "ps.__not_running" || !running) {
    emit({
      v: 1,
      type: "result",
      id: msg.id,
      ok: false,
      error: "not running",
    });
    return;
  }
  if (msg.params?.tool) state.tool = msg.params.tool;
  emit({ v: 1, type: "result", id: msg.id, ok: true, data: { ...state } });
}

emit({ v: 1, type: "ready" });

const decoder = new TextDecoder();
let leftover = "";
for await (const chunk of Deno.stdin.readable) {
  leftover += decoder.decode(chunk, { stream: true });
  while (true) {
    const i = leftover.indexOf("\n");
    if (i < 0) break;
    const line = leftover.slice(0, i).replace(/\r$/, "");
    leftover = leftover.slice(i + 1);
    if (line.length) handle(line);
  }
}
