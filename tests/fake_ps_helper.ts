/** Fake Photoshop COM helper: newline JSON on stdin/stdout. */
const running = Deno.env.get("FAKE_PS_RUNNING") !== "0";
let busyLeft = Number(Deno.env.get("FAKE_PS_BUSY_COUNT") ?? "0");
if (!Number.isFinite(busyLeft) || busyLeft < 0) busyLeft = 0;
const busyDelayMs = Number(Deno.env.get("FAKE_PS_BUSY_DELAY_MS") ?? "0");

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

function clamp(n: number, min: number, max: number): number {
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function applyCmd(
  cmd: string | undefined,
  params: Record<string, unknown> | undefined,
): void {
  const p = params ?? {};
  if (p.tool) state.tool = p.tool;
  if (cmd === "ps.brush.size.adjust") {
    state.brushSize = clamp(
      Number(state.brushSize) + Number(p.ticks ?? 0),
      1,
      5000,
    );
  }
  if (cmd === "ps.brush.size.set") {
    state.brushSize = clamp(Number(p.value ?? state.brushSize), 1, 5000);
  }
  if (cmd === "ps.brush.hardness.adjust") {
    state.brushHardness = clamp(
      Number(state.brushHardness) + Number(p.ticks ?? 0),
      0,
      100,
    );
  }
  if (cmd === "ps.brush.hardness.set") {
    state.brushHardness = clamp(
      Number(p.value ?? state.brushHardness),
      0,
      100,
    );
  }
  if (cmd === "ps.brush.opacity.adjust") {
    state.opacity = clamp(Number(state.opacity) + Number(p.ticks ?? 0), 0, 100);
  }
  if (cmd === "ps.brush.opacity.set") {
    state.opacity = clamp(Number(p.value ?? state.opacity), 0, 100);
  }
  if (cmd === "ps.brush.flow.adjust") {
    state.flow = clamp(Number(state.flow) + Number(p.ticks ?? 0), 0, 100);
  }
  if (cmd === "ps.brush.flow.set") {
    state.flow = clamp(Number(p.value ?? state.flow), 0, 100);
  }
}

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
  if (busyLeft > 0) {
    busyLeft--;
    const sendBusy = () =>
      emit({
        v: 1,
        type: "result",
        id: msg.id,
        ok: false,
        error: "busy",
      });
    if (busyDelayMs > 0) {
      setTimeout(sendBusy, busyDelayMs);
      return;
    }
    sendBusy();
    return;
  }
  applyCmd(msg.cmd, msg.params);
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
