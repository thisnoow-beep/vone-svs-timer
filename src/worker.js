import { DurableObject } from "cloudflare:workers";

// Keys a client may write into the shared room document.
const KEY_OK = /^(rallyMin|rallySec|waitMin|waitSec|enemyMin|enemySec|soloMin|soloSec|def[234](Min|Sec)|defenseSelected|wosOffsetMs|waitFineMs|attackTargetMode|attackManualTargetUtc|attackRecommendedUtc|attackRecBaseUtc|attackTargetUtc|p[0-5]|def|atk)$/;
const MAX_MESSAGE = 8192;
const MAX_VALUE = 400;
const MAX_SOCKETS = 300;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.doc = null;
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async loadDoc() {
    if (!this.doc) this.doc = (await this.ctx.storage.get("doc")) || {};
    return this.doc;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket only", { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("Room full", { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    const doc = await this.loadDoc();
    pair[1].send(JSON.stringify({ t: "init", d: doc, n: this.ctx.getWebSockets().length }));
    this.broadcast({ t: "count", n: this.ctx.getWebSockets().length }, pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || msg.t !== "patch" || !msg.d || typeof msg.d !== "object" || Array.isArray(msg.d)) return;
    const doc = await this.loadDoc();
    const accepted = {};
    for (const [key, value] of Object.entries(msg.d)) {
      if (!KEY_OK.test(key)) continue;
      if (JSON.stringify(value ?? null).length > MAX_VALUE) continue;
      doc[key] = value ?? null;
      accepted[key] = value ?? null;
    }
    if (!Object.keys(accepted).length) return;
    await this.ctx.storage.put("doc", doc);
    this.broadcast({ t: "patch", d: accepted }, ws);
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
    const n = this.ctx.getWebSockets().filter(s => s !== ws).length;
    this.broadcast({ t: "count", n }, ws);
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }

  broadcast(message, except) {
    const text = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      try { socket.send(text); } catch {}
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/time") {
      return Response.json({ utc: Date.now() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/ws") {
      const room = url.searchParams.get("room") || "";
      const name = /^[A-Za-z0-9_-]{1,40}$/.test(room) ? room : "main";
      return env.ROOM.get(env.ROOM.idFromName(name)).fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};
