/* 日语学习：课程 / 语法 / 听力 / 写作 / 测验。静态教材 + AI 讲解、出题、故事与文章。 */
import { h, header, seg, spinner, empty, toast, iconBtn, ico, copyText, jaOnly } from "../ui.js";
import { api, errBox, LS } from "../api.js";
import { settings, content, GROUPS, groupOf, pending } from "../store.js";
import { icon } from "../icons.js";
import { render } from "../md.js";
import { showAnalyze } from "../analyze.js";
import { say, stopAll, bindSpeak, prefetch, onSpeech, FEMALE, MALE } from "../audio.js";
import { createCast, genderOf } from "../avatar/index.js";
import { showVocab } from "../vocab.js";
import { writingPanel } from "./writing.js";
import { mount as mountTest } from "./test.js";

const KINDS = { lessons: "课程", grammar: "语法", listening: "听力", writing: "写作" };
const TABS = [...Object.entries(KINDS), ["test", "测验"]];
const GROUPS_OF = { lessons: GROUPS, grammar: [...GROUPS, ["common", "常用句型"]], listening: [...GROUPS, ["scenes", "场景"]], writing: [["ai", "AI 生成"], ["stories", "故事"]] };
const SUBTITLE = { lessons: "系统地学一个主题", grammar: "句型与例句", listening: "听对话，练听力", writing: "读故事和文章，自己写一写" };
const tabs = current => seg(TABS, current, k => (location.hash = `#/learn/${k}`));
// 故事原先在听力下，教材文件和进度记录沿用原来的位置
const fileOf = (kind, group) => `${kind === "writing" ? "listening" : kind}/${group}.json`;
const progressKind = kind => (kind === "writing" ? "listening" : kind);

export async function mount(root, parts) {
  const [kindRaw, group, id] = parts;
  if (kindRaw === "test") return mountTest(root, parts.slice(1), () => tabs("test"));
  if (kindRaw === "listening" && (group === "ai" || group === "stories")) { location.replace("#/learn/" + ["writing", group, id].filter(Boolean).join("/")); return; }
  const kind = KINDS[kindRaw] ? kindRaw : "lessons";
  const cleanups = [];
  const page = h("div.page"); root.append(page);
  if (group && id) await detail(page, kind, group, id, cleanups);
  else await list(page, kind, group || (kind === "writing" ? "ai" : groupOf(settings.level())), cleanups);
  return () => cleanups.forEach(f => f());
}

/* ───────────── 列表 ───────────── */
async function list(page, kind, group, cleanups) {
  page.append(header("日语学习", { sub: SUBTITLE[kind] }),
    tabs(kind),
    h("div", { style: { height: "12px" } }),
    h("div.chips.scroll", {}, ...GROUPS_OF[kind].map(([g, label]) => h("a.chip" + (g === group ? ".on" : ""), { href: `#/learn/${kind}/${g}`, style: { textDecoration: "none" } }, label))),
    h("div", { style: { height: "14px" } }));
  const box = h("div.list", {}, spinner());
  page.append(box);
  if (kind === "writing" && group === "ai") { box.className = ""; cleanups.push(writingPanel(box)); return; }
  try {
    const [items, prog] = await Promise.all([content(fileOf(kind, group)), api.get("api/progress")]);
    const done = prog[progressKind(kind)] || {};
    box.textContent = "";
    box.classList.add("cols");
    items.forEach(it => {
      const isDone = done[`${group}:${it.id}`] === "done";
      box.append(h("a.card.item" + (isDone ? ".done" : ""), { href: `#/learn/${kind}/${group}/${it.id}` },
        h("div.no", { html: isDone ? icon("check") : "" }, isDone ? null : it.id),
        h("div.grow", {}, h("div.t", {}, it.title), h("div.d", {}, it.description || it.objective || "")),
        h("span.faint", { html: icon("right") })));
    });
    const n = items.filter(it => done[`${group}:${it.id}`] === "done").length;
    if (kind === "lessons" || kind === "grammar") page.insertBefore(h("div.faint.small", { style: { margin: "-6px 2px 10px" } }, `已完成 ${n} / ${items.length}`), box);
  } catch (e) { box.textContent = ""; box.append(errBox(e, () => { page.textContent = ""; list(page, kind, group, cleanups); })); }
}

/* ───────────── 详情 ───────────── */
async function detail(page, kind, group, id, cleanups) {
  const back = `#/learn/${kind}/${group}`;
  page.append(spinner());
  let item, items = [];
  try {
    if (group === "ai") item = await api.get(`api/ai/passages/${encodeURIComponent(id)}`);
    else {
      items = await content(fileOf(kind, group));
      item = items.find(x => String(x.id) === id);
    }
  } catch (e) { page.textContent = ""; page.append(header("出错了", { back }), errBox(e)); return; }
  if (!page.isConnected) return;   // 加载期间已经翻到别处
  page.textContent = "";
  if (!item) { page.append(header("没找到", { back }), empty("🤔", "没有这一项")); return; }

  const key = `${group}:${item.id}`, pk = progressKind(kind), own = item.kind === "own";
  api.put("api/progress", { kind: pk, item: key, status: "seen" }).catch(() => {});
  page.append(header(item.title, { back, sub: item.description || item.objective }));
  const pagers = [h("div"), h("div")];   // 正文前后各一个，不用回列表就能换篇
  page.append(pagers[0]);
  const fillPagers = list => pagers.forEach(box => box.replaceChildren(...pager(list, item.id, `#/learn/${kind}/${group}`)));
  // AI 材料按类型（短故事/文章/自创作）分开翻，顺序同列表页
  if (group === "ai") api.get("api/ai/passages?limit=500").then(r => fillPagers(r.items.filter(x => x.kind === item.kind))).catch(() => {});
  else fillPagers(items);

  const doneBtn = h("button.btn", { onclick: async () => {
    try { await api.put("api/progress", { kind: pk, item: key, status: "done" }); doneBtn.className = "btn"; doneBtn.innerHTML = icon("check") + " 已完成"; doneBtn.disabled = true; toast("已标记完成 👍"); } catch (e) { toast(e.message); }
  } }, "标记完成");
  api.get("api/progress").then(p => { if ((p[pk] || {})[key] === "done") { doneBtn.innerHTML = icon("check") + " 已完成"; doneBtn.disabled = true; } }).catch(() => {});

  const actions = h("div.row.wrap", { style: { margin: "14px 0" } });
  let context = "", topic = item.title, quizMode = "mixed";

  if (kind === "lessons") {
    if (item.objective) page.append(h("div.note-box", {}, "🎯 " + item.objective));
    page.append(h("div.card", { style: { marginTop: "12px" } }, render(item.content)));
    context = item.content.slice(0, 2400);
  } else {
    context = dialogue(page, kind, item, cleanups);
    quizMode = kind === "listening" ? "listening" : kind === "writing" ? "reading" : "grammar";
  }

  if (kind === "writing" && group === "ai") actions.append(h("button.btn", { onclick: () => { stopAll(); showVocab({ passageId: item.id, title: item.title }); } }, "📝 挑生词"));
  actions.append(h("button.btn.primary", { onclick: () => { pending.quiz = { mode: quizMode, context, title: item.title, from: location.hash }; location.hash = "#/learn/test/run"; } }, ico("test"), " 按这篇出题"), doneBtn);
  page.append(actions);

  const TOPIC = { lessons: "日语课：", grammar: "语法：", listening: "听力材料：", writing: own ? "学习者的作文：" : "阅读材料：" };
  const ACTIONS = own ? [["correct", "批改润色"], ["practice", "出几道练习"]]
    : kind === "listening" || kind === "writing" ? [["more", "更多类似表达"], ["practice", "出几道练习"]] : [["explain", "讲解一下"], ["more", "多给几个例句"], ["practice", "出几道练习"]];
  const t = teachPanel({ topic: TOPIC[kind] + item.title, context, cleanups, actions: ACTIONS });
  page.append(t, pagers[1]);
}

/** 上一个 / 下一个，顺序与列表页一致；到头的一侧置灰 */
function pager(list, id, base) {
  const i = list.findIndex(x => x.id === id);
  if (i < 0 || list.length < 2) return [];
  const link = (it, label, ...parts) => it
    ? h("a.btn.sm", { href: `${base}/${it.id}`, title: it.title, "aria-label": `${label}：${it.title}` }, ...parts)
    : h("span.btn.sm.off", { "aria-disabled": "true" }, ...parts);
  return [h("div.pager", {},
    link(list[i - 1], "上一个", ico("left"), "上一个"),
    h("span.faint.small", {}, `${i + 1} / ${list.length}`),
    link(list[i + 1], "下一个", "下一个", ico("right")))];
}

/** 对话/例句列表 + 播放控制。返回给 AI/出题用的文字材料。 */
function dialogue(page, kind, item, cleanups) {
  const lines = item.dialog, trs = item.translation || [];
  const audible = kind === "listening" || kind === "writing";
  const speakers = [...new Set(lines.map(l => l.speaker))];
  const multi = speakers.length > 1 && audible;
  // 数字人：听力对话两个人物各说各的；读故事/文章一个人物，可以换
  const reading = kind === "writing", pair = !reading && multi;
  let who = LS.get("read_avatar_who") || genderOf(settings.get("voice")), cast = null;
  const voiceOf = sp => {
    if (reading && LS.get("chat_avatar") === "1") return who === "male" ? MALE : FEMALE;
    return !multi ? undefined : sp === speakers[0] ? FEMALE : sp === speakers[1] ? MALE : undefined;
  };
  const st = { playing: false, token: 0, slow: false, hide: false, rm: false, tr: kind === "grammar", cur: -1 };
  const listEl = h("div.dlg");
  const rowEls = lines.map((l, i) => {
    const sp = bindSpeak(iconBtn("speaker", "朗读", null), () => l.text, () => ({ voice: voiceOf(l.speaker), rate: st.slow ? -25 : undefined }));
    const row = h("div.line" + (multi && l.speaker === speakers[1] ? ".B" : "") + (l.p ? ".para" : ""), {},
      multi ? h("div.who", {}, l.speaker) : null,
      h("div.grow", {}, h("div.txt", { style: { cursor: "pointer" }, onclick: () => showAnalyze(l.text) }, l.text), h("div.rm", {}, l.romaji || ""), h("div.tr", {}, trs[i] || "")), sp);
    listEl.append(row); return row;
  });
  const apply = () => rowEls.forEach(r => {
    r.classList.toggle("hide", st.hide);
    r.querySelector(".rm").hidden = !st.rm; r.querySelector(".tr").hidden = !st.tr;
  });
  const toggle = (label, key, ic) => { const b = h("button.chip", { onclick: () => { st[key] = !st[key]; b.classList.toggle("on", st[key]); apply(); } }, label); b.classList.toggle("on", st[key]); return b; };

  const playBtn = h("button.btn.primary", {});
  const setPlay = () => { playBtn.innerHTML = icon(st.playing ? "pause" : "play") + (st.playing ? " 停止" : " 播放全部"); };
  async function playAll() {
    if (st.playing) { st.playing = false; st.token++; stopAll(); rowEls.forEach(r => r.classList.remove("now")); setPlay(); return; }
    st.playing = true; const tk = ++st.token; setPlay();
    for (let i = 0; i < lines.length && tk === st.token; i++) {
      rowEls.forEach(r => r.classList.remove("now")); rowEls[i].classList.add("now");
      rowEls[i].scrollIntoView({ block: "center", behavior: "smooth" });
      if (i + 1 < lines.length) prefetch(lines[i + 1].text, voiceOf(lines[i + 1].speaker) ?? settings.get("voice"), st.slow ? -25 : +settings.get("rate"));
      await say(lines[i].text, { voice: voiceOf(lines[i].speaker), rate: st.slow ? -25 : undefined });
      if (tk === st.token && !st.hide) await new Promise(r => setTimeout(r, 250));
    }
    if (tk === st.token) { st.playing = false; rowEls.forEach(r => r.classList.remove("now")); setPlay(); }
  }
  playBtn.onclick = playAll; setPlay();
  cleanups.push(() => { st.token++; st.playing = false; });

  const ctl = h("div.row.wrap", { style: { marginBottom: "12px" } }, playBtn,
    toggle("慢速", "slow"), audible && item.kind !== "own" ? toggle("先听后看", "hide") : null,
    lines.some(l => l.romaji) ? toggle("罗马音", "rm") : null, trs.some(Boolean) ? toggle("翻译", "tr") : null);
  // 只复制日语原文：同一段的句子接在一起，段落之间换行
  if (kind === "writing") ctl.append(h("button.chip", { onclick: () => copyText(lines.map((l, i) => (i && l.p ? "\n" : "") + l.text).join("")) }, ico("copy"), "复制全文"));
  apply();
  if (audible) {
    const stage = h("div.avatar-stage.sticky", { hidden: true });
    const whoBtn = h("button.btn.sm.avatar-who", { onclick: () => {
      who = who === "male" ? "female" : "male"; LS.set("read_avatar_who", who);
      if (st.playing) playAll();   // 先停下，换完声音再重新播
      stopAll(); document.querySelectorAll(".sp-on").forEach(b => b.classList.remove("on", "sp-on"));
      draw();
    } });
    const draw = () => {
      const on = LS.get("chat_avatar") === "1";
      cast?.dispose(); cast = null; stage.textContent = ""; stage.hidden = !on;
      if (!on) return;
      cast = createCast(stage, pair ? ["female", "male"] : [reading ? who : genderOf(settings.get("voice"))]);
      if (reading) { whoBtn.textContent = who === "male" ? "换女性" : "换男性"; stage.append(whoBtn); }
    };
    const chip = h("button.chip", { onclick: () => {
      const on = LS.get("chat_avatar") !== "1";
      LS.set("chat_avatar", on ? "1" : "0"); chip.classList.toggle("on", on); draw();
    } }, "数字人");
    chip.classList.toggle("on", LS.get("chat_avatar") === "1");
    ctl.append(chip);
    const texts = new Set(lines.map(l => jaOnly(l.text)));   // AI 老师讲解里的例句不归数字人念
    const off = onSpeech(speech => cast?.speak(speech && texts.has(speech.text) ? speech : null));
    cleanups.push(() => { off(); cast?.dispose(); cast = null; });
    page.append(stage);
    draw();
  }
  page.append(ctl, listEl);
  return lines.map((l, i) => (multi ? l.speaker + "：" : "") + l.text + (trs[i] ? `（${trs[i]}）` : "")).join("\n").slice(0, 2400);
}

/* ───────────── AI 老师面板（流式讲解） ───────────── */
function teachPanel({ topic, context, actions, cleanups }) {
  const out = h("div.card", { hidden: true, style: { marginTop: "12px" } });
  const body = h("div.rich");
  out.append(body);
  let ctl = null;
  cleanups.push(() => ctl?.abort());
  async function run(action, question = "") {
    ctl?.abort(); ctl = new AbortController();
    out.hidden = false; body.textContent = ""; body.append(spinner("AI 老师在写…"));
    let text = "";
    try {
      await api.sse("api/ai/teach", { action, topic, context, question, level: settings.level() }, ev => {
        if (ev.type !== "text") return;
        text += ev.text; render(text, body); body.classList.add("cursor");
      }, ctl.signal);
      body.classList.remove("cursor");
      if (!text.trim()) body.textContent = "（没有返回内容）";
    } catch (e) {
      body.classList.remove("cursor");
      if (e.name !== "AbortError") body.append(errBox(e, () => run(action, question)));
    }
  }
  const input = h("input", { type: "text", placeholder: "有疑问？问问 AI 老师…", maxLength: 300, onkeydown: e => { if (e.key === "Enter" && !e.isComposing) ask(); } });
  const ask = () => { const q = input.value.trim(); if (q) { input.value = ""; run("ask", q); } };
  return h("div", {}, h("h2.sec", {}, "AI 老师"),
    h("div.row.wrap", {}, ...actions.map(([a, label]) => h("button.btn.sm", { onclick: () => run(a) }, ico("zap"), " ", label))),
    h("div.row", { style: { marginTop: "10px" } }, input, h("button.btn.sm.primary", { onclick: ask }, "提问")), out);
}
