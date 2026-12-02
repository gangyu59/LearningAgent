"""写作：自创作保存、中篇文章字数重试、按故事/文章挑生词。直接调用函数，不调用真实 Claude。"""
import asyncio
import tempfile
import unittest
from pathlib import Path

from server import db, llm, routes_ai, routes_vocab

try:
    import janome  # noqa: F401
    HAS_JANOME = True
except ImportError:
    HAS_JANOME = (Path(__file__).resolve().parent.parent / "vendor" / "janome").is_dir()


def article(n_chars: int) -> dict:
    each = n_chars // 5
    return {"title": "t", "description": "d", "translation": ["译"] * 5,
            "dialog": [{"speaker": "Narrator", "text": "あ" * (each - 1) + "。", "romaji": ""} for _ in range(5)]}


class WritingTest(unittest.TestCase):
    def setUp(self):
        self.old_db, self.old_ask = db.DB_PATH, llm.ask_json
        self.tmp = tempfile.TemporaryDirectory()
        db.DB_PATH = Path(self.tmp.name) / "w.db"
        db.init()

    def tearDown(self):
        db.DB_PATH, llm.ask_json = self.old_db, self.old_ask
        self.tmp.cleanup()

    def fake(self, *outs):
        calls, queue = [], list(outs)

        async def ask(system, user, **kw):
            calls.append(user)
            return queue.pop(0)
        llm.ask_json = ask
        return calls

    def gen(self, kind="article"):
        return asyncio.run(routes_ai.generate_passage(routes_ai.PassageIn(kind=kind)))

    def test_article_in_range_asks_once(self):
        calls = self.fake(article(400))
        d = self.gen()
        self.assertEqual(len(calls), 1)
        self.assertEqual(routes_ai.one_passage(d["id"])["kind"], "article")

    def test_short_article_retries_and_keeps_closer(self):
        calls = self.fake(article(150), article(380))
        self.assertEqual(routes_ai._length(self.gen()), 380)
        self.assertIn("150", calls[1])

    def test_broken_retry_keeps_first(self):
        self.fake(article(150), {"dialog": []})
        self.assertEqual(routes_ai._length(self.gen()), 150)

    def test_own_split_save_and_list(self):
        long = "あ" * 100 + "、" + "い" * 100
        d = routes_ai.save_own(routes_ai.OwnIn(text="今日は雨です。本を読みました\n\n" + long))
        self.assertEqual([x["text"] for x in d["dialog"][:2]], ["今日は雨です。", "本を読みました"])
        self.assertTrue(all(len(x["text"]) <= routes_ai.LINE_MAX for x in d["dialog"]))
        self.assertEqual("".join(x["text"] for x in d["dialog"][2:]), long)
        self.assertEqual([bool(x.get("p")) for x in d["dialog"]], [True, False, True, False])
        self.assertEqual(d["title"], "今日は雨です。")
        self.assertEqual(routes_ai.passages()["items"][0]["id"], d["id"])

    def test_blank_own_rejected(self):
        with self.assertRaises(routes_ai.HTTPException):
            routes_ai.save_own(routes_ai.OwnIn(text="  \n "))

    @unittest.skipUnless(HAS_JANOME, "没装 janome")
    def test_vocab_from_passages(self):
        a = routes_ai.save_own(routes_ai.OwnIn(text="図書館で勉強します。"))
        routes_ai.save_own(routes_ai.OwnIn(text="公園を散歩しました。"))
        one = {x["word"] for x in routes_vocab.list_words(passage_id=a["id"])["items"]}
        every = {x["word"] for x in routes_vocab.list_words(passages=True)["items"]}
        self.assertIn("図書館", one)
        self.assertNotIn("公園", one)
        self.assertTrue({"図書館", "公園"} <= every)


if __name__ == "__main__":
    unittest.main()
