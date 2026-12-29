import unittest

from app.normalize import (
    classify_event,
    mentions_sony,
    normalize_title,
    parse_int,
    parse_number,
    score_article,
    title_similarity,
    to_iso_jst,
)


class LogicTests(unittest.TestCase):
    def test_classify(self):
        self.assertEqual(classify_event("ソニーミュージックとユニバーサル ミュージックによる合弁会社 NINE BY NINE 設立のお知らせ"), "business")
        self.assertEqual(classify_event("ソニーミュージックとガンホー、資本業務提携契約を締結"), "business")
        self.assertEqual(classify_event("Mrs. GREEN APPLE、スタジアムツアー映像作品リリース決定"), "tour")
        self.assertEqual(classify_event("Ado、新曲がドラマの主題歌に決定"), "tie_up")
        self.assertEqual(classify_event("=LOVE 再生数は2年で約10倍――「とくべチュ、して」のバズを起点に"), "chart")
        self.assertEqual(classify_event("ReoNa、初ベストアルバム『ハロー、アンハッピー』全収録内容を公開"), "release")
        self.assertEqual(classify_event("音楽を聴く"), "other")

    def test_sony_detection(self):
        self.assertTrue(mentions_sony("ソニーミュージックが新プロジェクトを発表"))
        self.assertTrue(mentions_sony("米津玄師、新曲を配信", artists=["米津玄師"]))
        self.assertTrue(mentions_sony("", company="株式会社ソニー・ミュージックエンタテインメント"))
        self.assertTrue(mentions_sony("", company="エピックレコードジャパン"))
        self.assertFalse(mentions_sony("Mrs. GREEN APPLE、スタジアムツアー映像作品をリリース"))

    def test_numbers_and_dates(self):
        self.assertEqual(parse_int("776,006枚"), 776006)
        self.assertEqual(parse_number("12,448"), 12448.0)
        self.assertIsNone(parse_int("—"))
        self.assertEqual(to_iso_jst("2026/12/28 19:30"), "2026-12-28T19:30:00+09:00")
        self.assertEqual(to_iso_jst("2026.4.1"), "2026-04-01T00:00:00+09:00")

    def test_titles(self):
        self.assertGreater(title_similarity("【ビルボード】Kis-My-Ft2『La la la』13.6万枚で首位", "Kis-My-Ft2『La la la』13.6万枚で首位獲得"), 0.8)
        self.assertGreater(title_similarity("=LOVE 再生数は2年で約10倍", "=LOVE 再生数は2年で約10倍――新曲も聴かれる"), 0.65)
        self.assertLess(title_similarity("=LOVE 再生数は2年で約10倍", "THE YELLOW MONKEY アリーナツアー開催決定"), 0.2)
        self.assertEqual(normalize_title("Ａ＆Ｒ テスト！"), "a&rテスト")

    def test_scoring_prefers_sony(self):
        common = dict(published_at="2026-12-28T10:00:00+09:00", event_type="release", today="2026-12-29")
        sony = score_article("billboard_news", "ソニーミュージック 新曲をリリース", "", is_sony=True, **common)
        other = score_article("billboard_news", "新曲をリリース", "", is_sony=False, **common)
        self.assertGreater(sony, other)
        official = score_article("sme_press", "新プロジェクト設立のお知らせ", "", is_sony=True, **common)
        self.assertGreater(official, 50)


if __name__ == "__main__":
    unittest.main()
