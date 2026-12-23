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
    # since Dec 10, 2026: the night, and the ring's own HRV, stress and skin temperature
    ('a day with its night and the newer readings', op(dict(good, sleep={'start': -50, 'end': 410, 'asleep': 445, 'deep': 95, 'light': 255, 'rem': 95, 'awake': 15},
                                                             hrv=[[0, 54], [30, 52]], stress=[[0, 18], [840, 72]], temp=[[0, 34.0], [30, 34.1]])), None),
    ('a corrected night (Dec 19)', op(dict(good, sleep={'start': 0, 'end': 410, 'asleep': 395, 'deep': 95, 'light': 205, 'rem': 95, 'awake': 15, 'fall': 50, 'ringStart': -50})), None),
    ('a corrected night when the ring could not tell how long falling asleep took', op(dict(good, sleep={'start': -50, 'end': 410, 'asleep': 445, 'awake': 15, 'ringStart': -50})), None),
    ('a night with an empty number (the phone leaves it out instead)', op(dict(good, sleep={'start': -50, 'end': 410, 'fall': None})), 'ring sleep'),
    ('a night that took a day to fall asleep', op(dict(good, sleep={'start': 0, 'end': 410, 'fall': 2000})), 'ring sleep'),
    ('a night with a field it does not know', op(dict(good, sleep={'start': -50, 'end': 410, 'naps': 1})), 'ring sleep'),
    ('a night that ends after midnight', op(dict(good, sleep={'start': 0, 'end': 1500})), 'ring sleep'),
    ('a night with no start', op(dict(good, sleep={'end': 410, 'asleep': 400})), 'ring sleep'),
    ('an HRV that cannot be', op(dict(good, hrv=[[0, 900]])), 'ring hrv'),
    ('a stress score over 100', op(dict(good, stress=[[0, 101]])), 'ring stress'),
    ('a skin temperature in Fahrenheit', op(dict(good, temp=[[0, 93.2]])), 'ring temp'),
    ('more than a day of half hours', op(dict(good, hrv=[[i, 50] for i in range(49)])), 'ring hrv'),
]
bad = 0
for name, o, want in cases:
    got = L.check_op(o, {})
    bad += got != want
    print('ok  ' if got == want else 'BAD ', name, '->', got)
print(('%d problems' % bad) if bad else 'all %d ring-rule checks passed' % len(cases))
sys.exit(1 if bad else 0)
