import unittest
from pathlib import Path

from app.http import decode_bytes
from app.normalize import strip_tags
from app.sources import billboard, news, oricon

FIX = Path(__file__).resolve().parent / "fixtures"


class BillboardParserTests(unittest.TestCase):
    def test_hot100(self):
        html = (FIX / "bb_hot100.html").read_text(encoding="utf-8")
        snap = billboard.parse_chart_page(html, "hot100")
        self.assertEqual(snap["week_date"], "2026-12-23")
        self.assertEqual(snap["name"], "Billboard Japan Hot 100")
        self.assertEqual(len(snap["entries"]), 100)
        first = snap["entries"][0]
        self.assertEqual(first["rank"], 1)
        self.assertEqual(first["title"], "エトランス・フィーバー")
        self.assertEqual(first["artist"], "超特急")
        self.assertEqual(first["points"], 12448.0)
        self.assertEqual(first["weeks_on_chart"], 2)
        self.assertEqual(first["points_unit"], "PT")
        # 前回：- 且上榜第 2 周 → 重返榜单（RE），不是首发 NEW
        self.assertEqual(first["status"], "RE")
        second = snap["entries"][1]
        self.assertEqual(second["title"], "春が灯り")
        self.assertEqual(second["status"], "NEW")
        self.assertTrue(all(e["title"] and e["artist"] for e in snap["entries"]))
        # ranks are strictly 1..100
        self.assertEqual([e["rank"] for e in snap["entries"]], list(range(1, 101)))

    def test_hot_albums(self):
        html = (FIX / "bb_hot_albums.html").read_text(encoding="utf-8")
        snap = billboard.parse_chart_page(html, "hot_albums")
        self.assertEqual(snap["week_date"], "2026-12-23")
        self.assertEqual(len(snap["entries"]), 100)
        self.assertEqual(snap["entries"][0]["rank"], 1)
        self.assertTrue(snap["entries"][0]["title"])


class OriconParserTests(unittest.TestCase):
    def _load(self, name):
        text, enc = decode_bytes((FIX / name).read_bytes(), "text/html; charset=shift_jis")
        return text

    def test_singles_cp932(self):
        html = self._load("oricon_js.html")
        header = oricon.parse_header(html, "js")
        self.assertEqual(header["week_date"], "2026-12-28")
        self.assertIn("2026年12月14日", header["period_text"])
        entries = oricon.parse_entries(html, "js")
        self.assertEqual(len(entries), 10)
        e = entries[0]
        self.assertEqual(e["rank"], 1)
        self.assertEqual(e["title"], "エトランス・フィーバー")
        self.assertEqual(e["artist"], "超特急")
        self.assertEqual(e["points"], 776006.0)
        self.assertEqual(e["points_unit"], "枚")
        self.assertEqual(e["points_text"], "推定売上枚数")
        self.assertEqual(e["release_date"], "2026-12-16")
        self.assertEqual(e["label"], "ユニバーサル ミュージック")
        self.assertEqual(e["status"], "NEW")
        self.assertIn("ソニー・ミュージックレーベルズ", [x["label"] for x in entries])

    def test_streaming(self):
        entries = oricon.parse_entries(self._load("oricon_st.html"), "st")
        self.assertEqual(len(entries), 10)
        first = entries[0]
        self.assertEqual(first["title"], "Present")
        self.assertEqual(first["artist"], "INI")
        self.assertEqual(first["points"], 11294483.0)
        self.assertEqual(first["points_text"], "再生数")
        self.assertEqual(first["points_unit"], "回")

    def test_digital(self):
        entries = oricon.parse_entries(self._load("oricon_dis.html"), "dis")
        self.assertEqual(len(entries), 10)
        self.assertEqual(entries[0]["title"], "春が灯り")
        self.assertEqual(entries[0]["points"], 25857.0)
        self.assertEqual(entries[0]["points_text"], "ダウンロード数")
        self.assertEqual(entries[0]["points_unit"], "DL")

    def test_combined(self):
        entries = oricon.parse_entries(self._load("oricon_cos.html"), "cos")
        self.assertEqual(len(entries), 10)
        first = entries[0]
        self.assertEqual(first["title"], "エトランス・フィーバー")
        self.assertEqual(first["points"], 782372.0)
        self.assertEqual(first["points_text"], "換算売上ポイント")
        self.assertEqual(first["points_unit"], "PT")


class NewsParserTests(unittest.TestCase):
    def test_billboard_news(self):
        html = (FIX / "bj_news.html").read_text(encoding="utf-8")
        items = news.parse_billboard_news_list(html)
        self.assertGreaterEqual(len(items), 20)
        self.assertTrue(all(i["title"] and i["url"].startswith("https://") for i in items))
        self.assertTrue(all(i["published_at"].startswith("2026-") for i in items))
        self.assertTrue(any(i["summary"] for i in items))
        self.assertTrue(any(i["artists"] for i in items))

    def test_lisani_rss(self):
        xml = (FIX / "lisani_feed.xml").read_text(encoding="utf-8")
        items = news.parse_lisani_feed(xml)
        self.assertEqual(len(items), 10)
        self.assertTrue(all(i["source"] == "lisani" and i["source_kind"] == "media" for i in items))
        first = items[0]
        self.assertEqual(first["url"], "https://www.lisani.jp/0000325394/")
        self.assertEqual(first["published_at"], "2026-12-31T13:00:41+09:00")
        self.assertIn("死神さんは余命半年", first["title"])
        self.assertTrue(first["summary"])
        self.assertGreater(len(first["body"]), 500)
        self.assertIn("NEWS", first["tags"])
        self.assertEqual(news.parse_lisani_feed("not xml"), [])

    def test_sme_list_and_detail(self):
        html = (FIX / "sme_news.html").read_text(encoding="utf-8")
        items = news.parse_sme_press_list(html, "news")
        self.assertGreaterEqual(len(items), 15)
        self.assertTrue(all(i["source"] == "sme_press" and i["source_kind"] == "official" for i in items))
        self.assertTrue(any("NINE BY NINE" in i["title"] for i in items))
        first = items[0]
        self.assertEqual(first["published_at"][:4], "2026")
        self.assertIn("株式会社", first["company"])
        info = news.parse_sme_press_list((FIX / "sme_info.html").read_text(encoding="utf-8"), "information")
        self.assertGreaterEqual(len(info), 1)
        detail = news.parse_sme_detail((FIX / "sme_detail_OPALIS.html").read_text(encoding="utf-8"))
        self.assertIn("OPALIS", detail["title"])
        self.assertGreater(len(detail["body"]), 300)
        self.assertTrue(detail["date"])

    def test_cocotame(self):
        html = (FIX / "cocotame_home.html").read_text(encoding="utf-8")
        items = news.parse_cocotame_list(html)
        self.assertGreaterEqual(len(items), 25)
        urls = [i["url"] for i in items]
        self.assertIn("https://cocotame.jp/series/119640/", urls)
        self.assertTrue(all(i["title"] and not i["title"].endswith("記事を読む") for i in items))
        self.assertTrue(all(i["published_at"] for i in items))

    def test_prtimes_rdf(self):
        xml = (FIX / "prtimes.xml").read_text(encoding="utf-8")
        items = news.parse_prtimes_rdf(xml)
        self.assertGreaterEqual(len(items), 100)
        self.assertEqual(items[0]["source"], "prtimes")
        self.assertTrue(items[0]["url"].startswith("http"))

    def test_body_extraction(self):
        raw = (FIX / "bj_news_detail.html")
        if raw.exists():
            body = news.parse_billboard_article_body(raw.read_text(encoding="utf-8"))
            self.assertGreater(len(body), 200)
        stripped = strip_tags("<p>Hello &amp; <b>world</b></p>")
        self.assertEqual(stripped, "Hello & world")


if __name__ == "__main__":
    unittest.main()
