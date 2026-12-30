import unittest
from unittest import mock

from app import websearch


DDG_FIXTURE = '''
<html><body>
<div class="result">
  <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fnews%3Fa%3D1&amp;rut=abc">Example <b>News</b></a>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fnews%3Fa%3D1&amp;rut=abc">第一段 <b>摘要</b></a>
</div>
<div class="result">
  <a rel="nofollow" class="result__a" href="https://example.org/story">Second &amp; Story</a>
  <a class="result__snippet">第二段摘要</a>
</div>
</body></html>
'''

BING_FIXTURE = '''<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel>
<item><title>公开报道标题</title><link>https://example.com/a</link><description>一段&lt;b&gt;摘要&lt;/b&gt;</description><pubDate>Mon, 29 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>第二条</title><link>https://example.com/b</link><description>第二段摘要</description></item>
</channel></rss>'''


class WebSearchParsingTests(unittest.TestCase):
    def setUp(self):
        websearch._CACHE.clear()

    def test_parse_duckduckgo_html(self):
        results = websearch.parse_duckduckgo_html(DDG_FIXTURE)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]['title'], 'Example News')
        self.assertEqual(results[0]['url'], 'https://example.com/news?a=1')
        self.assertEqual(results[0]['snippet'], '第一段 摘要')
        self.assertEqual(results[1]['url'], 'https://example.org/story')
        self.assertEqual(results[1]['title'], 'Second & Story')

    def test_parse_bing_rss(self):
        results = websearch.parse_bing_rss(BING_FIXTURE)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]['title'], '公开报道标题')
        self.assertEqual(results[0]['snippet'], '一段 摘要')
        self.assertEqual(results[0]['date'], 'Mon, 29 Dec 2026 10:00:00 GMT')

    def test_extract_readable_text_skips_scripts_and_limits(self):
        markup = '<html><head><title>标题</title><style>x{}</style></head><body><nav>导航</nav><p>正文第一段</p><script>bad()</script><p>' + ('内容' * 3000) + '</p></body></html>'
        text = websearch.extract_readable_text(markup, limit=120)
        self.assertIn('正文第一段', text)
        self.assertNotIn('bad()', text)
        self.assertNotIn('导航', text)
        self.assertLessEqual(len(text), 120)

    def test_search_falls_back_to_bing_and_returns_sources(self):
        def ddg_fail(query, timeout):
            raise websearch.WebSearchError('ddg down')

        bing_results = [{'title': '公开报道', 'url': 'https://example.com/news', 'snippet': '摘要', 'date': '', 'retrievedAt': ''}]
        with mock.patch.object(websearch, '_search_duckduckgo', side_effect=ddg_fail), \
                mock.patch.object(websearch, '_search_bing', return_value=bing_results), \
                mock.patch.object(websearch, '_fetch_page', return_value={'url': 'https://example.com/news', 'text': '网页正文'}):
            result = websearch.search_public('共犯舞', max_pages=1, timeout=3)
        self.assertTrue(result['ok'])
        self.assertEqual(result['provider'], 'Bing RSS')
        self.assertEqual(result['results'][0]['url'], 'https://example.com/news')
        self.assertEqual(result['pages'][0]['text'], '网页正文')

    def test_search_failure_is_reported_not_raised(self):
        with mock.patch.object(websearch, '_search_duckduckgo', side_effect=RuntimeError('offline')), \
                mock.patch.object(websearch, '_search_bing', side_effect=RuntimeError('offline')):
            result = websearch.search_public('共犯舞', max_pages=0, timeout=3)
        self.assertFalse(result['ok'])
        self.assertEqual(result['results'], [])
        self.assertIn('offline', result['error'])


if __name__ == '__main__':
    unittest.main()
