"""生词提取与接口（假分词器，不依赖 janome，不调用 AI）。"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server import vocab  # noqa: E402


class Tok:
    def __init__(self, s, pos, base=None):
        self.surface, self.base_form, self.part_of_speech, self.reading = s, base or s, pos, "*"


class Fake:
    """按空格分词，写法：表层/词性/原形"""
    def tokenize(self, text):
        return [Tok(*p.split("/")) if "/" in p else Tok(p, "記号,一般") for p in text.rstrip("。").split()]


class VocabTest(unittest.TestCase):
    def setUp(self):
        self.old = vocab.tokenizer
        vocab.tokenizer = lambda: Fake()
        vocab.words_in.cache_clear(), vocab.reading.cache_clear()

    def tearDown(self):
        vocab.tokenizer = self.old
        vocab.words_in.cache_clear(), vocab.reading.cache_clear()

    def test_filters_and_merges(self):
        s = ("チェック/名詞,サ変接続 イン/名詞,一般 は/助詞,係助詞 山田/名詞,固有名詞 私/名詞,代名詞 二/名詞,数 "
             "拝見/名詞,サ変接続 し/動詞,自立/する て/助詞,接続助詞 い/動詞,非自立/いる。")
        self.assertEqual([w for w, _ in vocab.words_in(s)], ["チェックイン", "山田", "私", "拝見", "する"])

    def test_unknown_fragments_dropped_and_lemma_merged(self):
        class T(Fake):
            def tokenize(self, text):
                out = super().tokenize(text)
                for t in out:
                    t.node_type = "UNKNOWN" if t.surface in ("ぷです", "ビジュー") else "SYS_DICT"
                return out
        vocab.tokenizer = lambda: T()
        self.assertEqual([w for w, _ in vocab.words_in("ぷです/名詞,一般 ビジュー/名詞,一般 いただける/動詞,自立。")], ["ビジュー", "いただく"])

    def test_keeps_unknown_kanji_and_function_like_words(self):
        class T(Fake):
            def tokenize(self, text):
                out = super().tokenize(text)
                for t in out:
                    t.node_type = "UNKNOWN" if t.surface == "試着" else "SYS_DICT"
                return out
        vocab.tokenizer = lambda: T()
        self.assertEqual([w for w, _ in vocab.words_in("試着/名詞,一般 しかし/接続詞,* 小さな/連体詞,* なるほど/感動詞,* どちら/名詞,代名詞。")],
                         ["試着", "しかし", "小さな", "なるほど", "どちら"])

    def test_extract_counts_excludes_and_sorts(self):
        msgs = [{"content": "禁煙/名詞,サ変接続。水/名詞,一般。", "zh": "禁烟。水。"}, {"content": "禁煙/名詞,サ変接続 席/名詞,一般。", "zh": "x"}]
        out = vocab.extract([msgs], {"水": False}, {"席"}, {"禁煙": {"meaning": "禁烟", "level": "N3", "kana": "きんえん"}})
        self.assertEqual([(x["word"], x["count"], x["known"]) for x in out], [("禁煙", 2, False), ("席", 1, True), ("水", 1, False)])
        self.assertEqual([x["book"] for x in out], ["", "", "unseen"])
        self.assertEqual((out[0]["example_ja"], out[0]["example_zh"], out[0]["meaning"]), ("禁煙/名詞,サ変接続。", "禁烟。", "禁烟"))

    def test_known_and_new_word_libraries_are_exclusive(self):
        from server import db, routes_data, routes_vocab
        old = db.DB_PATH
        with tempfile.TemporaryDirectory() as d:
            db.DB_PATH = Path(d) / "t.db"
            try:
                db.init()
                words = lambda: (routes_data.card_words()["words"], [x["word"] for x in routes_vocab.list_known()["items"]])
                card = routes_data.add_card(routes_data.CardIn(word="模様"))["card"]
                routes_data.del_card(card["id"])
                self.assertEqual(words(), ([], ["模様"]))
                routes_data.add_cards(routes_data.CardsBulk(cards=[routes_data.CardIn(word="模様")]))
                self.assertEqual(words(), ([], ["模様"]))
                routes_data.add_card(routes_data.CardIn(word="模様"))
                self.assertEqual(words(), (["模様"], []))
                routes_vocab.set_known(routes_vocab.KnownIn(words=["模様"]))
                self.assertEqual(words(), ([], ["模様"]))
                with db.conn() as c:
                    c.execute("DELETE FROM known_words")
                db.init()                       # 旧版本删过的词补进熟词库
                self.assertEqual(words(), ([], ["模様"]))
            finally:
                db.DB_PATH = old


if __name__ == "__main__":
    unittest.main()
