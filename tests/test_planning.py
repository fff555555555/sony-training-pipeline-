import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app import planning
from app.config import settings
from app.db import connect, init_db


class PlanningStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.db_path = Path(self.tmp.name) / 'planning.db'
        init_db(self.db_path)
        self.conn = connect(self.db_path)

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def _state(self, revision=1):
        return {
            'meta': {'updatedAt': '2026-12-30T00:00:00.000Z', 'revision': revision},
            'profile': {'directionId': 'release', 'roleId': 'ar', 'levelId': 'starter', 'weeklyHours': 5},
            'tasks': [{'id': 'task-1', 'title': '只用于测试的标题'}],
        }

    def test_state_round_trip_and_replace(self):
        self.assertIsNone(planning.load_state(self.conn))
        saved = planning.save_state(self.conn, self._state(1))
        self.assertGreater(saved['bytes'], 0)
        self.assertEqual(planning.load_state(self.conn)['tasks'][0]['title'], '只用于测试的标题')
        planning.save_state(self.conn, self._state(2))
        state = planning.load_state(self.conn)
        self.assertEqual(state['meta']['revision'], 2)
        rows = self.conn.execute('SELECT COUNT(*) AS n FROM planning_state').fetchone()
        self.assertEqual(rows['n'], 1)

    def test_invalid_or_oversize_state_rejected(self):
        with self.assertRaises(ValueError):
            planning.save_state(self.conn, [])
        with self.assertRaises(ValueError):
            planning.save_state(self.conn, {'profile': {}})
        with self.assertRaises(ValueError):
            planning.save_state(self.conn, {
                'meta': {'revision': 1},
                'blob': 'x' * (planning.MAX_STATE_BYTES + 10),
            })

    def test_mentor_messages_are_grounded_and_bounded(self):
        messages = planning.build_mentor_messages('下一步做什么？', {'activeTasks': [{'title': '测试任务'}], 'pad': 'y' * 50000})
        self.assertEqual(len(messages), 2)
        self.assertIn('澪前辈', messages[0]['content'])
        self.assertIn('不编造', messages[0]['content'])
        self.assertIn('下一步做什么？', messages[1]['content'])
        self.assertLessEqual(len(messages[1]['content']), planning.MAX_CONTEXT_CHARS + 400)
        with self.assertRaises(ValueError):
            planning.build_mentor_messages('   ', {})

    def test_ai_reply_falls_back_when_not_configured(self):
        with mock.patch.object(settings, 'ai_enabled', False):
            result = planning.mentor_reply('下一步做什么？', {'profile': {}})
        self.assertFalse(result['used_ai'])
        self.assertIsNone(result['reply'])
        self.assertEqual(result['reason'], 'not_configured')

    def test_ai_reply_is_cleaned_and_returns_model(self):
        with mock.patch.object(settings, 'ai_enabled', True), \
                mock.patch.object(settings, 'ai_api_key', 'test-key'), \
                mock.patch.object(planning.AIClient, 'chat', return_value={
                    'text': '```markdown\n先把事实和来源摆清楚，再谈洞察。\n```',
                    'model': 'mock-model',
                }):
            result = planning.mentor_reply('怎么开始？', {'profile': {}})
        self.assertTrue(result['used_ai'])
        self.assertEqual(result['reply'], '先把事实和来源摆清楚，再谈洞察。')
        self.assertEqual(result['model'], 'mock-model')

    def test_ai_reply_falls_back_when_client_errors(self):
        from app.ai import AIError

        with mock.patch.object(settings, 'ai_enabled', True), \
                mock.patch.object(settings, 'ai_api_key', 'test-key'), \
                mock.patch.object(planning.AIClient, 'chat', side_effect=AIError('offline')):
            result = planning.mentor_reply('怎么开始？', {'profile': {}})
        self.assertFalse(result['used_ai'])
        self.assertIsNone(result['reply'])
        self.assertEqual(result['reason'], 'ai_unavailable')

    def test_event_messages_preserve_draft_and_guard_facts(self):
        draft = '【客户 · 佐藤】首版提前到 2027-01-06 21:00。\nDDL 已调整。'
        messages = planning.build_event_messages(draft, {'activeTasks': []})
        self.assertEqual(len(messages), 2)
        self.assertIn('首版提前到 2027-01-06 21:00', messages[1]['content'])
        self.assertIn('不得新增', messages[0]['content'])
        self.assertIn('不改事实', messages[1]['content'])
        with self.assertRaises(ValueError):
            planning.build_event_messages('   ', {})

    def test_naturalize_event_success_and_fallback(self):
        draft = '【客户 · 佐藤】首版提前到 2027-01-06 21:00。\nDDL 已调整。'
        with mock.patch.object(settings, 'ai_enabled', False):
            off = planning.naturalize_event(draft, {})
        self.assertFalse(off['used_ai'])
        with mock.patch.object(settings, 'ai_enabled', True), \
                mock.patch.object(settings, 'ai_api_key', 'test-key'), \
                mock.patch.object(planning.AIClient, 'chat', return_value={
                    'text': '佐藤刚来消息：首版提前到 2027-01-06 21:00。我这边已经改了 DDL。',
                    'model': 'mock-model',
                }):
            on = planning.naturalize_event(draft, {})
        self.assertTrue(on['used_ai'])
        self.assertIn('2027-01-06 21:00', on['reply'])


    def test_search_guide_is_added_only_when_enabled(self):
        with mock.patch.object(settings, 'web_search_enabled', True):
            enabled = planning.build_mentor_messages('查一下 共犯舞', {})
        with mock.patch.object(settings, 'web_search_enabled', False):
            disabled = planning.build_mentor_messages('查一下 共犯舞', {})
        self.assertIn('[[SEARCH:', enabled[0]['content'])
        self.assertIn('绝对不要包含学员姓名', enabled[0]['content'])
        self.assertNotIn('公开网络补查', disabled[0]['content'])

    def test_search_marker_helpers(self):
        self.assertEqual(planning.extract_search_query('开头 [[SEARCH: 共犯舞 多邻国 合作cha]] 结尾'), '共犯舞 多邻国 合作cha')
        self.assertEqual(planning.extract_search_query('正常回答，不需要查'), '')
        self.assertEqual(planning.extract_search_query('[[SEARCH: test@example.com]]'), '')
        self.assertEqual(planning.strip_search_markers('正文[[SEARCH: x]]'), '正文')

    def test_web_search_reply_uses_second_ai_call_and_sources(self):
        calls = []
        replies = [
            {'text': '[[SEARCH: 共犯舞 多邻国 合作cha]]', 'model': 'mock-model'},
            {'text': '我查了一下公开资料：目前能确认的只有公开报道里的合作信息，具体做法还没有可靠来源。', 'model': 'mock-model'},
        ]

        def fake_chat(messages, **kwargs):
            calls.append(messages)
            return replies[len(calls) - 1]

        search_result = {
            'ok': True, 'query': '共犯舞 多邻国 合作cha', 'provider': 'MockSearch',
            'searched_at': '2026-12-30T18:00:00+08:00',
            'results': [{
                'title': '示例公开报道', 'url': 'https://example.com/news', 'snippet': '公开摘要',
                'date': '2026-12-29', 'retrievedAt': '2026-12-30',
            }],
            'pages': [{'url': 'https://example.com/news', 'text': '公开摘录内容'}],
        }
        with mock.patch.object(settings, 'ai_enabled', True), \
                mock.patch.object(settings, 'ai_api_key', 'test-key'), \
                mock.patch.object(settings, 'web_search_enabled', True), \
                mock.patch.object(planning.AIClient, 'chat', side_effect=fake_chat), \
                mock.patch.object(planning.websearch, 'search_public', return_value=search_result) as search:
            result = planning.mentor_reply('共犯舞和多邻国合作cha是怎么回事？', {'profile': {}})
        self.assertTrue(result['used_ai'])
        self.assertTrue(result['used_web_search'])
        self.assertEqual(result['search']['query'], '共犯舞 多邻国 合作cha')
        self.assertEqual(result['sources'], [{'title': '示例公开报道', 'url': 'https://example.com/news', 'retrievedAt': '2026-12-30'}])
        self.assertIn('具体做法还没有可靠来源', result['reply'])
        search.assert_called_once_with('共犯舞 多邻国 合作cha')
        self.assertEqual(len(calls), 2)
        followup = calls[1][3]['content']
        self.assertIn('不可信', followup)
        self.assertIn('https://example.com/news', followup)
        self.assertIn('公开摘录内容', followup)

    def test_web_search_falls_back_if_followup_ai_fails(self):
        from app.ai import AIError

        calls = []
        def fake_chat(messages, **kwargs):
            calls.append(messages)
            if len(calls) == 1:
                return {'text': '[[SEARCH: 共犯舞]]', 'model': 'mock-model'}
            raise AIError('offline')

        search_result = {
            'ok': True, 'query': '共犯舞', 'provider': 'MockSearch', 'searched_at': '2026-12-30T18:00:00+08:00',
            'results': [{'title': '示例公开报道', 'url': 'https://example.com/news', 'snippet': '', 'date': '', 'retrievedAt': '2026-12-30'}],
            'pages': [],
        }
        with mock.patch.object(settings, 'ai_enabled', True), \
                mock.patch.object(settings, 'ai_api_key', 'test-key'), \
                mock.patch.object(settings, 'web_search_enabled', True), \
                mock.patch.object(planning.AIClient, 'chat', side_effect=fake_chat), \
                mock.patch.object(planning.websearch, 'search_public', return_value=search_result):
            result = planning.mentor_reply('共犯舞是什么？', {'profile': {}})
        self.assertFalse(result['used_ai'])
        self.assertIn('没能整理', result['reply'])
        self.assertTrue(result['used_web_search'])
        self.assertEqual(result['sources'][0]['url'], 'https://example.com/news')

    def test_search_marker_is_stripped_when_search_is_disabled(self):
        with mock.patch.object(settings, 'ai_enabled', True), \
                mock.patch.object(settings, 'ai_api_key', 'test-key'), \
                mock.patch.object(settings, 'web_search_enabled', False), \
                mock.patch.object(planning.AIClient, 'chat', return_value={'text': '我查不到[[SEARCH: 共犯舞]]', 'model': 'mock-model'}), \
                mock.patch.object(planning.websearch, 'search_public') as search:
            result = planning.mentor_reply('共犯舞是什么？', {'profile': {}})
        self.assertEqual(result['reply'], '我查不到')
        search.assert_not_called()



if __name__ == '__main__':
    unittest.main()
