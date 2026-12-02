"""双机数据合并（标准库 unittest，只用临时库）。"""
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server import db, sync  # noqa: E402


def make(path):
    c = sqlite3.connect(path)
    c.executescript(db.SCHEMA)
    for col in ("ended INTEGER DEFAULT 0", "title TEXT DEFAULT ''", "title_updated INTEGER DEFAULT 0"):
        c.execute("ALTER TABLE chat_sessions ADD COLUMN " + col)
    c.commit()
    return c


def chat(c, started, n=2, title="", at=0):
    msgs = json.dumps([{"role": "user", "content": str(i)} for i in range(n)])
    c.execute("INSERT INTO chat_sessions(scenario,level,started,updated,messages,title,title_updated) VALUES('餐厅','N4',?,?,?,?,?)",
              (started, started, msgs, title, at))
    c.commit()


def card(c, word, created=10):
    c.execute("INSERT INTO cards(word,created_at,due) VALUES(?,?,0)", (word, created))
    c.commit()


class SyncTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.mkdtemp()
        self.pa, self.pb = os.path.join(d, "a.db"), os.path.join(d, "b.db")
        self.a, self.b = make(self.pa), make(self.pb)

    def both(self):
        sync.merge(self.pa, self.pb)
        sync.merge(self.pb, self.pa)

    def state(self, c):
        return (sorted(c.execute("SELECT started,title,json_array_length(messages) FROM chat_sessions")),
                sorted(r[0] for r in c.execute("SELECT word FROM cards")))

    def test_union_and_repeatable(self):
        chat(self.a, 1), chat(self.b, 2), card(self.a, "水"), card(self.b, "茶")
        self.both()
        first = self.state(self.a)
        self.both()
        self.assertEqual(first, self.state(self.a))
        self.assertEqual(first, self.state(self.b))
        self.assertEqual(len(first[0]), 2)
        self.assertEqual(sorted(first[1]), sorted(["水", "茶"]))

    def test_later_title_wins_either_direction(self):
        chat(self.a, 1, title="早", at=100), chat(self.b, 1, title="晚", at=200)
        chat(self.a, 2, title="晚", at=200), chat(self.b, 2, title="早", at=100)
        chat(self.a, 3, title="旧", at=100), chat(self.b, 3, title="", at=200)      # 后来清空
        self.both()
        self.assertEqual([r[1] for r in self.state(self.a)[0]], ["晚", "晚", ""])
        self.assertEqual(self.state(self.a), self.state(self.b))

    def test_longer_conversation_wins_and_keeps_title(self):
        chat(self.a, 1, n=2, title="名", at=50), chat(self.b, 1, n=6)
        self.both()
        self.assertEqual(self.state(self.a)[0], [(1, "名", 6)])

    def test_delete_propagates_and_readd_survives(self):
        for c in (self.a, self.b):
            chat(c, 1), card(c, "水"), card(c, "茶")
        self.a.execute("DELETE FROM chat_sessions")
        self.a.execute("DELETE FROM cards")
        self.a.executemany("INSERT INTO tombstones VALUES(?,?,?)", [("chat", "餐厅|1", 100), ("card", "水", 100), ("card", "茶", 100)])
        card(self.a, "茶", created=150)       # 删掉后又加回来
        self.both()
        self.both()
        self.assertEqual(self.state(self.a), ([], ["茶"]))
        self.assertEqual(self.state(self.b), ([], ["茶"]))

    def test_conflicting_card_converges(self):
        for c, meaning, example, created, reviewed in ((self.a, "水", "", 20, 500), (self.b, "凉水", "水をください。", 10, 100)):
            c.execute("INSERT INTO cards(word,meaning,example_ja,created_at,due,last_review,reps) VALUES('水',?,?,?,?,?,1)",
                      (meaning, example, created, reviewed + 1, reviewed))
            c.commit()
        self.both()
        q = "SELECT meaning,example_ja,created_at,last_review,due FROM cards"
        self.assertEqual(self.a.execute(q).fetchall(), [("凉水", "水をください。", 10, 500, 501)])
        self.assertEqual(self.a.execute(q).fetchall(), self.b.execute(q).fetchall())

    def test_same_created_time_converges(self):
        for c, meaning, example in ((self.a, "b", "x"), (self.b, "a", "y")):
            c.execute("INSERT INTO cards(word,meaning,example_ja,created_at,due) VALUES('水',?,?,10,0)", (meaning, example))
            c.commit()
        self.both()
        q = "SELECT meaning,example_ja FROM cards"
        self.assertEqual(self.a.execute(q).fetchall(), self.b.execute(q).fetchall())

    def test_later_known_mark_wins(self):
        self.a.execute("INSERT INTO known_words VALUES('水',1,100)"), self.b.execute("INSERT INTO known_words VALUES('水',0,200)")
        self.a.execute("INSERT INTO known_words VALUES('茶',1,100)")
        self.a.commit(), self.b.commit()
        self.both()
        q = "SELECT word,known FROM known_words ORDER BY word"
        self.assertEqual(sorted(self.a.execute(q).fetchall()), sorted([("水", 0), ("茶", 1)]))
        self.assertEqual(self.a.execute(q).fetchall(), self.b.execute(q).fetchall())

    def test_existing_ids_unchanged(self):
        chat(self.a, 50), chat(self.b, 10)
        sync.merge(self.pa, self.pb)
        self.assertEqual(self.a.execute("SELECT id FROM chat_sessions WHERE started=50").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
