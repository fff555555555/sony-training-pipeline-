import tempfile
import unittest
from pathlib import Path

from app import coaching
from app.db import connect, init_db


class CoachingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.tmp.name) / "test.db"
        init_db(self.db_path)
        self.conn = connect(self.db_path)

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def test_rule_grade_has_four_dimensions_and_calibration(self):
        review = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="chartlab_metric",
            prompt="三张榜分别统计什么？",
            answer=(
                "单曲榜统计实体销量（枚），下载榜统计下载数（DL），流媒体榜统计播放次数（回）。"
                "三者单位不能直接比较。可能因为核心粉丝集中购买，也可能因为作品尚未破圈。"
                "我会先查下一周流媒体数据；如果播放没有增长，就修正判断。这需要验证，我不确定。"
            ),
            self_assessment={
                "checks": {"evidence": True, "logic": True, "decision": False, "calibration": True},
                "focus": "decision",
                "note": "我知道自己还没写取舍。",
            },
            use_ai=False,
        )
        self.assertEqual(review["generator"], "rule")
        self.assertEqual(review["result"]["generator"], "rule")
        self.assertEqual(
            set(review["result"]["dimensions"]),
            {"evidence", "logic", "decision", "calibration"},
        )
        self.assertTrue(0 <= review["result"]["score"] <= 88)
        self.assertTrue(review["result"]["calibration"]["counterevidence"])
        self.assertTrue(review["result"]["next_step"])
        latest = coaching.latest_reviews(self.conn)
        self.assertEqual(len(latest), 1)
        self.assertEqual(latest[0]["id"], review["id"])
        self.assertEqual(latest[0]["answer"], review["answer"])
        self.assertEqual(latest[0]["self_assessment"]["focus"], "decision")
        self.assertTrue(latest[0]["self_assessment"]["checks"]["evidence"])
        self.assertFalse(latest[0]["self_assessment"]["checks"]["decision"])

    def test_empty_answer_rejected(self):
        with self.assertRaises(ValueError):
            coaching.grade_answer(
                self.conn,
                date="2026-12-29",
                kind="chartlab_metric",
                prompt="q",
                answer="   ",
                use_ai=False,
            )
        self.assertEqual(coaching.latest_reviews(self.conn), [])

    def test_latest_review_wins_but_history_is_kept(self):
        first = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="jp_probe",
            prompt="q",
            answer="第一版答案，只有判断没有证据。",
            use_ai=False,
        )
        second = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="jp_probe",
            prompt="q",
            answer="第二版答案，加入了 776,006 枚这个数据和验证条件。",
            use_ai=False,
        )
        rows = self.conn.execute(
            "SELECT id FROM answer_reviews WHERE date=? AND kind=? ORDER BY id",
            ("2026-12-29", "jp_probe"),
        ).fetchall()
        self.assertEqual([r["id"] for r in rows], [first["id"], second["id"]])
        latest = coaching.latest_reviews(self.conn)
        self.assertEqual(len(latest), 1)
        self.assertEqual(latest[0]["id"], second["id"])

    def test_sentence_fix_persists_on_the_review(self):
        review = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="case_note",
            prompt="A&R 的谈判位置在哪里？",
            answer="对方可能是唱片公司或平台；我会先确认签约主体，再判断预算与排期。",
            use_ai=False,
        )
        fixed = coaching.save_fix(
            self.conn,
            review_id=review["id"],
            fix_note="我原来把『多方结构』直接等同于制作会社；更准确的一句是：先查清签约主体，再谈预算和排期。",
        )
        self.assertEqual(fixed["id"], review["id"])
        self.assertTrue(fixed["fixed_at"])
        latest = coaching.latest_reviews(self.conn)
        self.assertEqual(latest[0]["fix_note"], fixed["fix_note"])
        self.assertEqual(latest[0]["fixed_at"], fixed["fixed_at"])
        self.assertEqual(latest[0]["answer"], review["answer"])
        with self.assertRaises(ValueError):
            coaching.save_fix(self.conn, review_id=review["id"], fix_note="   ")
        with self.assertRaises(ValueError):
            coaching.save_fix(self.conn, review_id=999999, fix_note="不存在的批改记录")


if __name__ == "__main__":
    unittest.main()
