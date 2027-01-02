import tempfile
import unittest
from pathlib import Path
from unittest import mock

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

    def test_quick_kind_contract_narrows_required_dimensions(self):
        review = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="bet",
            prompt="用一句话判断：更可能靠新曲还是旧曲？",
            answer="更可能靠新曲，因为 1 月的新歌造势窗口更方便。",
            use_ai=False,
        )
        contract = review["result"]["task_contract"]
        self.assertTrue(contract["fixed"])
        self.assertFalse(contract.get("flexible_dimensions"))
        self.assertEqual(contract["active_dimensions"], ["evidence", "logic"])
        self.assertTrue(review["result"]["single_fix"])
        self.assertEqual(coaching.grading_contracts()["bet"]["active_dimensions"], ["evidence", "logic"])

    def test_song_questions_contract_allows_selected_subquestions(self):
        contract = coaching.grading_contract("sony_questions")
        self.assertIn("选 1–2", contract["instruction"])
        self.assertIn("未作答", contract["instruction"])
        self.assertTrue(contract["flexible_dimensions"])
        self.assertEqual(
            set(contract["active_dimensions"]),
            {"evidence", "logic", "decision", "calibration"},
        )

    def test_ai_grade_uses_contract_and_keeps_single_fix(self):
        captured = {}

        class FakeClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                captured["messages"] = messages
                captured["kwargs"] = kwargs
                return (
                    {
                        "score": 64,
                        "level": "基础",
                        "summary": "只答了 Q2。",
                        "active_dimensions": ["decision"],
                        "single_fix": "在 Q2 后面补一句：若新曲初周播放与 TikTok 热度不同步，我会下调宣传权重。",
                        "dimensions": {
                            key: {"score": 3, "comment": "comment"}
                            for key in ("evidence", "logic", "decision", "calibration")
                        },
                        "strengths": ["判断明确"],
                        "gaps": ["缺反证条件"],
                        "calibration": {"counterevidence": "新曲播放没有随热度上升"},
                        "next_step": "补反证条件",
                        "follow_up": "哪一项数据会推翻你？",
                        "rewrite": "更准确的改写。",
                    },
                    {"model": "fake-model"},
                )

        fake = FakeClient()
        with mock.patch.object(coaching.ai, "AIClient", return_value=fake):
            review = coaching.grade_answer(
                self.conn,
                date="2026-12-29",
                kind="sony_questions",
                prompt="Q1. 三环动作？\nQ2. 听众行为发生了什么变化？",
                answer="Q2：我认为宣伝打开了接触广度。",
                self_assessment={"checks": {"evidence": True, "logic": False}},
                use_ai=True,
            )
        self.assertEqual(review["generator"], "ai")
        self.assertEqual(
            review["result"]["task_contract"]["active_dimensions"],
            ["decision"],
        )
        self.assertIn("若新曲初周播放", review["result"]["single_fix"])
        message = captured["messages"][1]["content"]
        self.assertIn("选 1–2", message)
        self.assertIn("未作答的其他小问不减分", message)
        self.assertIn("最多可能涉及", message)
        self.assertIn("single_fix", message)

    def test_unknown_kind_accepts_ai_selected_dimensions(self):
        class FakeClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                return (
                    {
                        "score": 60,
                        "summary": "只检查这一处。",
                        "active_dimensions": ["evidence"],
                        "single_fix": "把『听感很好』改成可核对的一个观察。",
                        "dimensions": {"evidence": {"score": 2, "comment": "观察不够具体"}},
                        "strengths": [],
                        "gaps": [],
                        "calibration": {},
                    },
                    {"model": "fake-model"},
                )

        with mock.patch.object(coaching.ai, "AIClient", return_value=FakeClient()):
            review = coaching.grade_answer(
                self.conn,
                date="2026-12-29",
                kind="term_check",
                prompt="用一句话区分两个术语。",
                answer="听感很好。",
                use_ai=True,
            )
        self.assertEqual(review["result"]["task_contract"]["active_dimensions"], ["evidence"])

    def test_ladder_contracts_evaluate_one_dimension_against_a_pass_line(self):
        expected = {
            "ladder_evidence": "evidence",
            "ladder_logic": "logic",
            "ladder_decision": "decision",
            "ladder_calibration": "calibration",
        }
        for kind, dim in expected.items():
            contract = coaching.grading_contract(kind)
            self.assertEqual(contract["active_dimensions"], [dim])
            self.assertTrue(contract["fixed"])
            self.assertIn("合格线", contract["instruction"])
        self.assertIn("ladder_evidence", coaching.grading_contracts())

    def test_self_assessment_only_mentions_required_dimensions(self):
        captured = {}

        class FakeClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                captured["messages"] = messages
                return (
                    {
                        "score": 55,
                        "summary": "一句话判断。",
                        "active_dimensions": ["evidence", "logic"],
                        "single_fix": "补一个可核对的事实。",
                        "dimensions": {},
                        "strengths": [],
                        "gaps": [],
                        "calibration": {},
                    },
                    {"model": "fake-model"},
                )

        with mock.patch.object(coaching.ai, "AIClient", return_value=FakeClient()):
            coaching.grade_answer(
                self.conn,
                date="2026-12-29",
                kind="bet",
                prompt="用一句话判断。",
                answer="更可能靠旧曲，因为演出还在持续。",
                self_assessment={
                    "checks": {"evidence": True, "logic": False, "decision": True, "calibration": True},
                    "focus": "calibration",
                },
                use_ai=True,
            )
        message = captured["messages"][1]["content"]
        self.assertNotIn("取舍 / 动作=", message)
        self.assertNotIn("校准 / 反证=", message)
        self.assertIn("证据=做到", message)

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

    def test_fix_check_reviews_only_the_saved_sentence(self):
        review = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="bet",
            prompt="用一句话判断：更可能靠新曲还是旧曲？",
            answer="更可能靠新曲，因为 1 月造势方便。",
            use_ai=False,
        )
        coaching.save_fix(
            self.conn,
            review_id=review["id"],
            fix_note="更可能靠旧曲：若旧曲现场出现完售或追加公演，才能说明现场在持续激活它。",
        )
        captured = {}

        class FakeClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                captured["messages"] = messages
                return (
                    {
                        "status": "fixed",
                        "comment": "改写补上了可核对的反证条件。",
                        "next": "",
                    },
                    {"model": "fake-model"},
                )

        with mock.patch.object(coaching.ai, "AIClient", return_value=FakeClient()):
            checked = coaching.check_fix(self.conn, review_id=review["id"], use_ai=True)
        self.assertTrue(checked["fix_check"]["available"])
        self.assertEqual(checked["fix_check"]["status"], "fixed")
        self.assertEqual(checked["fix_check"]["label"], "已补上")
        self.assertTrue(checked["fix_checked_at"])
        prompt = captured["messages"][1]["content"]
        self.assertIn("只复核", prompt)
        self.assertIn("1 月造势方便", prompt)
        self.assertIn("追加公演", prompt)
        self.assertIn("参考，不是标准答案模板", prompt)
        self.assertIn("不看是否逐字复刻", prompt)
        self.assertIn("不要求出现参考句里的某些词", prompt)
        self.assertIn("fixed 是通常结果", prompt)
        latest = coaching.latest_reviews(self.conn)[0]
        self.assertEqual(latest["fix_check"]["status"], "fixed")
        self.assertTrue(latest["fix_checked_at"])

        early = coaching.check_fix(self.conn, review_id=review["id"], use_ai=False)
        self.assertFalse(early["fix_check"]["available"])
        self.assertIn("暂不可用", early["fix_check"]["message"])

        # Saving a new rewrite invalidates the previous check.
        coaching.save_fix(
            self.conn,
            review_id=review["id"],
            fix_note="又改了一次，但还没写具体条件。",
        )
        latest = coaching.latest_reviews(self.conn)[0]
        self.assertEqual(latest["fix_check"], {})
        self.assertEqual(latest["fix_checked_at"], "")

    def test_fix_check_requires_saved_fix(self):
        review = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="bet",
            prompt="用一句话判断。",
            answer="更可能靠新曲。",
            use_ai=False,
        )
        with self.assertRaises(ValueError):
            coaching.check_fix(self.conn, review_id=review["id"], use_ai=False)

    def test_language_expression_kinds_use_language_contract(self):
        for kind in ("verb_collocation", "tone_gradient", "jp_scenario"):
            contract = coaching.grading_contract(kind)
            self.assertEqual(contract["review_mode"], "language")
            self.assertEqual(contract["labels"], coaching.LANGUAGE_DIMENSION_LABELS)
            self.assertEqual(
                set(contract["active_dimensions"]),
                {"evidence", "logic", "decision", "calibration"},
            )
            self.assertIn("不要要求补充", contract["instruction"])
        self.assertEqual(coaching.grading_contracts()["verb_collocation"]["review_mode"], "language")

    def test_ai_language_review_only_grades_expression(self):
        captured = {}

        class FakeClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                captured["messages"] = messages
                return (
                    {
                        "score": 82,
                        "level": "良好",
                        "summary": "句子语法正确，搭配基本自然，正式度合适。",
                        "active_dimensions": ["evidence", "logic", "decision", "calibration"],
                        "single_fix": "把「休日スケジュール表」改成「休日の予定表」会更自然。",
                        "dimensions": {
                            "evidence": {"score": 5, "comment": "语法与助词正确。"},
                            "logic": {"score": 3, "comment": "搭配略生硬。"},
                            "decision": {"score": 4, "comment": "语域适合正式场合。"},
                            "calibration": {"score": 5, "comment": "未增删原意。"},
                        },
                        "strengths": ["动词与对象的选择正确。"],
                        "gaps": ["「休日スケジュール表」的搭配不够自然。"],
                        "calibration": {"claim": "不应出现", "counterevidence": "不应出现"},
                        "next_step": "把这句改成更自然的说法。",
                        "follow_up": "",
                        "rewrite": "学校が休日の予定表を発表しました。",
                    },
                    {"model": "fake-model"},
                )

        with mock.patch.object(coaching.ai, "AIClient", return_value=FakeClient()):
            review = coaching.grade_answer(
                self.conn,
                date="2026-12-29",
                kind="verb_collocation",
                prompt="発表する",
                answer="学校が休日スケジュール表を発表しました。",
                use_ai=True,
            )
        result = review["result"]
        self.assertEqual(review["generator"], "ai")
        self.assertEqual(result["review_mode"], "language")
        self.assertEqual(result["score"], 85)
        self.assertEqual(result["level"], "自然")
        self.assertEqual(result["calibration"], {})
        self.assertEqual(result["task_contract"]["labels"]["evidence"], "正确性")
        self.assertIn("休日の予定表", result["single_fix"])
        message = captured["messages"][1]["content"]
        self.assertIn("这是日语表达练习的批改", message)
        self.assertIn("evidence=正确性", message)
        self.assertIn("不要评内容完整度", message)
        self.assertIn("用简体中文说明", message)
        self.assertIn("single_fix 必须对应", message)
        self.assertIn("score 为 0-100 的整数", message)
        self.assertNotIn("rewrite 只写一个 60-140 字", message)
        self.assertNotIn("证据（口径正确的数字/事实）", message)

    def test_language_fallback_does_not_fake_japanese_judgement(self):
        review = coaching.grade_answer(
            self.conn,
            date="2026-12-29",
            kind="verb_collocation",
            prompt="発表する",
            answer="学校が休日スケジュール表を発表しました。",
            use_ai=False,
        )
        self.assertEqual(review["generator"], "rule")
        self.assertEqual(review["result"]["review_mode"], "language")
        self.assertEqual(review["result"]["dimensions"], {})
        self.assertEqual(review["result"]["single_fix"], "")
        self.assertIn("无法判断", review["result"]["summary"])

    def test_language_fix_check_uses_language_criteria(self):
        class FakeGradeClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                return (
                    {
                        "score": 70,
                        "summary": "语法正确，搭配可以更自然。",
                        "single_fix": "把「休日スケジュール表」改成「休日の予定表」会更自然。",
                        "dimensions": {
                            "evidence": {"score": 5, "comment": "语法正确。"},
                            "logic": {"score": 3, "comment": "搭配略生硬。"},
                            "decision": {"score": 5, "comment": "语域合适。"},
                            "calibration": {"score": 5, "comment": "原意未变。"},
                        },
                        "strengths": [], "gaps": [],
                    },
                    {"model": "fake-model"},
                )

        with mock.patch.object(coaching.ai, "AIClient", return_value=FakeGradeClient()):
            review = coaching.grade_answer(
                self.conn,
                date="2026-12-29",
                kind="verb_collocation",
                prompt="発表する",
                answer="学校が休日スケジュール表を発表しました。",
                use_ai=True,
            )
        coaching.save_fix(
            self.conn,
            review_id=review["id"],
            fix_note="学校が休日の予定表を発表しました。",
        )
        captured = {}

        class FakeCheckClient:
            configured = True

            def chat_json(self, messages, **kwargs):
                captured["messages"] = messages
                return (
                    {"status": "fixed", "comment": "改写更自然。", "next": ""},
                    {"model": "fake-model"},
                )

        with mock.patch.object(coaching.ai, "AIClient", return_value=FakeCheckClient()):
            checked = coaching.check_fix(self.conn, review_id=review["id"], use_ai=True)
        self.assertEqual(checked["fix_check"]["status"], "fixed")
        prompt = captured["messages"][1]["content"]
        self.assertIn("日语表达练习的改写复核", prompt)
        self.assertIn("搭配与自然度", prompt)


if __name__ == "__main__":
    unittest.main()
