import unittest

from app import chart_training


def _entry(rank, title, artist, points=None, unit="枚", **extra):
    data = {
        "rank": rank,
        "title": title,
        "artist": artist,
        "points": points,
        "points_unit": unit,
        "points_text": unit,
        "is_sony": False,
    }
    data.update(extra)
    return data


def _chart(key, entries, name=None, week_date="2026-12-28"):
    return {
        "key": key,
        "source": key.split(":")[0],
        "code": key.split(":")[1],
        "name": name or key,
        "week_date": week_date,
        "period_text": "2026年12月14日–2026年12月20日",
        "entries": entries,
    }


def _sample_charts():
    js_entries = [_entry(1, "Song A", "Artist A", 1000, "枚")]
    js_entries += [_entry(i, f"JS {i}", "JS Artist", 10, "枚", is_sony=(i == 2)) for i in range(2, 11)]
    dis_entries = [_entry(1, "Song B", "Artist B", 25, "DL")]
    dis_entries += [_entry(i, f"DIS {i}", "DIS Artist", 5, "DL") for i in range(2, 6)]
    st_entries = [_entry(1, "Song C", "Artist C", 11000, "回"), _entry(4, "Song B", "Artist B", 9000, "回")]
    st_entries += [_entry(i, f"ST {i}", "ST Artist", 100, "回") for i in range(2, 6) if i != 4]
    cos_entries = [_entry(1, "Song A", "Artist A", 1100, "PT"), _entry(8, "Song B", "Artist B", 800, "PT")]
    hot_entries = [
        _entry(2, "Long Runner", "Long Artist", 5000, "PT", weeks_on_chart=100, last_rank=3, delta=-1),
        _entry(5, "Riser", "Riser Artist", 4000, "PT", weeks_on_chart=3, last_rank=20, delta=15),
        _entry(10, "Other", "Other Artist", 3000, "PT", weeks_on_chart=1, last_rank=10, delta=0),
    ]
    return [
        _chart("billboard_japan:hot100", hot_entries),
        _chart("oricon:js", js_entries),
        _chart("oricon:dis", dis_entries),
        _chart("oricon:st", st_entries),
        _chart("oricon:cos", cos_entries),
    ]


class ChartTrainingTests(unittest.TestCase):
    def test_all_four_cases_are_generated(self):
        charts = _sample_charts()
        payload = chart_training.build_chart_training(charts)
        self.assertTrue(payload["available"])
        self.assertEqual(len(payload["framework"]), 5)
        self.assertEqual(
            [c["id"] for c in payload["cases"]],
            ["chartlab-metric", "chartlab-gap", "chartlab-structure", "chartlab-momentum"],
        )
        for case in payload["cases"]:
            self.assertTrue(case["question"] and case["facts"] and case["rubric"] and case["data_note"])

    def test_metric_facts_and_steps_use_current_values(self):
        payload = chart_training.build_chart_training(_sample_charts())
        case = next(c for c in payload["cases"] if c["id"] == "chartlab-metric")
        facts = " ".join(case["facts"])
        steps = " ".join(case["steps"])
        self.assertIn("Song A", facts)
        self.assertIn("1,000 枚", facts)
        self.assertIn("25 DL", facts)
        self.assertIn("11,000 回", facts)
        self.assertIn("1,000 枚", steps)
        self.assertIn("11,000 回", steps)
        self.assertNotIn("776,006", steps)
        self.assertIn("Song B", facts)
        self.assertIn("第 4 位", facts)

    def test_gap_case_only_claims_absence_from_both_charts(self):
        payload = chart_training.build_chart_training(_sample_charts())
        case = next(c for c in payload["cases"] if c["id"] == "chartlab-gap")
        facts = " ".join(case["facts"])
        self.assertIn("Song A", facts)
        self.assertIn("流媒体榜本次抓取前 5 名中没有匹配到同名同艺人条目", facts)
        self.assertIn("数字单曲榜本次抓取前 5 名中没有匹配到同名同艺人条目", facts)
        self.assertIn("Oricon 合算单曲榜：第 1 位", facts)
        # A work present in the digital chart must not be used as the
        # "absent from both" example.
        charts = _sample_charts()
        by = {c["key"]: c for c in charts}
        for code in ("oricon:js",):
            by[code]["entries"] = by[code]["entries"][:1]
        by["oricon:dis"]["entries"] = [_entry(1, "Song A", "Artist A", 25, "DL")]
        self.assertIsNone(chart_training._case_gap(charts, by))

    def test_structure_and_momentum_facts_match_inputs(self):
        payload = chart_training.build_chart_training(_sample_charts())
        structure = next(c for c in payload["cases"] if c["id"] == "chartlab-structure")
        self.assertIn("约 92%", " ".join(structure["facts"]))
        self.assertIn("Top10 合计约占 100%", " ".join(structure["facts"]))
        momentum = next(c for c in payload["cases"] if c["id"] == "chartlab-momentum")
        facts = " ".join(momentum["facts"])
        self.assertIn("Riser", facts)
        self.assertIn("+15", facts)
        self.assertIn("Long Runner", facts)
        self.assertIn("已在榜 100 周", facts)

    def test_same_title_different_artist_is_not_treated_as_same_work(self):
        charts = _sample_charts()
        by = {c["key"]: c for c in charts}
        by["oricon:st"]["entries"].append(_entry(20, "Song A", "Different Artist", 10, "回"))
        case = chart_training._case_gap(charts, by)
        self.assertIsNotNone(case)
        self.assertIn("Song A", " ".join(case["facts"]))


if __name__ == "__main__":
    unittest.main()
