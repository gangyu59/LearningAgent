"""两台机器的学习数据库双向合并（只用标准库，可直接 `python3 server/sync.py 目标库 来源库` 运行）。

把「来源库」并进「目标库」，单事务；重复运行结果不变。两边各跑一次就一致了（见 deploy/sync-data.sh）。
规则：
- 删除：两边的删除记录（tombstones）合并后，对双方数据都生效。
- 对话：按（场景, 开始时间）认定是同一场；句数多的版本为准，一样多时取更新时间晚的。
- 小标题：两边都设过时，以后设置的为准（清空也算一次设置）。
- 生词：按单词合并；复习进度取最近复习过的一方，空字段互补。
- 设置：各机器保留自己的。
"""
import json
import sqlite3
import sys


def chat_key(r) -> str:
    return "%s|%s" % (r["scenario"], r["started"])


def _rows(c, table):
    return [dict(r) for r in c.execute("SELECT * FROM %s" % table)]


def _insert(c, table, d):
    d = {k: v for k, v in d.items() if k != "id"}
    return c.execute("INSERT INTO %s(%s) VALUES(%s)" % (table, ",".join(d), ",".join("?" * len(d))), list(d.values())).lastrowid


def _update(c, table, rid, d):
    d = {k: v for k, v in d.items() if k != "id"}
    c.execute("UPDATE %s SET %s WHERE id=?" % (table, ",".join(k + "=?" for k in d)), list(d.values()) + [rid])


def _title_time(r) -> int:
    # 加这个字段之前起的标题没有设置时间，用对话更新时间代替
    return r["title_updated"] or (r["updated"] if r["title"] else 0)


def merge_chat(a: dict, b: dict) -> dict:
    size = lambda r: (len(json.loads(r["messages"] or "[]")), r["updated"] or 0, r["messages"] or "", r["review"] or "")
    win, other = (b, a) if size(b) > size(a) else (a, b)
    out = dict(win)
    # 同一句话在另一边已经取过翻译/罗马音，补过来
    msgs, extra = json.loads(win["messages"] or "[]"), json.loads(other["messages"] or "[]")
    changed = False
    for m, n in zip(msgs, extra):
        if m.get("content") == n.get("content"):
            for k in ("zh", "romaji", "fix"):
                if n.get(k) and not m.get(k):
                    m[k] = n[k]
                    changed = True
    if changed:
        out["messages"] = json.dumps(msgs, ensure_ascii=False)
    titled = max((a, b), key=lambda r: (_title_time(r), r["title"] or ""))
    out["title"], out["title_updated"] = titled["title"], _title_time(titled)
    out["review"] = win["review"] or other["review"]
    out["ended"] = max(a["ended"] or 0, b["ended"] or 0)
    out["updated"] = max(a["updated"] or 0, b["updated"] or 0)
    return out


SRS = ("due", "interval", "ease", "reps", "lapses", "last_review", "suspended")   # 复习进度字段


def merge_card(a: dict, b: dict) -> dict:
    """结果与传入顺序无关，两边各合并一次后内容一致。"""
    text = lambda r: repr([r[k] for k in sorted(r) if k != "id"])
    # 释义、例句等以最早加入的那张为准（例句记的是第一次见到的地方），空字段用另一张补
    first, later = sorted((a, b), key=lambda r: (r["created_at"], text(r)))
    out = {k: (first[k] if first[k] not in ("", None) else later[k]) for k in first}
    if first["created_at"] == later["created_at"]:
        # 加入时间一样就分不出先后：逐字段取固定的一方，保证多次合并后两边一致
        out = {k: min((v for v in (first[k], later[k]) if v not in ("", None)), default=first[k]) for k in first}
    studied = max((a, b), key=lambda r: (r["last_review"] or 0, r["reps"] + r["lapses"], repr([r[k] for k in SRS])))
    out.update({k: studied[k] for k in SRS})
    return out


def merge(dst_path: str, src_path: str) -> dict:
    dst = sqlite3.connect(dst_path, timeout=30, isolation_level=None)
    src = sqlite3.connect(src_path, timeout=30)
    dst.row_factory = src.row_factory = sqlite3.Row
    for c in (dst, src):
        cols = {r["name"] for r in c.execute("PRAGMA table_info(chat_sessions)")}
        if "title_updated" not in cols or c.execute("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('tombstones','known_words')").fetchone()[0] < 2:
            raise SystemExit("数据库结构是旧版本：请先部署最新代码并重启服务")
    dst.execute("BEGIN IMMEDIATE")
    try:
        for r in _rows(src, "tombstones"):
            dst.execute("INSERT OR IGNORE INTO tombstones(kind,key,ts) VALUES(?,?,?)", (r["kind"], r["key"], r["ts"]))
            dst.execute("UPDATE tombstones SET ts=max(ts,?) WHERE kind=? AND key=?", (r["ts"], r["kind"], r["key"]))
        for r in _rows(src, "known_words"):       # 同一个词两边都标过，以后标的为准
            old = dst.execute("SELECT ts,known FROM known_words WHERE word=?", (r["word"],)).fetchone()
            if not old or (r["ts"], r["known"]) > (old["ts"], old["known"]):
                dst.execute("INSERT OR REPLACE INTO known_words(word,known,ts) VALUES(?,?,?)", (r["word"], r["known"], r["ts"]))
        dead = {(r["kind"], r["key"]): r["ts"] for r in _rows(dst, "tombstones")}
        chat_dead = lambda r: ("chat", chat_key(r)) in dead
        card_dead = lambda r: ("card", r["word"]) in dead and r["created_at"] <= dead[("card", r["word"])]   # 删后又重新加的保留
        for r in _rows(dst, "chat_sessions"):
            if chat_dead(r):
                dst.execute("DELETE FROM chat_sessions WHERE id=?", (r["id"],))
        for r in _rows(dst, "cards"):
            if card_dead(r):
                dst.execute("DELETE FROM reviews WHERE card_id=?", (r["id"],))
                dst.execute("DELETE FROM cards WHERE id=?", (r["id"],))

        # 对话：已有记录保持原编号（页面正开着时按编号保存），新记录追加
        have = {chat_key(r): r for r in _rows(dst, "chat_sessions")}
        for r in _rows(src, "chat_sessions"):
            if chat_dead(r):
                continue
            k = chat_key(r)
            if k in have:
                _update(dst, "chat_sessions", have[k]["id"], merge_chat(have[k], r))
            else:
                _insert(dst, "chat_sessions", r)

        ids = {}
        for r in _rows(src, "cards"):
            if card_dead(r):
                continue
            cur = dst.execute("SELECT * FROM cards WHERE word=?", (r["word"],)).fetchone()
            if cur:
                ids[r["id"]] = cur["id"]
                _update(dst, "cards", cur["id"], merge_card(dict(cur), r))
            else:
                ids[r["id"]] = _insert(dst, "cards", r)
        for r in _rows(src, "reviews"):
            cid = ids.get(r["card_id"])
            if cid and not dst.execute("SELECT 1 FROM reviews WHERE card_id=? AND ts=? AND grade=?", (cid, r["ts"], r["grade"])).fetchone():
                _insert(dst, "reviews", dict(r, card_id=cid))

        # 每日活动：同一天各项取较大值（重复同步不会越加越多）
        for r in _rows(src, "activity"):
            dst.execute("INSERT OR IGNORE INTO activity(day) VALUES(?)", (r["day"],))
            ks = [k for k in r if k != "day"]
            dst.execute("UPDATE activity SET %s WHERE day=?" % ",".join("%s=max(%s,?)" % (k, k) for k in ks),
                        [r[k] for k in ks] + [r["day"]])
        for r in _rows(src, "progress"):
            old = dst.execute("SELECT * FROM progress WHERE kind=? AND item=?", (r["kind"], r["item"])).fetchone()
            status = "done" if old and "done" in (old["status"], r["status"]) else r["status"]
            dst.execute("INSERT OR REPLACE INTO progress(kind,item,status,ts) VALUES(?,?,?,?)",
                        (r["kind"], r["item"], status, max(r["ts"], old["ts"] if old else 0)))
        for table, key in (("quizzes", ("ts", "level", "mode")), ("passages", ("ts", "data"))):
            for r in _rows(src, table):
                if not dst.execute("SELECT 1 FROM %s WHERE %s" % (table, " AND ".join(k + "=?" for k in key)), [r[k] for k in key]).fetchone():
                    _insert(dst, table, r)
        for r in _rows(src, "mistakes"):
            old = dst.execute("SELECT * FROM mistakes WHERE ts=? AND question=?", (r["ts"], r["question"])).fetchone()
            if not old:
                _insert(dst, "mistakes", r)
            elif r["mastered"] > old["mastered"]:
                dst.execute("UPDATE mistakes SET mastered=? WHERE id=?", (r["mastered"], old["id"]))
        for r in _rows(src, "ai_cache"):
            dst.execute("INSERT OR IGNORE INTO ai_cache(%s) VALUES(%s)" % (",".join(r), ",".join("?" * len(r))), list(r.values()))
        dst.execute("COMMIT")
    except BaseException:
        dst.execute("ROLLBACK")
        raise
    out = {t: dst.execute("SELECT COUNT(*) FROM %s" % t).fetchone()[0] for t in ("chat_sessions", "cards")}
    out["titled"] = dst.execute("SELECT COUNT(*) FROM chat_sessions WHERE title!=''").fetchone()[0]
    dst.close()
    src.close()
    return out


def snapshot(db_path: str, out_path: str) -> None:
    """在线备份：服务运行中也能拿到一致的副本。"""
    s, d = sqlite3.connect(db_path, timeout=30), sqlite3.connect(out_path)
    s.backup(d)
    d.close()
    s.close()


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "snapshot":
        snapshot(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 3:
        r = merge(sys.argv[1], sys.argv[2])
        print("对话 %(chat_sessions)d 条（有标题 %(titled)d），生词 %(cards)d 个" % r)
    else:
        raise SystemExit("用法：sync.py 目标库 来源库 | sync.py snapshot 库 输出文件")
