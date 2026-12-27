/* 离线支持：注册 Service Worker、顶部“离线”提示条、联网时把常用数据先取一遍存进缓存。 */
import { h } from "./ui.js";

let bar = null, off = false;
export const isOffline = () => off;

/** api.js 每次请求后调用：fromCache=true 表示这次拿到的是缓存（没网，或服务器连不上） */
export function netState(fromCache) {
  if (fromCache === off) return;
  off = fromCache;
  if (off) { bar ||= h("div.offline-bar", { role: "status" }, "离线中 · 显示的是上次保存的内容，AI 对话/朗读新句子等需要联网"); document.body.prepend(bar); }
  else { bar?.remove(); bar = null; warm(); }
}

export function initOffline() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  addEventListener("offline", () => netState(true));
  addEventListener("online", () => netState(false));
  if (!navigator.onLine) netState(true);
}

/** 把离线时最可能要看的内容先取一遍（经 Service Worker 自动存下）。只在联网、空闲时做，失败就算了。 */
let warmed = 0;
export async function warm(api) {
  if (!api) return import("./api.js").then(m => warm(m.api));
  if (off || !navigator.onLine || Date.now() - warmed < 10 * 60 * 1000) return;
  warmed = Date.now();
  const get = p => api.get(p).catch(() => null);
  const queue = ["api/stats", "api/progress", "api/cards/words", "api/cards/due?limit=20", "api/voice/status", "api/ai/passages?limit=500",
    "api/vocab/known", "api/quiz/history?limit=5", "api/quiz/mistakes?limit=1", "api/chat/sessions/latest"];
  await new Promise(r => (window.requestIdleCallback || setTimeout)(r, { timeout: 4000 }));
  await Promise.all(queue.map(get));
  const scenes = await get("api/chat/scenes");
  const lists = await Promise.all((scenes?.items || []).map(s => get(`api/chat/sessions?limit=500&scenario=${encodeURIComponent(s.scenario)}`)));
  const recent = lists.flatMap(l => l?.items || []).sort((a, b) => String(b.updated || b.started).localeCompare(String(a.updated || a.started))).slice(0, 30);
  for (const it of recent) { if (off) break; await get(`api/chat/sessions/${it.id}`); }
}
