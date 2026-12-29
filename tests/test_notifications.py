import unittest

from app.notifications import _first_sentence, classify_deep


class NotificationTests(unittest.TestCase):
    def test_deep_classification_uses_title_and_official_media(self):
        deep, reason = classify_deep(
            "SixTONES 「マイオンリー」のヒットと全曲解禁で、再生数は“こっから”さらに上へ＜2026年の聴かれ方＞",
            "",
            "billboard_news",
        )
        self.assertTrue(deep)
        self.assertIn("聴かれ方", reason)
        self.assertFalse(
            classify_deep("MOKA（ILLIT）がSEKAI NO OWARI「silent」をカバー", "2026年を振り返る", "billboard_news")[0]
        )
        self.assertFalse(classify_deep("THE YELLOW MONKEY、2027年アリーナツアー開催決定", "", "billboard_news")[0])
        self.assertFalse(classify_deep("MON7A、デビュー年の軌跡を振り返る映像を公開", "", "billboard_news")[0])
        self.assertTrue(classify_deep("Cocotame 公式コラム", "", "cocotame")[0])

    def test_fallback_sentence_keeps_names_with_exclamation_marks(self):
        first = "超特急やM!LKらが所属するEBiDANの動画が公開された。次の文。"
        self.assertEqual(_first_sentence(first, 200), "超特急やM!LKらが所属するEBiDANの動画が公開された。")
        second = "2025年、「盛れ！ミ・アモーレ」のヒットで注目を集めた。次の文。"
        self.assertEqual(_first_sentence(second, 200), "2025年、「盛れ！ミ・アモーレ」のヒットで注目を集めた。")


if __name__ == "__main__":
    unittest.main()
