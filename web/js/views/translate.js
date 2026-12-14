/* 翻译助手：译文 + 接话建议 + 语法 + 生词。 */
import { h, header, seg, chips, spinner, toast, iconBtn, ico, copyText } from "../ui.js";
import { api, errBox } from "../api.js";
import { wordbook } from "../store.js";
import { icon } from "../icons.js";
import { bindSpeak } from "../audio.js";
import { showAnalyze } from "../analyze.js";

const LANGS = { zh: "中文", ja: "日语", en: "英语", fr: "法语" };
const VOICE = { zh: "zh-CN-XiaoxiaoNeural", en: "en-US-JennyNeural", fr: "fr-FR-DeniseNeural" };
const TAG = { zh: "zh-CN", ja: "ja-JP", en: "en-US", fr: "fr-FR" };
const speakOpts = lang => ({ voice: lang === "ja" ? undefined : VOICE[lang], lang: TAG[lang], raw: lang !== "ja" });

export async function mount(root) {
  const body = h("div.page"); root.append(body);
  body.append(header("翻译", { sub: "译文 + 语法 + 生词" }));
  const cleanups = [];
  await wordbook.load().catch(() => {});
  const st = { src: "zh", targets: ["ja"] };
  const ta = h("textarea", { placeholder: "输入要翻译的句子…", maxLength: 500 });
  const srcBox = h("div"), tgBox = h("div"), out = h("div.stack", { style: { marginTop: "14px" } });
  const draw = () => {
    srcBox.textContent = ""; tgBox.textContent = "";
    st.targets = st.targets.filter(t => t !== st.src); if (!st.targets.length) st.targets = [st.src === "ja" ? "zh" : "ja"];
    srcBox.append(seg([["zh", "中文"], ["ja", "日本語"], ["en", "English"]], st.src, v => { st.src = v; draw(); }));
    tgBox.append(chips(Object.entries(LANGS).filter(([k]) => k !== st.src), st.targets, v => { st.targets = st.targets.includes(v) ? st.targets.filter(x => x !== v) : [...st.targets, v].slice(-3); draw(); }, { multi: true }));
  };
  draw();
  let ctl = null; cleanups.push(() => ctl?.abort());
  const go = h("button.btn.primary.block", { onclick: async () => {
    const text = ta.value.trim(); if (!text) return toast("先输入要翻译的内容");
    ctl?.abort(); ctl = new AbortController();
    go.disabled = true; out.textContent = ""; out.append(spinner("AI 翻译中…"));
    try { const targets = [...st.targets]; show(out, text, await api.post("api/ai/translate", { text, src: st.src, targets }, ctl.signal), targets[0]); }
    catch (e) { out.textContent = ""; if (e.name !== "AbortError") out.append(errBox(e)); }
    go.disabled = false;
  } }, ico("translate"), " 翻译");
  body.append(h("div.stack", {}, srcBox, ta, h("div.small.muted", {}, "翻译成（最多 3 种）"), tgBox, go), out);
  const show = (box, text, d, tl) => {
    box.textContent = "";
    (d.results || []).forEach(r => box.append(h("div.card", {},
      h("div.row", {}, h("span.badge", {}, LANGS[r.lang] || r.lang), h("div.grow"), bindSpeak(iconBtn("speaker", "朗读", null), () => r.text, () => speakOpts(r.lang)),
        iconBtn("copy", "复制", () => copyText(r.text)), r.lang === "ja" ? iconBtn("search", "解析", () => showAnalyze(r.text)) : null),
      h("div", { style: { fontSize: "19px", fontWeight: 600, margin: "4px 0", lineHeight: 1.5 } }, r.text), r.reading ? h("div.faint.small", {}, r.reading) : null)));
    if (d.replies?.length) box.append(h("h2.sec", {}, "可以这样回 / 接话"), ...d.replies.map(r => h("div.card.flat.row", {},
      h("div.grow", {}, h("div", { style: { fontWeight: 600 } }, r.text), r.zh ? h("div.muted.small", {}, r.zh) : null),
      bindSpeak(iconBtn("speaker", "朗读", null), () => r.text, () => speakOpts(tl)), iconBtn("copy", "复制", () => copyText(r.text)))));
    if (d.grammar?.length) box.append(h("h2.sec", {}, "译文语法"), ...d.grammar.map(g => h("div", { style: { margin: "4px 0" } }, h("b", {}, g.point), h("span.muted", {}, "　" + g.note))));
    if (d.words?.length) box.append(h("h2.sec", {}, "译文生词"), ...d.words.map(w => {
      const b = h("button.icon-btn", { title: "加入生词库", html: icon(wordbook.has(w.w) ? "check" : "plus") });
      b.onclick = async () => { if (wordbook.has(w.w)) return; try { await wordbook.add({ word: w.w, kana: w.r && w.r !== w.w && tl === "ja" ? w.r : "", meaning: w.m || "", example_ja: tl === "ja" ? (d.results.find(r => r.lang === "ja")?.text || "") : "", source: "translate" }); b.innerHTML = icon("check"); } catch (e) { toast(e.message); } };
      return h("div.row", { style: { padding: "3px 0" } }, h("b", {}, w.w), h("span.muted", {}, w.r || ""), h("span.grow", { style: { textAlign: "right" } }, w.m), b);
    }));
  };
  return () => cleanups.forEach(f => f());
}
