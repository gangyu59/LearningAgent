/* 字典：词典（本地 605 词 + AI 查询）/ 生词库 / 熟词库。 */
import { h, header, seg, spinner, empty, toast, iconBtn, ico, sheet } from "../ui.js";
import { api, errBox, LS } from "../api.js";
import { toRomaji } from "../romaji.js";
import { settings, content, wordbook, cardFromEntry, LEVELS } from "../store.js";
import { icon } from "../icons.js";
import { bindSpeak, say, stopAll, unlock, prefetch } from "../audio.js";
import { showAnalyze } from "../analyze.js";

const TABS = [["dict", "词典"], ["book", "生词库"], ["known", "熟词库"]];

export async function mount(root, parts) {
  const tab = TABS.some(t => t[0] === parts[0]) ? parts[0] : "dict";
  const page = h("div.page"); root.append(page);
  page.append(header("字典"), seg(TABS, tab, t => (location.hash = "#/words/" + t)), h("div", { style: { height: "14px" } }));
  const body = h("div"); page.append(body);
  const cleanups = [];
  await ({ dict, book, known }[tab])(body, cleanups);
  return () => cleanups.forEach(f => f());
}

/* ═════════════ 词典 ═════════════ */
const norm = s => (s || "").toLowerCase().replace(/[\s'’\-・]/g, "");

async function dict(body) {
  body.append(spinner());
  let all;
  try { [all] = await Promise.all([content("dictionary.json"), wordbook.load()]); } catch (e) { body.textContent = ""; body.append(errBox(e)); return; }
  body.textContent = "";
  const st = { q: "", level: "", pos: "", shown: 40, ai: [] };
  const input = h("input", { type: "search", placeholder: "输入日语、假名、罗马字或中文意思", autocomplete: "off", oninput: () => { st.q = input.value.trim(); st.shown = 40; st.ai = []; draw(); } });
  const lvBox = h("div"), posBox = h("div"), res = h("div.list");
  const POS = ["名词", "动词", "形容词", "副词", "短语"];
  const drawChips = () => {
    lvBox.textContent = ""; posBox.textContent = "";
    lvBox.append(h("div.chips.scroll", {}, ...[["", "全部"], ...LEVELS.map(l => [l, l])].map(([v, t]) => h("button.chip" + (st.level === v ? ".on" : ""), { onclick: () => { st.level = v; st.shown = 40; drawChips(); draw(); } }, t))));
    posBox.append(h("div.chips.scroll", {}, ...[["", "全部词性"], ...POS.map(p => [p, p])].map(([v, t]) => h("button.chip" + (st.pos === v ? ".on" : ""), { onclick: () => { st.pos = v; st.shown = 40; drawChips(); draw(); } }, t))));
  };
  function score(e, q, nq) {
    if (e.word === q || e.kana === q) return 0;
    if (e.word.startsWith(q) || e.kana.startsWith(q)) return 1;
    if (e.word.includes(q) || e.kana.includes(q)) return 2;
    if (norm(e.romaji) === nq) return 1;
    if (nq && norm(e.romaji).includes(nq)) return 3;
    if (e.meanings.some(m => m.includes(q))) return 3;
    return -1;
  }
  function draw() {
    res.textContent = "";
    let items = all.filter(e => (!st.level || e.level === st.level) && (!st.pos || e.pos === st.pos));
    if (st.q) {
      const nq = norm(st.q);
      items = items.map(e => [score(e, st.q, nq), e]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    } else { const li = e => (LEVELS.indexOf(e.level) < 0 ? 9 : LEVELS.indexOf(e.level)); items = items.slice().sort((a, b) => li(a) - li(b)); }
    const aiRows = st.ai.map(e => entryCard(e, true));
    const rows = items.slice(0, st.shown).map(e => entryCard(e));
    res.append(h("div.faint.small", { style: { margin: "0 2px" } }, st.q ? `找到 ${items.length} 个` : `共 ${items.length} 个词`), ...aiRows, ...rows);
    if (items.length > st.shown) res.append(h("button.btn.block", { onclick: () => { st.shown += 60; draw(); } }, `显示更多（还有 ${items.length - st.shown} 个）`));
    if (st.q && items.length < 4 && !st.ai.length) {
      const b = h("button.btn.primary.block", { onclick: async () => {
        b.disabled = true; b.textContent = "AI 查询中…";
        try { const r = await api.post("api/ai/lookup", { q: st.q }); st.ai = r.entries || []; if (!st.ai.length) toast("AI 也没找到这个词"); draw(); }
        catch (e) { toast(e.message); b.disabled = false; b.textContent = `让 AI 查「${st.q}」`; }
      } }, ico("zap"), ` 让 AI 查「${st.q}」`);
      res.append(b);
    }
  }
  body.append(h("div.search", {}, h("span", { html: icon("search") }), input), h("div", { style: { height: "10px" } }), lvBox, h("div", { style: { height: "8px" } }), posBox, h("div", { style: { height: "12px" } }), res);
  drawChips(); draw();
}

/** 词条卡片：点开看例句、活用、联想；可朗读、加入生词库 */
function entryCard(e, ai) {
  const open = h("div", { hidden: true });
  const addBtn = h("button.icon-btn", { title: "加入生词库", "aria-label": "加入生词库" });
  const paintAdd = () => { const has = wordbook.has(e.word); addBtn.innerHTML = icon(has ? "check" : "plus"); addBtn.classList.toggle("fav-on", has); };
  paintAdd();
  addBtn.onclick = async ev => { ev.stopPropagation(); if (wordbook.has(e.word)) return toast("已经在生词库里了"); try { await wordbook.add(cardFromEntry(e, ai ? "ai" : "dict")); paintAdd(); } catch (err) { toast(err.message); } };
  const card = h("div.card.tap", { onclick: () => { open.hidden = !open.hidden; if (!open.hidden && !open.childElementCount) fillDetail(); } },
    h("div.row", {},
      h("div.grow", {}, h("div", { style: { display: "flex", alignItems: "baseline", gap: "8px", flexWrap: "wrap" } },
        h("b.ja", { style: { fontSize: "20px" } }, e.word), e.kana && e.kana !== e.word ? h("span.muted", {}, e.kana) : null,
        e.level ? h("span.badge", {}, e.level) : null, e.pos ? h("span.badge.pink", {}, e.pos) : null, ai ? h("span.badge.ok", {}, "AI") : null),
        h("div.muted", {}, (e.meanings || []).join("；"))),
      bindSpeak(iconBtn("speaker", "朗读", null), () => e.kana || e.word), addBtn), open);
  function fillDetail() {
    if (e.romaji) open.append(h("div.faint.small", { style: { marginTop: "8px" } }, e.romaji));
    (e.examples || []).forEach(x => open.append(h("div.ex", {}, bindSpeak(iconBtn("speaker", "朗读", null), () => x.ja),
      h("div.grow", { onclick: ev => { ev.stopPropagation(); showAnalyze(x.ja); } }, h("div.ja-t", {}, x.ja), x.romaji ? h("div.kana", {}, x.romaji) : null, x.zh ? h("div.zh", {}, x.zh) : null))));
    if (e.conjugations && Object.keys(e.conjugations).length) open.append(h("div.small", { style: { margin: "6px 0" } }, ...Object.entries(e.conjugations).map(([k, v]) => h("span", { style: { marginRight: "14px" } }, h("span.faint", {}, k + " "), h("b.ja", {}, v)))));
    if (e.association) open.append(h("div.note-box", { style: { margin: "6px 0" } }, "💭 " + e.association));
    if (e.note) open.append(h("div.note-box", { style: { margin: "6px 0" } }, "📝 " + e.note));
    const rel = [...(e.related || []), ...(e.synonyms || [])];
    if (rel.length) open.append(h("div.small.muted", {}, "相关：" + rel.join("、")));
  }
  return card;
}

/* 生词库 / 熟词库共用：翻译、罗马音开关（记住选择，用于遮住答案自测） */
function viewToggles(list) {
  const st = { zh: LS.get("words_zh", "1") === "1", ro: LS.get("words_ro", "0") === "1" };
  const apply = () => { list.classList.toggle("hide-zh", !st.zh); list.classList.toggle("show-ro", st.ro); };
  const chip = (label, key, lsKey) => { const b = h("button.chip", { onclick: () => { st[key] = !st[key]; LS.set(lsKey, st[key] ? "1" : "0"); b.classList.toggle("on", st[key]); apply(); } }, label); b.classList.toggle("on", st[key]); return b; };
  apply();
  return h("div.chips", { style: { margin: "10px 0" } }, chip("翻译", "zh", "words_zh"), chip("罗马音", "ro", "words_ro"));
}
const readingCache = new Map();
/* 没有假名的词（朝、時間…）向后端取读音，再转罗马音 */
async function fillReadings(items) {
  const need = [...new Set(items.filter(it => !it.kana && !toRomaji(it.word) && !readingCache.has(it.word)).map(it => it.word))];
  for (let i = 0; i < need.length; i += 200) {
    try { Object.entries((await api.post("api/vocab/readings", { words: need.slice(i, i + 200) })).readings).forEach(([w, k]) => readingCache.set(w, k)); }
    catch { break; }
  }
}
/* 没有释义的词：让 AI 补一次（后端缓存），补完重画 */
async function fillMeanings(items) {
  const need = items.filter(it => !it.meaning).map(it => it.word);
  if (!need.length) return false;
  try {
    const g = (await api.post("api/vocab/gloss", { words: need })).items;
    let any = false;
    items.forEach(it => { const v = g[it.word]; if (v && !it.meaning) { it.meaning = v.meaning; if (!it.kana && v.kana && v.kana !== it.word) it.kana = v.kana; any = true; } });
    return any;
  } catch { return false; }
}
const romaOf = it => toRomaji(it.kana || it.word) || toRomaji(readingCache.get(it.word) || "");
const roSpan = it => { const r = romaOf(it); return r ? h("div.faint.small.w-ro", {}, r) : null; };

/* ═════════════ 熟词库 ═════════════ */
async function known(body) {
  const st = { q: "", items: [], shown: 100 };
  const search = h("input", { type: "search", placeholder: "搜索熟词", oninput: () => { st.q = search.value.trim(); st.shown = 100; draw(); } });
  const list = h("div.list");
  body.append(h("p.muted.small", {}, "认识的词和从生词库删掉的词。挑生词时不再列出。"), h("div.search", {}, h("span", { html: icon("search") }), search), viewToggles(list), list);
  async function load() {
    list.textContent = ""; list.append(spinner());
    try { st.items = (await api.get("api/vocab/known")).items; await fillReadings(st.items); draw(); if (await fillMeanings(st.items)) draw(); } catch (e) { list.textContent = ""; list.append(errBox(e, load)); }
  }
  function row(it) {
    const out = h("button.btn.sm.ghost", { onclick: async () => {
      out.disabled = true;
      try { await api.post("api/vocab/known", { words: [it.word], known: false }); } catch (e) { out.disabled = false; return toast(e.message); }
      st.items = st.items.filter(x => x !== it); draw();
    } }, "移出");
    return h("div.card", {}, h("div.row", {},
      h("div.grow", {}, h("b.ja", { style: { fontSize: "18px" } }, it.word), it.kana && it.kana !== it.word ? h("span.muted", {}, "　" + it.kana) : null, roSpan(it), it.meaning ? h("div.muted.small.w-zh", {}, it.meaning) : null),
      bindSpeak(iconBtn("speaker", "朗读", null), () => it.kana || it.word), out));
  }
  function draw() {
    list.textContent = "";
    const items = st.items.filter(it => (it.word + it.kana + it.meaning).includes(st.q));
    if (!items.length) return list.append(st.q ? empty("🔎", "没有符合的词") : empty("✅", "熟词库是空的", "挑生词时点“认识了”的词会放到这里"));
    list.append(h("div.faint.small", {}, `共 ${items.length} 个`), ...items.slice(0, st.shown).map(row));
    if (items.length > st.shown) list.append(h("button.btn.block", { onclick: () => { st.shown += 100; draw(); } }, `显示更多（还有 ${items.length - st.shown} 个）`));
  }
  load();
}

/* ═════════════ 生词库 ═════════════ */
async function book(body, cleanups) {
  const st = { filter: "all", q: "", items: [], total: 0, stats: null };
  const bar = h("div"), search = h("input", { type: "search", placeholder: "搜索生词", oninput: () => { st.q = search.value.trim(); reload(); } });
  const list = h("div.list"), more = h("div");
  const FILTERS = [["all", "全部"], ["due", "待复习"], ["new", "新词"], ["weak", "易错"], ["mastered", "已掌握"]];

  /* 一键朗读：当前筛选下的所有生词，按列表顺序读「单词 → 所在句子」 */
  let playing = null;
  const playBtn = h("button.btn.primary.block.play-all", { onclick: () => (playing ? stopPlay() : playAll()) }, "▶ 一键朗读");
  function stopPlay(silence = true) {
    if (!playing) return;
    playing = null; playBtn.textContent = "▶ 一键朗读"; playBtn.classList.remove("on");
    list.querySelectorAll(".playing").forEach(x => x.classList.remove("playing"));
    if (silence) stopAll();
  }
  const query = offset => `api/cards?filter=${st.filter}&q=${encodeURIComponent(st.q)}&limit=200&offset=${offset}`;
  async function playAll() {
    if (!st.items.length) return toast("没有可以朗读的生词");
    unlock(); stopAll();
    const run = playing = {};
    playBtn.textContent = "■ 停止朗读"; playBtn.classList.add("on");
    try {
      while (st.items.length < st.total) {            // 还没加载的词先全部取回来
        const r = await api.get(query(st.items.length));
        if (playing !== run) return;
        if (!r.items.length) break;
        st.items.push(...r.items); st.total = r.total;
      }
    } catch (e) { toast(e.message); return stopPlay(); }
    draw();
    const queue = [...st.items];
    for (let i = 0; i < queue.length; i++) {
      if (playing !== run) return;
      const c = queue[i], row = list.querySelector(`[data-id="${c.id}"]`);
      if (!row) continue;                              // 播放途中被删掉的词
      list.querySelectorAll(".playing").forEach(x => x.classList.remove("playing"));
      row.classList.add("playing"); row.scrollIntoView({ block: "center", behavior: "smooth" });
      playBtn.textContent = `■ 停止朗读（${i + 1} / ${queue.length}）`;
      if (c.example_ja) prefetch(c.example_ja);
      await say(c.kana || c.word);
      if (playing !== run) return;
      if (c.example_ja && row.isConnected) await say(c.example_ja);
    }
    if (playing === run) stopPlay(false);
  }
  // 点单条朗读时结束整体朗读
  list.addEventListener("click", e => { if (e.target.closest('[aria-label="朗读"]')) stopPlay(false); }, true);
  cleanups.push(() => stopPlay());

  async function removeCard(c) {
    try { await api.del("api/cards/" + c.id); } catch (e) { return toast(e.message); }
    list.querySelector(`[data-id="${c.id}"]`)?.remove();
    st.items = st.items.filter(x => x.id !== c.id); st.total--;
    toast(`「${c.word}」已移入熟词库`);
    try { st.stats = await api.get("api/stats"); await wordbook.load(true); } catch { /* 下次刷新再同步 */ }
    drawBar();
    if (!st.items.length) reload();
  }

  async function reload() {
    stopPlay();
    list.textContent = ""; list.append(spinner());
    try {
      const [r, s] = await Promise.all([api.get(`api/cards?filter=${st.filter}&q=${encodeURIComponent(st.q)}&limit=50`), api.get("api/stats")]);
      st.items = r.items; st.total = r.total; st.stats = s; await wordbook.load(true); await fillReadings(st.items); draw();
    } catch (e) { list.textContent = ""; list.append(errBox(e, reload)); }
  }
  async function loadMore() {
    const r = await api.get(`api/cards?filter=${st.filter}&q=${encodeURIComponent(st.q)}&limit=50&offset=${st.items.length}`);
    st.items.push(...r.items); await fillReadings(r.items); draw();
  }
  function drawBar() {
    const s = st.stats;
    bar.textContent = "";
    bar.append(h("div.row.wrap", {}, h("div.grow.small.muted", {}, `共 ${s.total_cards} 个 · 待复习 ${s.due} · 已掌握 ${s.mastered}`),
      h("button.btn.sm", { onclick: openImport }, "从词库导入"), h("button.btn.sm.primary", { onclick: openAdd }, ico("plus"), " 添加")),
      h("div", { style: { height: "10px" } }), h("div.chips.scroll", {}, ...FILTERS.map(([v, t]) => h("button.chip" + (st.filter === v ? ".on" : ""), { onclick: () => { st.filter = v; reload(); } }, t))));
  }
  function draw() {
    const s = st.stats;
    drawBar();
    playBtn.hidden = !st.items.length;
    list.textContent = "";
    if (!st.items.length) {
      list.append(st.q || st.filter !== "all" ? empty("🔎", "没有符合的词") : empty("📒", "生词库是空的", "在词典里点 ＋ 添加，或从词库批量导入 N5 基础词", h("button.btn.primary", { onclick: openImport }, "导入 N5 词库")));
    } else st.items.forEach(c => list.append(cardRow(c)));
    more.textContent = "";
    if (st.items.length < st.total) more.append(h("button.btn.block", { onclick: loadMore }, `加载更多（${st.total - st.items.length}）`));
    if (s.due) more.append(h("a.btn.primary.lg.block", { href: "#/review", style: { marginTop: "12px" } }, `开始复习（${s.due}）`));
  }
  function cardRow(c) {
    const open = h("div", { hidden: true });
    const nextTxt = c.reps === 0 && c.lapses === 0 ? "新词" : c.due <= Date.now() / 1000 ? "待复习" : `${Math.max(1, Math.round((c.due - Date.now() / 1000) / 86400))} 天后`;
    const row = h("div.card.tap", { onclick: () => { open.hidden = !open.hidden; } },
      h("div.row", {}, h("div.grow", {}, h("div", { style: { display: "flex", gap: "8px", alignItems: "baseline", flexWrap: "wrap" } }, h("b.ja", { style: { fontSize: "19px" } }, c.word),
        c.kana ? h("span.muted", {}, c.kana) : null, h("span.badge" + (nextTxt === "待复习" ? ".pink" : ""), {}, nextTxt)), roSpan(c), h("div.muted.w-zh", {}, c.meaning || "（没有释义）")),
        bindSpeak(iconBtn("speaker", "朗读", null), () => c.kana || c.word),
        iconBtn("trash", "删除（移入熟词库）", ev => { ev.stopPropagation(); ev.currentTarget.disabled = true; removeCard(c); })),
      c.example_ja ? h("div.card-ex.ja", {}, c.example_ja) : null,
      open);
    row.dataset.id = c.id;
    open.append(
      c.example_ja ? h("div.ex", {}, bindSpeak(iconBtn("speaker", "朗读", null), () => c.example_ja), h("div.grow", {}, h("div.ja-t", {}, c.example_ja), c.example_zh ? h("div.zh.w-zh", {}, c.example_zh) : null)) : null,
      c.note ? h("div.note-box", {}, c.note) : null,
      h("div.row.small.faint", { style: { marginTop: "8px" } }, h("span.grow", {}, `${new Date(c.created_at * 1000).toLocaleDateString("zh-CN")} 加入 · 复习 ${c.reps} 次 · 忘记 ${c.lapses} 次` + (c.source ? " · 来源：" + ({ dict: "词典", chat: "对话", writing: "故事/文章", analyze: "句子解析", translate: "翻译", ai: "AI 查词", import: "词库导入", manual: "手动" }[c.source] || c.source) : ""))));
    return row;
  }

  function openAdd() {
    sheet("添加生词", (b, close) => {
      const w = h("input", { type: "text", placeholder: "单词（汉字或假名）", maxLength: 60 }), m = h("input", { type: "text", placeholder: "中文释义（留空则让 AI 补全）", maxLength: 200 });
      const ok = h("button.btn.primary.block", { onclick: async () => {
        const word = w.value.trim(); if (!word) return toast("请输入单词");
        ok.disabled = true; ok.textContent = "保存中…";
        try {
          let card = { word, meaning: m.value.trim(), source: "manual" };
          if (!card.meaning) {
            ok.textContent = "AI 补全中…";
            const e = (await api.post("api/ai/lookup", { q: word })).entries?.[0];
            if (e) card = { ...cardFromEntry(e, "manual"), word };
          }
          await wordbook.add(card); close(); reload();
        } catch (e) { toast(e.message); ok.disabled = false; ok.textContent = "保存"; }
      } }, "保存");
      b.append(h("div.stack", {}, w, m, ok));
    });
  }
  async function openImport() {
    const all = await content("dictionary.json"); await wordbook.load(true);
    sheet("从词库导入", (b, close) => {
      b.append(h("p.muted.small", { style: { marginBottom: "10px" } }, "把词典里的词按 JLPT 级别批量加入生词库（已有的词会跳过）。导入后每次复习 20 张一组，不会一下子压过来。"));
      LEVELS.forEach(lv => {
        const ws = all.filter(e => e.level === lv), fresh = ws.filter(e => !wordbook.has(e.word));
        const btn = h("button.btn.sm.primary", { disabled: !fresh.length, onclick: async () => {
          btn.disabled = true; btn.textContent = "导入中…";
          try { const r = await api.post("api/cards/bulk", { cards: fresh.map(e => cardFromEntry(e, "import")) }); toast(`已导入 ${r.added} 个词`); close(); reload(); }
          catch (e) { toast(e.message); btn.disabled = false; btn.textContent = "导入"; }
        } }, fresh.length ? "导入" : "已全部导入");
        b.append(h("div.row", { style: { padding: "8px 0", borderBottom: "1px solid var(--line)" } }, h("b", { style: { width: "36px" } }, lv), h("div.grow.small.muted", {}, `${ws.length} 词，其中 ${fresh.length} 个还没在生词库`), btn));
      });
    });
  }

  body.append(h("div.search", {}, h("span", { html: icon("search") }), search), h("div", { style: { height: "10px" } }), bar, viewToggles(list), playBtn, list, more);
  await reload();
}
