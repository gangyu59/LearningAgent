/* 句子解析弹层：逐词读音/释义、整句翻译、语法点；点词可加入生词本。可从任何地方调用。 */
import { h, sheet, spinner, iconBtn, sentences, toast } from "./ui.js";
import { api, errBox } from "./api.js";
import { wordbook } from "./store.js";
import { bindSpeak } from "./audio.js";

const FUNC = /助词|助动词|接续|连体/;

export function showAnalyze(text) {
  text = (text || "").trim();
  if (!text) return;
  sheet("句子解析", body => {
    const head = h("div.row", {}, h("div.grow.ja", { style: { fontSize: "18px", fontWeight: 600, lineHeight: 1.5 } }, text), bindSpeak(iconBtn("speaker", "朗读", null), () => text));
    const out = h("div");
    body.append(head, out);
    const run = async () => {
      out.textContent = ""; out.append(spinner("AI 正在拆解…"));
      try {
        const [d] = await Promise.all([api.post("api/ai/analyze", { text }), wordbook.load().catch(() => {})]);   // 先知道哪些词已经在生词本里
        fill(out, text, d);
      }
      catch (e) { out.textContent = ""; out.append(errBox(e, run)); }
    };
    run();
  });
}

function fill(out, text, d) {
  out.textContent = "";
  const detail = h("div.card.flat", { hidden: true, style: { marginTop: "6px" } });
  const grid = h("div.tok-grid");
  // 每个词记下它所在的那一句：按词的出现顺序在原文里定位
  const ja = sentences(text), zh = sentences(d.translation);
  let from = 0;
  const contextOf = t => {
    const at = text.indexOf(t.s, from);
    if (at >= 0) from = at + t.s.length;
    let end = 0;
    let i = ja.findIndex(x => { const k = text.indexOf(x, end); end = k + x.length; return at >= 0 && at < end; });
    if (i < 0) i = ja.findIndex(x => x.includes(t.s));
    const one = ja.length <= 1;
    return { example_ja: (one || i < 0 ? text : ja[i]).slice(0, 300),
      // 译文句数对得上才逐句配对，否则保留整段译文
      example_zh: (!one && i >= 0 && zh.length === ja.length ? zh[i] : d.translation || "").slice(0, 300) };
  };
  const picked = new Map();     // 原形 → { card, els }，同一个词在句中出现多次只存一条
  const tokens = [];
  (d.tokens || []).forEach(t => {
    const context = contextOf(t), word = t.base || t.s;
    const showR = t.r && t.r !== t.s;
    const el = h("button.tok" + (FUNC.test(t.p || "") ? ".func" : ""), { onclick: () => pick(t, word, context), "aria-pressed": "false" },
      h("div.r", {}, showR ? t.r : " "), h("div.s", {}, t.s), h("div.m", {}, t.m || ""));
    if (wordbook.has(word)) el.classList.add("added");
    tokens.push({ word, el });
    grid.append(el);
  });
  const save = h("button.btn.primary.grow", { onclick: () => saveAll() });
  const clearBtn = h("button.btn.ghost", { onclick: () => { picked.clear(); paint(); } }, "清除");
  const bar = h("div.row.pick-bar", {}, save, clearBtn);
  let saving = false;
  function paint() {
    tokens.forEach(({ word, el }) => {
      const on = picked.has(word);
      el.classList.toggle("selected", on); el.setAttribute("aria-pressed", String(on));
      el.classList.toggle("added", wordbook.has(word));
    });
    save.textContent = saving ? "保存中…" : picked.size ? `加入生词本（${picked.size}）` : "先点选要保存的词";
    save.disabled = saving || !picked.size;
    clearBtn.hidden = !picked.size; clearBtn.disabled = saving;
  }
  // 点一下选中，再点取消；下方显示刚点的这个词
  function pick(t, word, context) {
    if (saving) return;
    const has = wordbook.has(word);
    if (!has) {
      if (picked.has(word)) picked.delete(word);
      else picked.set(word, { word, kana: t.r && t.r !== word ? t.r : "", meaning: t.m || "", pos: t.p || "", ...context, source: "analyze" });
    }
    paint();
    detail.hidden = false; detail.textContent = "";
    detail.append(h("div.row", {},
      h("div.grow", {}, h("b", { style: { fontSize: "18px" } }, word), t.base && t.base !== t.s ? h("span.faint.small", {}, "  （原形，句中：" + t.s + "）") : null,
        has ? h("span.badge.ok", { style: { marginLeft: "8px" } }, "已在生词本") : null,
        h("div.muted.small", {}, [t.r, t.p].filter(Boolean).join(" · ")), h("div", {}, t.m || "")),
      bindSpeak(iconBtn("speaker", "朗读", null), () => word)),
      h("div.faint.small", { style: { marginTop: "6px" } }, "例句：" + context.example_ja));
    detail.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  async function saveAll() {
    saving = true; paint();
    let n = 0;
    try {
      for (const [word, card] of [...picked]) { await wordbook.add(card, true); picked.delete(word); n++; }
      toast(`已加入生词本 ${n} 个词`);
    } catch (e) { toast(`已加入 ${n} 个，其余保存失败：${e.message}`); }   // 没存上的词保持选中，可直接重试
    saving = false; paint();
  }
  paint();
  out.append(h("div.note-box", { style: { margin: "10px 0" } }, d.translation || ""), h("div.faint.tiny", {}, "点击选中词语（可多选），再点取消"), grid, detail, bar);
  if (d.grammar?.length) {
    out.append(h("h2.sec", {}, "语法点"), ...d.grammar.map(g => h("div", { style: { margin: "6px 0" } }, h("b", {}, g.point), h("span.muted", {}, "　" + g.note))));
  }
}
