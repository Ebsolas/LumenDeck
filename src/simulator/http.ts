import * as http from "node:http";
import * as crypto from "node:crypto";
import { URL } from "node:url";
import { BIND_HOST, isLoopbackAddress } from "../shared/netutil.ts";
import { applySet, psDialById, sliderById } from "../shared/clamp.ts";
import { snapshotLr, snapshotPs } from "../shared/commands.ts";
import type { SimSession } from "./session.ts";

export type HttpHandle = {
  port: number;
  origin: string;
  csrf: string;
  close: () => Promise<void>;
};

function page(csrf: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="csrf" content="${csrf}" />
  <title>LumenDeck Simulator</title>
  <style>
    body { font-family: sans-serif; background: #1b1d22; color: #eee; margin: 0; padding: 16px; }
    h1 { font-size: 18px; }
    section { margin: 16px 0; padding: 12px; background: #111; border: 1px solid #333; }
    label { display: block; margin: 8px 0 2px; color: #bbb; font-size: 12px; }
    input[type=range] { width: 100%; }
    .row { display: flex; justify-content: space-between; font-size: 13px; }
    .log { font: 11px monospace; white-space: pre-wrap; max-height: 240px; overflow: auto; }
    .ok { color: #8f8; } .bad { color: #f88; }
  </style>
</head>
<body>
  <h1>LumenDeck Simulator</h1>
  <p id="status">connecting…</p>
  <section>
    <h2>Photoshop</h2>
    <div id="ps"></div>
  </section>
  <section>
    <h2>Lightroom Classic</h2>
    <div id="lr"></div>
  </section>
  <section>
    <h2>Command log</h2>
    <div id="log" class="log"></div>
  </section>
  <script>
    const csrf = document.querySelector("meta[name=csrf]").content;
    async function api(path, body) {
      const opt = {
        headers: { "X-CSRF-Token": csrf, "Content-Type": "application/json" },
        credentials: "same-origin",
      };
      if (body) { opt.method = "POST"; opt.body = JSON.stringify(body); }
      const r = await fetch(path, opt);
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    }
    function slider(id, label, min, max, step, value, app) {
      return '<label>' + label + ' <span data-val="' + id + '">' + value + '</span></label>' +
        '<input type="range" data-id="' + id + '" data-app="' + app + '" min="' + min +
        '" max="' + max + '" step="' + step + '" value="' + value + '" />';
    }
    function render(s) {
      const st = document.getElementById("status");
      st.innerHTML = 'Photoshop: <span class="' + (s.connected.photoshop ? "ok" : "bad") + '">' +
        (s.connected.photoshop ? "connected" : "down") + '</span> · Lightroom: <span class="' +
        (s.connected.lightroom ? "ok" : "bad") + '">' + (s.connected.lightroom ? "connected" : "down") + '</span>';
      const ps = s.ps;
      document.getElementById("ps").innerHTML =
        slider("brushSize", "Brush size", 1, 500, 1, ps.brushSize, "photoshop") +
        slider("brushHardness", "Hardness", 0, 100, 1, ps.brushHardness, "photoshop") +
        slider("opacity", "Opacity", 0, 100, 1, ps.opacity, "photoshop") +
        slider("flow", "Flow", 0, 100, 1, ps.flow, "photoshop") +
        slider("zoom", "Zoom", 1, 1600, 1, ps.zoom, "photoshop");
      const lr = s.lr;
      const vals = lr.values || {};
      document.getElementById("lr").innerHTML =
        "<div class='row'>Page " + (lr.pageLabel || lr.page) + "</div>" +
        slider("exposure", "Exposure", -5, 5, 0.05, vals.exposure ?? 0, "lightroom-classic") +
        slider("contrast", "Contrast", -100, 100, 1, vals.contrast ?? 0, "lightroom-classic") +
        slider("highlights", "Highlights", -100, 100, 1, vals.highlights ?? 0, "lightroom-classic") +
        slider("shadows", "Shadows", -100, 100, 1, vals.shadows ?? 0, "lightroom-classic");
      document.getElementById("log").textContent = (s.logs || []).map(function (e) {
        return e.at + " " + e.app + " " + e.cmd + " " + JSON.stringify(e.params);
      }).join("\\n");
      document.querySelectorAll("input[type=range]").forEach(function (el) {
        el.addEventListener("change", function () {
          api("/api/set", { app: el.dataset.app, id: el.dataset.id, value: Number(el.value) }).then(load);
        });
      });
    }
    async function load() { render(await api("/api/state")); }
    load();
    setInterval(load, 1000);
  </script>
</body>
</html>`;
}

function publicState(session: SimSession): Record<string, unknown> {
  return {
    connected: session.connected,
    ps: snapshotPs(session.ps),
    lr: snapshotLr(session.lr),
    logs: session.logs,
  };
}

function originOk(req: http.IncomingMessage, origin: string): boolean {
  const raw = req.headers.origin;
  if (!raw) return true;
  return raw === origin || raw === origin.replace("127.0.0.1", "localhost");
}

export function startHttp(
  session: SimSession,
  port: number,
): Promise<HttpHandle> {
  const csrf = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    let boundPort = port;
    const server = http.createServer((req, res) => {
      const addr = req.socket.remoteAddress;
      if (refuse(addr, res)) return;
      const origin = `http://${BIND_HOST}:${boundPort}`;
      if (!originOk(req, origin)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("forbidden origin");
        return;
      }
      const url = new URL(req.url || "/", origin);
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Set-Cookie": `csrf=${csrf}; HttpOnly; SameSite=Strict; Path=/`,
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
        });
        res.end(page(csrf));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        if (!csrfOk(req, csrf)) {
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("bad csrf");
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
        });
        res.end(JSON.stringify(publicState(session)));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/set") {
        if (!csrfOk(req, csrf)) {
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("bad csrf");
          return;
        }
        readBody(req).then((body) => {
          applySetFromUi(session, body);
          session.pushState();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(publicState(session)));
        }).catch(() => {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("bad json");
        });
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    });
    server.on("error", reject);
    server.listen(port, BIND_HOST, () => {
      const addr = server.address();
      boundPort = typeof addr === "object" && addr ? addr.port : port;
      const origin = `http://${BIND_HOST}:${boundPort}`;
      resolve({
        port: boundPort,
        origin,
        csrf,
        close: () =>
          new Promise((r) => {
            server.close(() => r());
          }),
      });
    });
  });
}

function cookieValue(
  req: http.IncomingMessage,
  name: string,
): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

function csrfOk(req: http.IncomingMessage, csrf: string): boolean {
  const header = req.headers["x-csrf-token"];
  if (typeof header !== "string" || header !== csrf) return false;
  const cookie = cookieValue(req, "csrf");
  if (cookie !== undefined && cookie !== csrf) return false;
  return true;
}

function refuse(
  addr: string | undefined,
  res: http.ServerResponse,
): boolean {
  if (!addr || isLoopbackAddress(addr)) return false;
  res.writeHead(403, { "Content-Type": "text/plain" });
  res.end("localhost only");
  return true;
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > 4096) {
        req.destroy();
        reject(new Error("too large"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (typeof v !== "object" || v === null) reject(new Error("bad"));
        else resolve(v as Record<string, unknown>);
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function applySetFromUi(
  session: SimSession,
  body: Record<string, unknown>,
): void {
  const id = String(body.id ?? "");
  const value = Number(body.value);
  if (!Number.isFinite(value) || !id) return;
  try {
    if (body.app === "photoshop") {
      const spec = psDialById(id);
      (session.ps as unknown as Record<string, number>)[id] = applySet(
        spec,
        value,
      );
    } else if (body.app === "lightroom-classic") {
      const spec = sliderById(id);
      session.lr.values[id] = applySet(spec, value);
    }
  } catch {
    // unknown slider/dial id from the UI
  }
}
