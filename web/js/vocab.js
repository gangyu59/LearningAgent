/* 挑生词：对话或故事/文章里不在熟词库的词都列出来。可多选后一起放进生词库或熟词库；已经在生词库的单独列在后面。 */
import { h, sheet, spinner, seg, toast, iconBtn } from "./ui.js";
import { api, errBox } from "./api.js";
import { wordbook } from "./store.js";
import { bindSpeak } from "./audio.js";

const PAGE = 100;

/** 对话：{ scenario, sessionId? }；故事/文章：{ passageId, title } 或 { passages: true } */
export function showVocab({ scenario, sessionId = 0, passageId = 0, passages = false, title = "" }) {
  const reading = !!(passageId || passages);
  const oneId = reading ? passageId : sessionId;
  const scopes = reading ? [["one", "当前这篇"], ["all", "全部故事和文章"]] : [["one", "当前这段对话"], ["all", "本场景全部对话"]];
  const queryOf = scope => (reading ? (scope === "one" ? `passage_id=${passageId}` : "passages=true")
    : scope === "one" ? `session_id=${sessionId}` : `scenario=${encodeURIComponent(scenario)}`);
  const name = reading ? title || "故事和文章" : scenario;
  sheet(`「${name}」挑生词`, body => {
    const st = { scope: oneId ? "one" : "all", items: [], picked: new Set(), knownView: false, shown: PAGE, bookShown: PAGE, saving: false, token: 0 };
    const top = h("div.stack"), list = h("div.list"), bar = h("div.row.pick-bar");
    body.append(top, list, bar);
    const visible = () => st.items.filter(it => (st.knownView ? it.known && !it.book : !it.book && !it.known));
    const inBook = () => st.items.filter(it => it.book).sort((a, b) => (a.book === "reviewed") - (b.book === "reviewed"));

    async function load() {
      const t = ++st.token;
      top.textContent = ""; list.textContent = ""; bar.hidden = true; list.append(spinner("正在提取生词…"));
      try {
        const r = await api.get("api/vocab?" + queryOf(st.scope));
        if (t !== st.token) return;
        Object.assign(st, { items: r.items, picked: new Set(), shown: PAGE, bookShown: PAGE, knownView: false });
        draw();
      } catch (e) { if (t === st.token) { list.textContent = ""; drawTop(); list.append(errBox(e, load)); } }
    }
    function drawTop() {
      top.textContent = "";
      if (oneId) top.append(seg(scopes, st.scope, v => { st.scope = v; load(); }));
      if (!st.items.length) return;
      const nKnown = st.items.filter(it => !it.book && it.known).length;
      if (nKnown || st.knownView) top.append(h("div.row.wrap", {},
        h("b.grow.small", {}, st.knownView ? `本文里的熟词（${nKnown}）` : ""),
        h("button.btn.sm.ghost", { onclick: () => { st.knownView = !st.knownView; st.picked.clear(); st.shown = PAGE; draw(); } }, st.knownView ? "‹ 返回生词" : `熟词（${nKnown}）`)));
    }
    function row(it) {
      const box = h("input", { type: "checkbox", "aria-label": "选择 " + it.word }); box.checked = st.picked.has(it.word);
      box.addEventListener("change", () => { box.checked ? st.picked.add(it.word) : st.picked.delete(it.word); el.classList.toggle("picked", box.checked); drawBar(); });
      const mark = h("button.btn.sm.ghost", { onclick: async () => {
        mark.disabled = true;
        try { await api.post("api/vocab/known", { words: [it.word], known: !it.known }); } catch (e) { mark.disabled = false; return toast(e.message); }
        it.known = !it.known; if (it.known) it.book = ""; st.picked.delete(it.word); draw();
        wordbook.load(true).catch(() => {});
      } }, it.known ? "移回生词" : "认识了");
      const el = h("div.vocab-row" + (st.picked.has(it.word) ? ".picked" : ""), {},
        h("label.vocab-main", {}, st.knownView || it.book ? null : box,
          h("div.grow", {},
            h("div.row.wrap.vocab-head", {}, h("b.ja", {}, it.word), it.kana ? h("span.muted.small", {}, it.kana) : null, it.level ? h("span.badge", {}, it.level) : null, it.count > 1 ? h("span.faint.tiny", {}, `×${it.count}`) : null, it.book ? h("span.badge.ok", {}, it.book === "unseen" ? "已在生词库 · 还没复习" : "已在生词库 · 复习过") : null),
            it.meaning ? h("div.small", {}, it.meaning) : null,
            h("div.card-ex.ja", {}, it.example_ja), it.example_zh ? h("div.faint.tiny", {}, it.example_zh) : null)),
        h("div.vocab-side", {}, bindSpeak(iconBtn("speaker", "朗读", null), () => it.kana || it.word), mark));
      return el;
    }
    function drawBar() {
      const items = visible();
      bar.textContent = ""; bar.hidden = st.knownView || !items.length;
      const allOn = items.slice(0, st.shown).every(it => st.picked.has(it.word));
      bar.append(
        h("button.btn.primary.grow", { disabled: st.saving || !st.picked.size, onclick: save }, st.saving ? "保存中…" : st.picked.size ? `加入生词库（${st.picked.size}）` : "先勾选要保存的词"),
        st.picked.size ? h("button.btn", { disabled: st.saving, onclick: knowAll }, "认识了") : null,
        h("button.btn.ghost", { onclick: () => { items.slice(0, st.shown).forEach(it => (allOn ? st.picked.delete(it.word) : st.picked.add(it.word))); draw(); } }, allOn ? "全不选" : "全选"));
    }
    function draw() {
      drawTop(); list.textContent = "";
      const items = visible();
      if (!items.length) list.append(h("p.muted.small", {}, st.knownView ? "还没有标记过。" : "没有新词了。"));
      else list.append(h("div.faint.tiny", {}, `共 ${items.length} 个`), ...items.slice(0, st.shown).map(row));
      if (items.length > st.shown) list.append(h("button.btn.block", { onclick: () => { st.shown += PAGE; draw(); } }, `显示更多（还有 ${items.length - st.shown} 个）`));
      const book = st.knownView ? [] : inBook();
      if (book.length) list.append(h("h2.sec", {}, `已在生词库（${book.length}）`), ...book.slice(0, st.bookShown).map(row));
      if (book.length > st.bookShown) list.append(h("button.btn.block", { onclick: () => { st.bookShown += PAGE; draw(); } }, `显示更多（还有 ${book.length - st.bookShown} 个）`));
      drawBar();
    }
    async function knowAll() {
      const chosen = visible().filter(it => st.picked.has(it.word));
      if (!chosen.length) return;
      st.saving = true; drawBar();
      try {
        for (let i = 0; i < chosen.length; i += 500) await api.post("api/vocab/known", { words: chosen.slice(i, i + 500).map(it => it.word) });
        chosen.forEach(it => { it.known = true; }); st.picked.clear();
        toast(`${chosen.length} 个词进了熟词库`);
      } catch (e) { toast(e.message); }
      st.saving = false; draw();
    }
    async function save() {
      // 只保存当前看得见的已选词
      const chosen = visible().filter(it => st.picked.has(it.word));
      if (!chosen.length) return;
      st.saving = true; drawBar();
      try {
        const r = await api.post("api/vocab/add", { cards: chosen.map(it => ({ word: it.word, kana: it.kana, meaning: it.meaning.slice(0, 200), example_ja: it.example_ja, example_zh: it.example_zh, source: reading ? "writing" : "chat" })) });
        const done = new Set(chosen.map(it => it.word));
        st.items.forEach(it => { if (done.has(it.word)) { it.book = "unseen"; it.known = false; } }); st.picked.clear();
        toast(`已加入 ${r.added} 个词` + (r.filling ? "，缺少的释义稍后自动补上" : ""));
        wordbook.load(true).catch(() => {});
      } catch (e) { toast(e.message); }          // 失败时保持勾选，可直接重试
      st.saving = false; draw();
    }
    load();
  });
}
