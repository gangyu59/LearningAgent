"""从对话里挑生词：本地分词（janome，离线），不调用 AI。

分词器是延迟加载的：没装 janome 时只有这个功能提示不可用，其余功能照常。"""
import json
import re
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RANK = {"N5": 5, "N4": 4, "N3": 3, "N2": 2, "N1": 1}

# 初学就会的高频词，按 N5 处理（词典里没收的部分）
BASIC = set("""
する ある いる なる できる いう 言う 行く いく 来る くる 見る みる 聞く きく 思う おもう 知る しる 分かる わかる 持つ もつ
食べる 飲む 買う 書く 読む 話す 出る 入る 帰る 待つ 使う 作る 会う 寝る 起きる 歩く 走る 乗る 降りる 着く 開ける 閉める
やる くれる もらう あげる 下さる くださる いただく 置く 取る 立つ 座る 住む 働く 休む 始まる 終わる 呼ぶ 死ぬ 遊ぶ 泳ぐ
いい よい 良い 悪い 大きい 小さい 新しい 古い 高い 安い 多い 少ない 長い 短い 早い 速い 遅い 暑い 寒い 熱い 冷たい 近い 遠い
おいしい 美味しい 楽しい 嬉しい うれしい 難しい 易しい やさしい ない 欲しい ほしい 好き 嫌い 上手 下手 元気 静か 有名 便利 大丈夫
今 今日 明日 昨日 毎日 朝 昼 夜 晩 午前 午後 週 月 年 時 時間 分 日 人 方 方法 事 こと もの 物 所 ところ 時々 いつも よく
とても すごく 少し ちょっと もう まだ また ぜひ たくさん 全部 一番 本当 ゆっくり すぐ どう どうぞ そう こう
私 駅 店 家 部屋 学校 会社 先生 学生 友達 子供 男 女 名前 国 町 道 車 電車 バス 水 お茶 ご飯 肉 魚 野菜 料理 お金 円 本 映画 音楽
右 左 前 後ろ 上 下 中 外 隣 一 二 三 一人 二人 お願い 様 さん 方々 以上 以下 場合 感じ 気 予定
ごはん ひる あさ よる あと まず もっと 他 先 本当 本当に 一緒 食事 飲み物 旅行 甘い 重い 大好き のる もう一度
テーブル メニュー ケーキ スープ レストラン ホテル コーヒー パン タクシー テレビ ニュース ドア ペン ノート トイレ バス パスポート エレベーター
""".split())

# 可能形等并回常用原形；分词词典里个别旧式读音改成现代写法
LEMMA = {"いただける": "いただく"}
READING_FIX = {"あづける": "あずける"}

_KATA = re.compile(r"^[ァ-ヶー]+$")
_KANJI = re.compile(r"[一-龠々]")
_JA = re.compile(r"[ぁ-んァ-ヶ一-龠々]")
_NOUN_OK = ("一般", "サ変接続", "形容動詞語幹", "副詞可能", "ナイ形容詞語幹", "代名詞", "固有名詞")


def hira(s: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s or "")


def sentences(text: str) -> list:
    return [x.strip() for x in re.findall(r"[^。！？!?\n]+[。！？!?]*[」』”）)]*", text or "") if x.strip()]


@lru_cache(maxsize=1)
def tokenizer():
    vendor = str(ROOT / "vendor")      # Mac mini 借用别的项目的解释器，分词库装在本项目目录里，不动那个环境
    if vendor not in sys.path:
        sys.path.append(vendor)
    try:
        from janome.tokenizer import Tokenizer
    except ImportError:
        raise RuntimeError("服务器还没安装分词库 janome，暂时不能提取生词")
    return Tokenizer()


def _useful(pos: list) -> bool:
    major, sub = pos[0], pos[1] if len(pos) > 1 else ""
    if major == "名詞":
        return sub in _NOUN_OK          # 排除数词、接尾、非自立
    if major in ("動詞", "形容詞"):
        return sub == "自立"
    return major in ("副詞", "接続詞", "連体詞", "感動詞")


@lru_cache(maxsize=20000)
def words_in(sentence: str) -> tuple:
    """一句话里值得学的词：((原形, 词性), …)。相邻的片假名名词合成一个词（チェック+イン）。"""
    out, prev_kata = [], False
    for t in tokenizer().tokenize(sentence):
        pos = t.part_of_speech.split(",")
        base = t.base_form if t.base_form and t.base_form != "*" else t.surface
        base = LEMMA.get(base, base)
        # 分词库不认识的假名碎片（多半是语音识别的错字）不算词；不认识的片假名词、汉字词（試着）保留
        if str(getattr(t, "node_type", "")) == "UNKNOWN" and not (_KATA.match(t.surface) or _KANJI.search(t.surface)):
            prev_kata = False
            continue
        kata = pos[0] == "名詞" and bool(_KATA.match(t.surface))
        if kata and prev_kata and out:
            out[-1] = (out[-1][0] + t.surface, "名詞")
            continue
        prev_kata = False
        if not _useful(pos) or not _JA.search(base) or (len(base) == 1 and "ぁ" <= base <= "ヶ"):
            continue
        out.append((base, pos[0]))
        prev_kata = kata
    return tuple(out)


@lru_cache(maxsize=20000)
def reading(word: str) -> str:
    parts = []
    for t in tokenizer().tokenize(word):
        parts.append(t.reading if t.reading != "*" else t.surface)
    r = hira("".join(parts))
    r = READING_FIX.get(r, r)
    return "" if r == hira(word) else r


@lru_cache(maxsize=1)
def dictionary() -> dict:
    """本地词典：词形 → {kana, level, meaning}。"""
    out = {}
    for e in json.loads((ROOT / "web" / "content" / "dictionary.json").read_text("utf-8")):
        item = {"kana": e.get("kana", ""), "level": e.get("level", ""), "meaning": "；".join(e.get("meanings") or [])}
        out[e["word"]] = item
    return out


@lru_cache(maxsize=1)
def by_kana() -> dict:
    """假名 → 词典词形，只收读音唯一的（たべる → 食べる）。"""
    seen = {}
    for word, e in dictionary().items():
        if e["kana"] and e["kana"] != word:
            seen.setdefault(e["kana"], []).append(word)
    return {k: v[0] for k, v in seen.items() if len(v) == 1}


def glossary(c) -> dict:
    """已经知道释义的词：以前解析句子时存下的缓存 + 本地词典（词典优先）。"""
    out = {}
    for r in c.execute("SELECT value FROM ai_cache WHERE key LIKE 'analyze:%'"):
        try:
            for t in json.loads(r[0]).get("tokens", []):
                w = t.get("base") or t.get("s")
                if w and t.get("m"):
                    out.setdefault(w, {"kana": "", "level": "", "meaning": t["m"]})
        except (ValueError, AttributeError, TypeError):
            continue
    for r in c.execute("SELECT key, value FROM ai_cache WHERE key LIKE 'gloss:%'"):
        try:
            v = json.loads(r[1])
            if v.get("meaning"):
                out[r[0][6:]] = {"kana": v.get("kana", ""), "level": "", "meaning": v["meaning"]}
        except (ValueError, AttributeError, TypeError):
            continue
    out.update(dictionary())
    return out


def extract(sessions: list, have: dict, known: set, gloss: dict) -> list:
    """sessions 按时间从早到晚；返回里面值得学的词。have = 生词库里的词和假名 → 是否复习过，known = 标过“认识了”的词。

    已在生词库的词也返回（book = "unseen" 没复习过 / "reviewed"），否则界面上看起来像是漏掉了。"""
    found = {}
    for s in sessions:
        for m in s:
            lines = sentences(m.get("content", ""))
            zh = sentences(m.get("zh", ""))
            for i, line in enumerate(lines):
                for word, pos in words_in(line):
                    # 假名写法并到词典里的写法上，免得“たべる”和“食べる”各算一个
                    if all("ぁ" <= ch <= "ゖ" or ch == "ー" for ch in word):
                        if word not in have:
                            word = by_kana().get(word, word)
                    it = found.get(word)
                    if it:
                        it["count"] += 1
                        continue
                    g = gloss.get(word, {})
                    kana = g.get("kana") or reading(word)
                    seen = have.get(word)
                    found[word] = {
                        "book": "" if seen is None else "reviewed" if seen else "unseen",
                        "word": word, "kana": "" if kana == word else kana, "pos": pos,
                        "level": g.get("level") or ("N5" if word in BASIC or kana in BASIC else ""), "meaning": g.get("meaning", ""),
                        "count": 1, "known": word in known, "example_ja": line[:300],
                        # 译文句数对得上才逐句配对，否则给整段译文
                        "example_zh": (zh[i] if len(zh) == len(lines) else m.get("zh", ""))[:300],
                    }
    # 出现多的在前；次数相同时难的在前（没有级别的排在 N1 之后、N5 之前）
    return sorted(found.values(), key=lambda x: (-x["count"], RANK.get(x["level"], 2.5), x["word"]))
