import { DurableObject } from "cloudflare:workers";

// Keys a client may write into the shared room document.
const KEY_OK = /^(rallyMin|rallySec|waitMin|waitSec|enemyMin|enemySec|soloMin|soloSec|def[234](Min|Sec)|defenseSelected|wosOffsetMs|waitFineMs|alert|r[1-6]|attackTargetMode|attackManualTargetUtc|attackRecommendedUtc|attackRecBaseUtc|attackTargetUtc|p[0-5]|def|atk)$/;
const MAX_MESSAGE = 8192;
const MAX_VALUE = 400;
const MAX_SOCKETS = 300;

// ---- access control -------------------------------------------------------------------------------------
// Two shared passwords (Worker secrets): OPERATOR_PASSWORD may change the timer, PARTICIPANT_PASSWORD may only
// watch and listen. A correct password gets a signed cookie for 3 days. Changing a password signs out everyone
// who used it, because the password is part of the signing key. SESSION_SECRET is the rest of that key.
const COOKIE = "vone_auth";
const SESSION_SEC = 3 * 24 * 60 * 60;
const ROLES = { operator: "OPERATOR_PASSWORD", participant: "PARTICIPANT_PASSWORD" };
const enc = new TextEncoder();
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function configured(env) {
  return !!(env.SESSION_SECRET && env.OPERATOR_PASSWORD && env.PARTICIPANT_PASSWORD && env.OPERATOR_PASSWORD !== env.PARTICIPANT_PASSWORD);
}
async function hmac(keyText, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(keyText), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(data));
}
// Compares two strings in constant time by comparing their HMACs (equal length by construction).
async function same(a, b, secret) {
  const [x, y] = await Promise.all([hmac(secret, "cmp:" + a), hmac(secret, "cmp:" + b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}
// The participant password can be changed by an operator from the page. The new one is kept (only as a salted
// HMAC, never in plain text) in a Durable Object named "@config", which no room name can reach. When it is set,
// it replaces the PARTICIPANT_PASSWORD secret; the secret stays as the starting value.
const CONFIG = "@config";
const PP_DEFAULT = "1234"; // what Reset sets the participant password to
let ppCache = null, ppAt = 0;
async function participantCfg(env, fresh) {
  if (!fresh && Date.now() - ppAt < 5000) return ppCache;
  const r = await env.ROOM.get(env.ROOM.idFromName(CONFIG)).fetch("https://internal/__cfg/get");
  ppCache = await r.json(); ppAt = Date.now();
  return ppCache;
}
const ppHash = (env, salt, pw) => hmac(env.SESSION_SECRET, "pp\n" + salt + "\n" + pw).then(b64url);
// The signing key includes the current password (or, once changed, its version), so a change signs everyone out.
async function roleKey(env, role) {
  if (role === "operator") return env.OPERATOR_PASSWORD;
  const c = await participantCfg(env);
  return c ? `cfg:${c.ver}:${c.hash}` : env.PARTICIPANT_PASSWORD;
}
const sign = async (env, role, exp) => b64url(await hmac(env.SESSION_SECRET + "\n" + await roleKey(env, role), `${role}.${exp}`));

async function makeCookie(env, role) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_SEC;
  return `${COOKIE}=${role}.${exp}.${await sign(env, role, exp)}; Path=/; Max-Age=${SESSION_SEC}; HttpOnly; Secure; SameSite=Strict`;
}
// Returns "operator", "participant" or null.
async function roleOf(request, env) {
  if (!configured(env)) return null;
  const raw = (request.headers.get("Cookie") || "").split(/;\s*/).find(c => c.startsWith(COOKIE + "="));
  if (!raw) return null;
  const [role, exp, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!ROLES[role] || !/^\d+$/.test(exp || "") || !sig || Number(exp) < Date.now() / 1000) return null;
  return (await same(sig, await sign(env, role, exp), env.SESSION_SECRET)) ? role : null;
}

// GET: when the participant password was last changed. POST {password, room} or {reset:true, room}: set a new one
// (operator only; reset = back to the default "1234"),
// then close every participant connection in that room so those screens go back to the login page at once.
async function participantPassword(request, env, role) {
  if (role !== "operator") return Response.json({ ok: false, error: "Operator only" }, { status: 403 });
  const cfg = env.ROOM.get(env.ROOM.idFromName(CONFIG));
  if (request.method === "GET") { const c = await participantCfg(env, true); return Response.json({ ok: true, changedAt: c ? c.at : null, isDefault: !!(c && c.reset) }, { headers: { "Cache-Control": "no-store" } }); }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let body = {};
  try { body = await request.json(); } catch {}
  const reset = body.reset === true;
  const password = reset ? PP_DEFAULT : String(body.password ?? "");
  if (password.length < 4 || password.length > 64) return Response.json({ ok: false, error: "4–64 characters" }, { status: 400 });
  if (password === env.OPERATOR_PASSWORD) return Response.json({ ok: false, error: "Must differ from the operator password" }, { status: 400 });
  const salt = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const value = { hash: await ppHash(env, salt, password), salt, ver: Date.now(), at: Date.now(), reset };
  await cfg.fetch("https://internal/__cfg/set", { method: "POST", body: JSON.stringify(value) });
  ppCache = value; ppAt = Date.now();
  const rooms = new Set(["main", /^[A-Za-z0-9_-]{1,40}$/.test(String(body.room || "")) ? String(body.room) : "main"]);
  await Promise.all([...rooms].map(n => env.ROOM.get(env.ROOM.idFromName(n)).fetch("https://internal/__kick", { method: "POST" })));
  return Response.json({ ok: true, changedAt: value.at, isDefault: reset }, { headers: { "Cache-Control": "no-store" } });
}

async function login(request, env) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!configured(env)) return Response.json({ ok: false, error: "비밀번호 미설정 / No password set" }, { status: 503 });
  if (env.LOGIN_LIMIT) {
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const { success } = await env.LOGIN_LIMIT.limit({ key: ip });
    if (!success) return Response.json({ ok: false, error: "1분 뒤 다시 / Try again in 1 min" }, { status: 429 });
  }
  let password = "";
  try { password = String((await request.json()).password || "").slice(0, 200); } catch {}
  let role = null;
  if (password && await same(password, env.OPERATOR_PASSWORD, env.SESSION_SECRET)) role = "operator";
  else if (password) {
    const c = await participantCfg(env, true);
    if (c ? await same(await ppHash(env, c.salt, password), c.hash, env.SESSION_SECRET) : await same(password, env.PARTICIPANT_PASSWORD, env.SESSION_SECRET)) role = "participant";
  }
  if (role) return Response.json({ ok: true, role }, { headers: { "Set-Cookie": await makeCookie(env, role), "Cache-Control": "no-store" } });
  return Response.json({ ok: false, error: "비밀번호 오류 / Wrong password" }, { status: 401 });
}

function loginPage(env) {
  const note = configured(env) ? "" : '<p class="err">비밀번호 미설정 / No password set</p>';
  return new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>V1 Timer</title><meta name="robots" content="noindex">
<style>
/* same font and six color tokens as the timer page */
@font-face{font-family:"D2Coding";src:url("/fonts/d2coding-regular.woff2") format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:"D2Coding";src:url("/fonts/d2coding-bold.woff2") format("woff2");font-weight:700;font-display:swap}
:root{color-scheme:dark;--bg:#0c0c0d;--surface:#161617;--raised:#262628;--text:#ededee;--muted:#8e8e93;--accent:#ffb340}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:15px/1.5 "D2Coding","Apple SD Gothic Neo","Malgun Gothic",ui-monospace,monospace;word-break:keep-all;overflow-wrap:anywhere;padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
form{width:min(380px,100%);display:grid;gap:14px;background:var(--surface);border:1px solid var(--raised);border-radius:16px;padding:24px 20px}
h1{margin:0;font-size:19px;line-height:1.35;text-wrap:balance}
p{margin:0;color:var(--muted);font-size:14px;text-wrap:pretty}
.pair{display:grid;gap:4px}
.nw{white-space:nowrap}
label{font-size:13.5px;color:var(--muted)}
input{width:100%;font:inherit;font-size:17px;padding:12px;border-radius:10px;border:1px solid var(--raised);background:var(--bg);color:var(--text)}
input:focus{outline:none;border-color:var(--accent)}
button{font:inherit;font-weight:700;font-size:16px;padding:12px;border-radius:10px;border:0;background:var(--accent);color:var(--bg);cursor:pointer}
button:disabled{opacity:.6;cursor:wait}
.err{color:var(--accent);min-height:1.5em}
</style></head><body>
<form id="f"><h1>V1 Timer</h1>
${note}
<div class="pair"><label for="pw">비밀번호 / Password</label><input id="pw" type="password" autocomplete="current-password" required autofocus></div>
<button id="go" type="submit">입장 / Enter</button><p class="err" id="err" role="alert"></p></form>
<script>
document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const go=document.getElementById('go'),err=document.getElementById('err');go.disabled=true;err.textContent='';
try{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('pw').value})});const j=await r.json().catch(()=>({}));
if(j.ok){location.reload();return;}err.textContent=j.error||'입장 실패 / Failed';}catch(x){err.textContent='연결 실패 / Offline';}go.disabled=false;});
</script></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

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
    const path = new URL(request.url).pathname;
    if (path === "/__cfg/get") return Response.json((await this.ctx.storage.get("participant")) || null);
    if (path === "/__cfg/set") { await this.ctx.storage.put("participant", await request.json()); return Response.json({ ok: true }); }
    if (path === "/__kick") {
      for (const ws of this.ctx.getWebSockets("participant")) { try { ws.send(JSON.stringify({ t: "relogin" })); ws.close(4001, "password changed"); } catch {} }
      return Response.json({ ok: true });
    }
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket only", { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("Room full", { status: 503 });
    // Set by the Worker after checking the cookie; the Room is not reachable any other way.
    const role = request.headers.get("X-Vone-Role") === "operator" ? "operator" : "participant";
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [role]); // the tag survives hibernation
    const doc = await this.loadDoc();
    pair[1].send(JSON.stringify({ t: "init", d: doc, n: this.ctx.getWebSockets().length, r: role }));
    this.broadcast({ t: "count", n: this.ctx.getWebSockets().length }, pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    if (!this.ctx.getTags(ws).includes("operator")) return; // participants only watch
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
    if (url.pathname === "/api/login") return login(request, env);
    if (url.pathname === "/api/logout") {
      return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } });
    }

    const role = await roleOf(request, env);
    if (url.pathname === "/api/me") {
      return Response.json({ role }, { status: role ? 200 : 401, headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/participant-password") return participantPassword(request, env, role);
    if (url.pathname === "/api/ws") {
      if (!role) return new Response("Unauthorized", { status: 401 });
      const room = url.searchParams.get("room") || "";
      const name = /^[A-Za-z0-9_-]{1,40}$/.test(room) ? room : "main";
      const headers = new Headers(request.headers);
      headers.set("X-Vone-Role", role);
      return env.ROOM.get(env.ROOM.idFromName(name)).fetch(new Request(request, { headers }));
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });

    // Page and voice files are only served after login. Public without login: fonts (the login screen uses them)
    // and the user guide (/guide), which is meant to be shared as a plain link.
    const isPublic = url.pathname.startsWith("/fonts/") || url.pathname === "/guide" || url.pathname === "/guide.html";
    if (!role && !isPublic) {
      const wantsPage = request.method === "GET" && (request.headers.get("Accept") || "").includes("text/html");
      return wantsPage ? loginPage(env) : new Response("Unauthorized", { status: 401 });
    }
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    out.headers.set("Cache-Control", "private, no-cache"); // never let a shared cache hand the page to someone else
    return out;
  },
};
