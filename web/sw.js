/* 离线缓存（Service Worker）：
   · 页面/脚本/样式/课程内容：安装时整体缓存，之后“先联网、连不上就用缓存”。
   · 读数据的接口（GET /api/…，如历史对话、生词库、进度）：联网时照常取并存一份，没网/服务器不可达时给缓存。
   · 朗读音频：播过的句子存下来，离线也能再听。
   · 写入与 AI 功能（POST/PUT…）不缓存，离线时由页面提示“需要联网”。 */
const VER = "2.3.1";
const STATIC = "la-static-" + VER, DATA = "la-data", AUDIO = "la-audio";
const KEEP = [STATIC, DATA, AUDIO];
const NEVER = ["/api/health", "/api/auth/", "/api/jobs/"];   // 这几个必须反映真实状态
const TIMEOUT = 5000, AUDIO_MAX = 200;

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(STATIC);
    let list = ["./", "index.html"];
    try { list = list.concat(await (await fetch("precache.json", { cache: "no-store" })).json()); } catch { /* 无清单就只缓存已访问的 */ }
    // 逐个放，个别失败不影响整体
    await Promise.all([...new Set(list)].map(u => fetch(u, { cache: "reload" }).then(r => { if (good(r)) return c.put(u, r); }).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (!KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

/** 服务器真的回答了才算“好”；ngrok 隧道断开时返回的是 HTML 的 404/5xx，要当作连不上 */
const bad = r => r.status >= 500 || (r.status === 404 && /html/.test(r.headers.get("content-type") || ""));
const good = r => r.ok && !bad(r);

async function netFirst(req, cacheName, { key = req, ignoreSearch = false, fallbackKey } = {}) {
  const cache = await caches.open(cacheName);
  const cached = async () => (await cache.match(key, { ignoreSearch })) || (fallbackKey && await cache.match(fallbackKey));
  let timer;
  const net = fetch(req).then(r => {
    if (good(r)) cache.put(key, r.clone());
    return r;
  });
  try {
    // 有缓存时，网络太慢也先给缓存（网络请求继续跑，回来后更新缓存）
    const has = await cached();
    const slow = has ? new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("slow")), TIMEOUT); }) : null;
    const r = await (slow ? Promise.race([net, slow]) : net);
    if (bad(r)) { const c = await cached(); if (c) return mark(c); }
    return r;
  } catch (err) {
    net.catch(() => {});
    const c = await cached();
    if (c) return mark(c);
    throw err;
  } finally { clearTimeout(timer); }
}

/** 给缓存里取出的响应打个记号，页面据此显示“离线”条 */
function mark(r) {
  const h = new Headers(r.headers); h.set("X-Offline-Cache", "1");
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

async function audio(req) {
  const cache = await caches.open(AUDIO);
  const hit = await cache.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) {
    await cache.put(req, r.clone());
    const keys = await cache.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - AUDIO_MAX))) await cache.delete(k);
  }
  return r;
}

self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin || req.headers.has("range")) return;
  if (u.pathname === "/sw.js") return;
  if (u.pathname.startsWith("/api/")) {
    if (u.pathname === "/api/voice/tts") return void e.respondWith(audio(req));
    if (NEVER.some(p => u.pathname.startsWith(p))) return;
    return void e.respondWith(netFirst(req, DATA));
  }
  if (req.mode === "navigate") return void e.respondWith(netFirst(req, STATIC, { key: "index.html", fallbackKey: "./" }));
  e.respondWith(netFirst(req, STATIC));
});
