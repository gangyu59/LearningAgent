/* 写作 · AI 生成：短故事、中篇文章由 AI 写；自创作由用户打字或语音录入。生成/保存过的内容列在下方回看。 */
import { h, chips, spinner, toast, ico, fmtDate, clear } from "../ui.js";
import { api, errBox, LS } from "../api.js";
import { settings } from "../store.js";
import { icon } from "../icons.js";
import { startRecording, unlock, stopAll } from "../audio.js";
import { showVocab } from "../vocab.js";

export const WRITE_KINDS = { story: "短故事", article: "中篇文章", own: "自创作" };
const BADGE = { story: "话", article: "文", own: "作" };
const TIPS = {
  story: "6～8 句的小故事", article: "300～500 字，模仿报纸、杂志的写法", own: "用日语写点什么：打字，或点「语音录入」说出来",
};
const MAX_REC_MS = 55000;   // 服务端单段录音上限 60 秒

/** 填充 box；返回清理函数（离开页面时停掉录音） */
export function writingPanel(box) {
  let kind = WRITE_KINDS[LS.get("write_kind")] ? LS.get("write_kind") : "story";
  let items = null, loadError = null, prog = {}, stopRec = () => {}, dead = false;
  const kindBox = h("div"), form = h("div.card.stack"), listBox = h("div", { style: { marginTop: "14px" } });
  clear(box).append(h("div", {}, kindBox, h("div", { style: { height: "12px" } }), form, listBox));

  function draw() {
    stopRec(); stopRec = () => {};
    clear(kindBox).append(chips(Object.entries(WRITE_KINDS), kind, v => { if (v === kind) return; kind = v; LS.set("write_kind", v); draw(); }));
    clear(form).append(h("div.small.muted", {}, kind === "own" ? TIPS.own : `${TIPS[kind]}；按你当前的水平（${settings.level()}）生成`));
    (kind === "own" ? composer : generator)();
    drawList();
  }

  function generator() {
    const k = kind, label = "生成" + WRITE_KINDS[k], wait = k === "article" ? "约 20–60 秒" : "约 10–20 秒";
    const topic = h("input", { type: "text", placeholder: k === "article" ? "主题（可选）：环保、日本的便利店、AI…" : "主题（可选）：机场、租房、看电影…", maxLength: 60 });
    const go = h("button.btn.primary.block", { onclick: async () => {
      go.disabled = true; go.textContent = `AI 正在编写，${wait}…`;
      try {
        const d = await api.post("api/ai/passage", { level: settings.level(), kind: k, topic: topic.value });
        if (dead) return;
        if (go.isConnected) location.hash = `#/learn/writing/ai/${d.id}`;
        else { toast(`${WRITE_KINDS[k]}「${d.title}」写好了`); load(); }   // 期间切到了别的类型：不打断，只刷新列表
      } catch (e) { toast(e.message); go.disabled = false; go.textContent = label; }
    } }, label);
    form.append(topic, go);
  }

  function composer() {
    let draft = {}; try { draft = JSON.parse(LS.get("write_draft", "{}")); } catch { /* 草稿坏了就从头写 */ }
    const title = h("input", { type: "text", placeholder: "标题（可选）", maxLength: 40, value: draft.title || "" });
    const text = h("textarea.compose", { lang: "ja", placeholder: "ここに日本語で書いてください…", maxLength: 3000, value: draft.text || "" });
    const count = h("div.faint.tiny", { style: { textAlign: "right" } });
    const keep = () => { LS.set("write_draft", JSON.stringify({ title: title.value, text: text.value })); count.textContent = `${text.value.length} / 3000 字 · 草稿自动保存在本机`; };
    title.addEventListener("input", keep); text.addEventListener("input", keep); keep();

    let rec = null, busy = false, timer = 0;
    const mic = h("button.btn.grow", { onclick: () => (rec ? finish() : start()) });
    const cancel = h("button.btn.ghost", { hidden: true, onclick: () => abort() }, "取消录音");
    const save = h("button.btn.primary.block", { onclick: submit }, "保存作品");
    function paint() {
      mic.innerHTML = icon(rec ? "pause" : "mic") + (busy ? " 识别中…" : rec ? " 说完点这里" : " 语音录入");
      mic.classList.toggle("rec", !!rec); mic.disabled = busy; cancel.hidden = !rec; save.disabled = busy || !!rec;
    }
    async function start() {
      if (busy || rec) return;
      busy = true; paint(); unlock(); stopAll();
      try {
        const hd = await startRecording();
        if (!mic.isConnected) { hd.cancel(); return; }
        rec = hd; timer = setTimeout(finish, MAX_REC_MS);
      } catch (e) { toast(e.message); }
      finally { busy = false; paint(); }
    }
    function abort() { clearTimeout(timer); rec?.cancel(); rec = null; paint(); }
    async function finish() {
      if (!rec) return;
      const r = rec; rec = null; clearTimeout(timer); busy = true; paint();
      try {
        const pcm = await r.stop();
        const said = pcm ? (await api.stt(pcm)).trim() : "";
        if (!mic.isConnected) return;
        if (!said) toast(pcm ? "没听清，请靠近一点再说" : "没听到声音，再试一次");
        else {
          const full = text.value + said + (/[。！？!?、]$/.test(said) ? "" : "。");
          text.value = full.slice(0, 3000); keep();
          if (full.length > 3000) toast("超过 3000 字的部分没有录入");
        }
      } catch (e) { toast(e.message); }
      finally { busy = false; paint(); }
    }
    async function submit() {
      if (!text.value.trim()) return toast("还没有写内容");
      busy = true; paint(); save.textContent = "保存中…";
      try {
        const d = await api.post("api/ai/passages/own", { level: settings.level(), title: title.value, text: text.value });
        LS.del("write_draft");
        if (mic.isConnected) location.hash = `#/learn/writing/ai/${d.id}`;
      } catch (e) { toast(e.message); busy = false; save.textContent = "保存作品"; paint(); }
    }
    const row = h("div.row", {}, mic, cancel);
    form.append(title, text, count, row, save);
    paint();
    api.get("api/voice/status").then(s => { if (!s.stt.available) { row.hidden = true; form.insertBefore(h("div.note-box", {}, "服务器没装语音识别，只能打字"), save); } }).catch(() => {});
    stopRec = () => { clearTimeout(timer); rec?.cancel(); rec = null; };
  }

  function drawList() {
    clear(listBox);
    if (loadError) return listBox.append(errBox(loadError, load));
    if (!items) return listBox.append(spinner());
    const mine = items.filter(it => it.kind === kind);
    const all = items.some(it => it.kind !== "dialog");
    listBox.append(h("div.row", { style: { margin: "0 2px 8px" } }, h("b.grow.small.muted", {}, `${WRITE_KINDS[kind]}（${mine.length}）`),
      all ? h("button.btn.sm", { onclick: () => showVocab({ passages: true }) }, "📝 挑生词（全部）") : null));
    if (!mine.length) return listBox.append(h("div.faint.small", { style: { textAlign: "center" } }, kind === "own" ? "还没有保存过作品" : "还没有生成过"));
    listBox.append(h("div.list", {}, ...mine.map(it => {
      const done = prog["ai:" + it.id] === "done";
      return h("a.card.item" + (done ? ".done" : ""), { href: `#/learn/writing/ai/${it.id}` },
        h("div.no", { html: done ? icon("check") : "" }, done ? null : BADGE[it.kind]),
        h("div.grow", {}, h("div.t", {}, it.title), h("div.d", {}, `${it.level} · ${fmtDate(it.ts)} · ${it.description || ""}`)),
        ico("right", "faint"));
    })));
  }

  async function load() {
    loadError = null;
    try {
      const [r, p] = await Promise.all([api.get("api/ai/passages?limit=500"), api.get("api/progress")]);
      items = r.items; prog = p.listening || {};
    } catch (e) { loadError = e; }
    if (!dead) drawList();
  }

  draw(); load();
  return () => { dead = true; stopRec(); };
}
