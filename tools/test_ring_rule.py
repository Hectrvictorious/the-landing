#!/usr/bin/env python3
"""Checks the agent's rule for ring/<date> taps (tools/landing_sync.py): a whole day sent by the Health page is
taken in, and anything else about the ring is turned away. Run: python3 tools/test_ring_rule.py"""
import json, pathlib, sys, time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import landing_sync as L  # noqa: E402

now = int(time.time() * 1000)
good = {'day': '2026-12-09', 'by': 'ring', 'at': '2026-12-09T12:00:00.000Z', 'range': 5, 'hr': [0, 0, 62, 61, 60] + [0] * 100, 'rest': 60, 'low': 58, 'high': 131, 'avg': 74,
        'steps': 8423, 'meters': 6100, 'kcal': 312, 'stepsByHour': [0] * 7 + [1200] + [0] * 16, 'spot': [[460, 72], [461, 74]], 'spo2': [[470, 97]], 'battery': 64, 'fw': 'RY02_3.00.06'}
op = lambda d, w='set', p='ring/2026-12-09': {'id': 'abcdefgh1234', 'ts': now, 'w': w, 'p': p, 'd': d}
cases = [
    ('a full day', op(good), None),
    ('a small day', op({'day': '2026-12-09', 'by': 'ring', 'steps': 10, 'meters': 7}), None),
    ('a field it does not know', op(dict(good, note='hi')), 'ring fields'),
    ('the wrong day inside', op(dict(good, day='2026-12-08')), 'ring day'),
    ('not by the ring', op(dict(good, by='page')), 'ring day'),
    ('an id that is not a date', op(good, p='ring/today'), 'ring day'),
    ('a heart rate out of range', op(dict(good, rest=900)), 'ring rest'),
    ('text where numbers go', op(dict(good, hr=['x'])), 'ring hr'),
    ('a bad live pair', op(dict(good, spot=[[2000, 70]])), 'ring spot'),
    ('true is not a number', op(dict(good, steps=True)), 'ring steps'),
    ('an update', op({'steps': 5}, w='upd'), 'ring days are only ever sent whole from the phone'),
    ('a delete', {'id': 'abcdefgh1234', 'ts': now, 'w': 'del', 'p': 'ring/2026-12-09'}, 'ring days are only ever sent whole from the phone'),
    ('too big', op(dict(good, hr=[100] * 1440, spot=[[i, 70] for i in range(600)])), 'too big'),
]
bad = 0
for name, o, want in cases:
    got = L.check_op(o, {})
    bad += got != want
    print('ok  ' if got == want else 'BAD ', name, '->', got)
print(('%d problems' % bad) if bad else 'all %d ring-rule checks passed' % len(cases))
sys.exit(1 if bad else 0)
