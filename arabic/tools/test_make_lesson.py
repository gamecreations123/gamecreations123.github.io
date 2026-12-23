import unittest, make_lesson as m

AUTO = {'events': [  # automatic captions: per-word offsets
    {'tStartMs': 1000, 'dDurationMs': 3000, 'segs': [{'utf8': 'مرحبا'}, {'utf8': ' كيف', 'tOffsetMs': 500}, {'utf8': ' حالك', 'tOffsetMs': 1200}]},
    {'tStartMs': 900, 'dDurationMs': 100, 'segs': [{'utf8': '\n'}]},
    {'tStartMs': 5000, 'dDurationMs': 2000, 'segs': [{'utf8': '[موسيقى]'}]}]}
MANUAL = {'events': [{'tStartMs': 2000, 'dDurationMs': 4000, 'segs': [{'utf8': 'أنا بخير، شكرا!'}]}]}


class T(unittest.TestCase):
    def test_auto_word_times(self):
        L = m.parse_json3(AUTO, 'abc', 'T'); w = L['words']
        self.assertEqual([x['ar'] for x in w], ['مرحبا', 'كيف', 'حالك'])
        self.assertEqual([x['t'] for x in w], [1.0, 1.5, 2.2])
        self.assertEqual(L['videoId'], 'abc'); self.assertEqual(len(L['lines']), 1)   # music-only + blank events dropped

    def test_manual_caption_spread_and_punctuation(self):
        w = m.parse_json3(MANUAL)['words']
        self.assertEqual([x['ar'] for x in w], ['أنا', 'بخير', 'شكرا'])
        self.assertEqual(w[0]['t'], 2.0); self.assertTrue(w[0]['t'] < w[1]['t'] < w[2]['t'] < 6.0)

    def test_two_phrases_numbered_in_time_order(self):
        both = {'events': [dict(MANUAL['events'][0], tStartMs=6000)] + AUTO['events'][:1]}
        w = m.parse_json3(both)['words']
        self.assertEqual([x['line'] for x in w], [0, 0, 0, 1, 1, 1])
        self.assertEqual(w[0]['ar'], 'مرحبا')

    def test_voweled_word_keeps_its_diacritics(self):
        w = m.parse_json3({'events': [{'tStartMs': 0, 'dDurationMs': 2000, 'segs': [{'utf8': 'مَرْحَبًا،'}]}]})['words']
        self.assertEqual(w[0]['ar'], 'مَرْحَبًا')

    def test_no_arabic(self):
        self.assertEqual(m.parse_json3({'events': [{'tStartMs': 0, 'segs': [{'utf8': 'hello'}]}]})['words'], [])


if __name__ == '__main__':
    unittest.main()
