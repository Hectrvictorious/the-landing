#!/usr/bin/env python3
"""See the app's look: the main page with pretend data (nothing real), every view, light and dark, at a phone's size.

On December 12, 2026 the page got a fresher look ("things get lost with so much plain text"), and the ask was for the
look to be refreshed now and then, not once. This is how a change to the look gets checked before it goes live: it
opens the page as the phone app, fills it with a pretend day (a made-up person's week, nothing from the private page),
and saves a picture of each view, the whole page and its first screen, in light and dark. It fails if the page throws
an error, if a view comes out empty, if a section has lost its heading or its icon, or if the harbor's sun sits behind
the name or the date.

Needs: pip install playwright, and Chrome or Chromium.
Run:   python3 tools/look.py [folder]          pictures go to the folder (default: /tmp/landing-look)
       python3 tools/look.py [folder] --inside  the same page as it runs inside Claude (no phone app around it)
       python3 tools/look.py [folder] --hour 16 the page at another hour of the owner's day (Eastern)
       python3 tools/look.py [folder] --harbor  also the picture at the top, through a day and through the year"""
import argparse, base64, datetime, json, os, pathlib, sys
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check, chrome, serve  # noqa: E402

ET = ZoneInfo('America/New_York')
VIEWS = ['today', 'checkin', 'life', 'loops', 'horizon']


def pretend(today, hour=10):
    """A made-up week for a made-up person: every kind of thing the page can show, so every section has something in it."""
    D = lambda n=0: (today + datetime.timedelta(days=n)).isoformat()
    at = lambda n, h, m=0: datetime.datetime.combine(today + datetime.timedelta(days=n), datetime.time(h, m), ET).astimezone(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
    long = lambda n: (today + datetime.timedelta(days=n)).strftime('%A, %B ') + str((today + datetime.timedelta(days=n)).day)
    monday = today - datetime.timedelta(days=today.weekday())
    docs = {
        'areas/work': {'name': 'Work', 'order': 1, 'buoy': ['#1f433a', '#e8e2cf'], 'about': 'Projects, meetings and the inbox.'},
        'areas/health': {'name': 'Health', 'order': 2, 'buoy': ['#c8102e', '#ffffff'], 'about': 'Sleep, walks and the ring.'},
        'areas/home': {'name': 'Home', 'order': 3, 'buoy': ['#e0a526', '#1f433a'], 'about': 'The house, the car and the errands.'},
        'areas/money': {'name': 'Money', 'order': 4, 'buoy': ['#2b7a4b', '#e8e2cf'], 'about': 'Bills, savings and the budget.'},
        'areas/music': {'name': 'Music', 'order': 5, 'buoy': ['#3a5ba0', '#ffffff'], 'about': 'Practice and the next piece.'},
        'areas/friends': {'name': 'Friends', 'order': 6, 'buoy': ['#8a4fb5', '#e8e2cf'], 'about': 'Plans and people to call.'},
        'days/' + D(): {
            'date': D(), 'long': long(0), 'edition': 'Morning edition', 'writtenLabel': '8:16 AM',
            'nameTheDay': 'A quiet Saturday: one real errand, a walk before the rain, and room to breathe.',
            'weather': 'Cloudy, 41°F, light rain after 3 PM.',
            'oneThing': {'title': 'Book the car inspection', 'why': 'It is due by the end of the month, and the good morning slots go first.',
                         'firstStep': 'Open the garage’s booking page and pick any morning next week.', 'minutes': 10, 'area': 'home', 'loopId': 'l-car',
                         'script': 'Hi, I’d like to book a state inspection. Any morning next week works.',
                         'alternates': [{'title': 'Sort the receipts folder', 'loopId': 'l-receipts', 'why': 'Ten minutes now saves an hour in April.', 'area': 'money'}]},
            'today': [
                {'id': 't1', 'time': '9:30 AM', 'title': 'Walk before the rain', 'note': 'Twenty minutes is plenty.', 'area': 'health'},
                {'id': 't2', 'time': '11:00 AM', 'title': 'Call the bank about the new card', 'note': 'Ask when it ships.', 'area': 'money', 'loopId': 'l-bank'},
                {'id': 't3', 'time': 'Afternoon', 'title': 'Practice the new piece', 'note': 'The second page, slowly.', 'area': 'music'},
                {'id': 't4', 'time': '6:30 PM', 'title': 'Dinner with friends', 'kind': 'event', 'area': 'friends'},
            ],
            'ticks': {'t1': True},
            'comingUp': [
                {'date': D(1), 'title': 'Recycling goes out', 'area': 'home'},
                {'date': D(2), 'title': 'Team planning meeting', 'note': 'Bring the draft schedule.', 'area': 'work'},
                {'date': D(5), 'title': 'Dentist, cleaning', 'note': '9:00 AM', 'area': 'health'},
                {'date': D(9), 'title': 'Rent is due', 'area': 'money'},
            ],
            'wins': ['Paid the water bill a week early'],
            'areas': {
                'work': {'status': 'steady', 'line': 'A light week. The draft schedule is the only open piece.', 'next': 'Send the draft on Monday.'},
                'health': {'status': 'moving', 'line': 'Two walks this week, and sleep is better than last week.', 'next': 'A walk before the rain.'},
                'home': {'status': 'needs', 'line': 'The car inspection is due by the 31st.', 'next': 'Book it today.'},
                'money': {'status': 'steady', 'line': 'Bills are paid through the 20th.'},
                'music': {'status': 'moving', 'line': 'Three practice days this week.', 'next': 'Twenty minutes on the new piece.'},
                'friends': {'status': 'quiet', 'line': 'Dinner tonight.'},
            },
            'sources': {'reached': ['calendar', 'mail', 'notes'], 'missed': []},
        },
        'days/' + D(-1): {'date': D(-1), 'long': long(-1), 'edition': 'Afternoon update', 'writtenLabel': '1:14 PM', 'nameTheDay': 'A busy Friday that ended early.', 'today': [], 'areas': {}},
        'loops/l-car': {'title': 'Book the car inspection', 'status': 'open', 'due': D(19), 'area': 'home', 'minutes': 10, 'weight': 3,
                        'why': 'It is due by the end of the month, and the good morning slots go first.', 'firstStep': 'Open the garage’s booking page.',
                        'offer': 'find the three nearest garages with morning slots'},
        'loops/l-bank': {'title': 'Call the bank about the new card', 'status': 'open', 'due': D(), 'area': 'money', 'minutes': 15},
        'loops/l-receipts': {'title': 'Sort the receipts folder', 'status': 'open', 'area': 'money', 'weight': 2,
                             'steps': [{'id': 's1', 'text': 'Empty the folder onto the desk'}, {'id': 's2', 'text': 'Toss the ones older than a year'}, {'id': 's3', 'text': 'File the rest by month'}],
                             'stepTicks': {'s1': True}},
        'loops/l-gift': {'title': 'Pick a birthday present', 'status': 'open', 'due': D(6), 'area': 'friends', 'source': 'from a note on Tuesday'},
        'loops/l-shelf': {'title': 'Fix the wobbly shelf', 'status': 'unsure', 'area': 'home', 'source': 'from a note last month'},
        'loops/l-quote': {'title': 'Insurance quote', 'status': 'waiting', 'area': 'money', 'why': 'Waiting on the agent to send the numbers.'},
        'loops/l-draft': {'title': 'Draft the January schedule', 'status': 'open', 'due': D(2), 'area': 'work',
                          'handoff': {'status': 'ready', 'askedAt': at(-1, 15), 'doneAt': at(0, 8, 12),
                                      'result': {'summary': 'A first draft with the four standing meetings and two open slots.',
                                                 'body': 'Mondays 9:00  Team check-in\nWednesdays 2:00  Planning\nThursdays 10:00  One-on-ones\nFridays 3:00  Wrap-up'}}},
        'loops/l-water': {'title': 'Pay the water bill', 'status': 'done', 'doneAt': at(-1, 16), 'area': 'money'},
        'loops/l-rem': {'kind': 'reminder', 'title': 'Recycling out tonight', 'status': 'open', 'due': D(), 'time': '19:00', 'repeat': 'weekly', 'area': 'home'},
        'feeds/weather': {'name': 'Weather watch', 'sentence': 'Rain moves in after 3 PM and clears by morning.', 'at': at(0, 7, 50), 'date': D()},
        'feeds/market': {'name': 'Market watch', 'sentence': 'A calm week. Nothing needs a decision.', 'detail': ['Savings rate unchanged', 'Index funds up 0.4% on the week'],
                         'where': 'From the weekly digest', 'at': at(0, 7, 40), 'date': D()},
        'asks/a1': {'text': 'When do hard things go best for you?', 'options': ['First thing', 'Late morning', 'After lunch', 'In the evening'],
                    'why': 'So the one thing shows up at the right hour.', 'status': 'open', 'order': 1, 'sets': 'hardThingTime'},
        'asks/a2': {'text': 'How many reminders a day feel right?', 'options': ['One or two', 'Three to five', 'As many as it takes'],
                    'why': 'So the page doesn’t pile on.', 'status': 'open', 'order': 2},
        'asks/a3': {'text': 'Which part of the day is calmest?', 'status': 'answered', 'answer': 'Early evening', 'answeredAt': at(-2, 9)},
        'habits/h1': {'title': 'Stretch', 'anchor': 'I pour my morning coffee', 'tiny': 'stretch for one minute', 'status': 'building', 'startedOn': D(-9),
                      'days': {D(-9): 'yes', D(-8): 'yes', D(-7): 'no', D(-6): 'yes', D(-5): 'yes', D(-4): 'yes', D(-2): 'yes', D(-1): 'yes'}},
        'habits/h2': {'title': 'Read before bed', 'anchor': 'I brush my teeth at night', 'tiny': 'read one page', 'status': 'idea', 'order': 1},
        'checkins/' + D(): {'date': D(), 'energy': 'ok'},
        'readings/r1': {'at': at(-1, 7, 30), 'day': D(-1), 'sys': 122, 'dia': 78, 'pulse': 64},
        'readings/r2': {'at': at(-3, 7, 25), 'day': D(-3), 'sys': 118, 'dia': 76, 'pulse': 61, 'weight': 182.4},
        'learned/k1': {'text': 'Focused work goes best before noon.', 'from': 'From your answers in November', 'order': 1},
        'learned/k2': {'text': 'Short lists work better than long ones.', 'ok': True, 'order': 2},
        'weeks/' + monday.isoformat(): {'items': [{'id': 'w1', 'label': 'Plan the week', 'when': 'Sunday'}, {'id': 'w2', 'label': 'Water the plants'}, {'id': 'w3', 'label': 'Back up the laptop'}], 'ticks': {'w2': True}},
        'inbox/c1': {'kind': 'capture', 'text': 'I finished the library books', 'at': at(0, 8, 40), 'handled': False},
        'stars/s1': {'title': 'A calm, paid-off home', 'why': 'So money stops being a background worry.', 'now': 'Two of five debts closed.', 'next': 'Close the card with the highest rate.',
                     'area': 'money', 'order': 1, 'measure': {'label': 'Debts closed', 'value': 2, 'of': 5, 'unit': ''}},
        'stars/s2': {'title': 'Play one whole piece for friends', 'why': 'Music as something shared.', 'now': 'Learning the second half.', 'next': 'Twenty minutes, four days a week.',
                     'area': 'music', 'order': 2, 'measure': {'label': 'Pages learned', 'value': 6, 'of': 9, 'unit': 'pages'}},
        'stars/s3': {'title': 'Feel strong at fifty', 'area': 'health', 'now': 'Walking three days a week.', 'next': 'Add one short strength day.', 'order': 3},
        'meta/config': {
            'checkin': [{'id': 'energy', 'label': 'Energy right now', 'options': [{'v': 'low', 't': 'Low'}, {'v': 'ok', 't': 'OK'}, {'v': 'good', 't': 'Good'}]},
                        {'id': 'sleep', 'label': 'Sleep last night', 'options': [{'v': 'poor', 't': 'Poor'}, {'v': 'ok', 't': 'OK'}, {'v': 'good', 't': 'Good'}]}],
            'rhythm': [{'id': 't1', 'label': 'Walk'}, {'id': 't3', 'label': 'Practice'}],
        },
        'meta/status': {'next': 'Next: the after-lunch update, about 1:15 PM.'},
        'meta/notes': {'items': [{'id': 'n1', 'key': 'today/coming-up', 'title': 'Coming up', 'said': 'Can this show two weeks?', 'reply': 'It can: tap Show more under Coming up.', 'at': at(0, 8, 14)}]},
    }
    # the ring's last ten days, the way the Health page keeps them on the phone (a night's start is minutes from that
    # day's midnight, so an evening start is negative)
    ring_days = {}
    for i, (slept, rest, steps, hrv, start, awake, deep, rem) in enumerate([
            (402, 58, 6400, 41, -75, 8, 88, 92), (431, 57, 8100, 44, -50, 12, 96, 101), (385, 60, 5200, 38, -20, 22, 81, 84), (455, 56, 9400, 47, -90, 6, 104, 110),
            (410, 58, 7000, 42, -60, 10, 90, 95), (398, 59, 6100, 40, -40, 15, 86, 90), (440, 57, 8800, 45, -70, 9, 99, 104), (372, 61, 4300, 36, 10, 28, 66, 80),
            (366, 62, 5600, 35, 25, 31, 62, 77), (390, 61, 2100, 37, 5, 18, 70, 88)]):
        n = -(9 - i)
        ring_days[D(n)] = {'sum': {'slept': slept, 'rest': rest, 'low': rest - 6, 'high': 128 + i, 'steps': steps, 'meters': int(steps * 0.78), 'hrv': hrv,
                                   'sleepStart': start, 'sleepEnd': start + slept + awake, 'awake': awake, 'deep': deep, 'rem': rem}}
    ring = {'v': 1, 'days': ring_days, 'device': {'name': 'R02_A1B2', 'synced': int(datetime.datetime.combine(today, datetime.time(hour, 0), ET).timestamp() * 1000) - 600000}, 'prefs': {}}
    return docs, ring


def open_view(browser, base, view, scheme='light', hour=10, inside=False, width=412, height=915, day=None):
    """The page at this hour of today (or of another day), Eastern, as the phone app (or inside Claude), with the
    pretend week in it."""
    when = datetime.datetime.combine(day or datetime.datetime.now(ET).date(), datetime.time(hour, 0), ET)
    docs, ring = pretend(when.date(), hour)
    key = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    edition = {'sid': 'S1', 'asOf': when.astimezone(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'), 'folded': [], 'docs': docs}
    seed = ('window.__LANDING_TEST__ = { noSW: true, relay: "http://127.0.0.1:9/", archive: "data/none.json", edition: "http://127.0.0.1:9/e.json" };'
            'localStorage.setItem("tl.key", JSON.stringify(' + json.dumps(key) + '));'
            'localStorage.setItem("tl.base", JSON.stringify(' + json.dumps(edition) + '));'
            'localStorage.setItem("tl.ring", JSON.stringify(' + json.dumps(ring) + '));')
    if inside: seed += 'Object.defineProperty(window, "LandingApp", { configurable: true, get() { return undefined; }, set(v) {} });'
    ctx = browser.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2, color_scheme=scheme)
    ctx.add_init_script(seed)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # the pretend relay and edition addresses go nowhere on purpose, and the app's own rules refuse them: not the page's errors
    page.on('console', lambda m: m.type == 'error' and '127.0.0.1:9' not in m.text and 'Failed to load resource' not in m.text and errors.append(m.text))
    page.clock.set_fixed_time(when)
    page.goto(base + 'index.html' + ('#' + view if view != 'today' else ''))
    try: page.wait_for_function('v => { const m = document.getElementById("view-" + v); return m && !m.hidden && m.querySelector("section, article, .edition"); }', arg=view, timeout=10000)
    except Exception: pass
    try: page.evaluate('document.fonts.ready')
    except Exception: pass
    page.wait_for_timeout(400)
    return ctx, page, errors


def shoot(browser, base, out, hour=10, inside=False):
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True)
    where = 'inside Claude' if inside else 'in the app'
    for scheme in ('light', 'dark'):
        for view in VIEWS:
            ctx, page, errors = open_view(browser, base, view, scheme, hour, inside)
            main = page.locator('#view-' + view)
            n = main.locator('section, article').count()
            check(n >= 2, f'{where}, {view} ({scheme}) shows its sections ({n})')
            bare = page.evaluate('''v => [...document.querySelectorAll("#view-" + v + " section.sec")].filter(s => !s.querySelector("h2")).length''', view)
            check(bare == 0, f'{where}, every section on {view} has its heading')
            # every section title got its icon and kept its words (a title with markup inside would be skipped by dress())
            plain = page.evaluate('''v => [...document.querySelectorAll("#view-" + v + " h2.h")].filter(h => !h.querySelector(":scope > .ico svg") || !(h.querySelector(":scope > .ht") || {}).textContent).map(h => h.textContent.trim())''', view)
            check(not plain, f'{where}, every section title on {view} has its icon' + ('' if not plain else ': not ' + ', '.join(plain[:4])))
            name = f'{view}-{scheme}'
            page.screenshot(path=str(out / (name + '-top.png')))
            # the whole page, with the tab bar at its foot instead of floating over the middle of the picture
            page.add_style_tag(content='.tabs { position: static; } .wrap { padding-bottom: 16px; }')
            page.screenshot(path=str(out / (name + '.png')), full_page=True)
            check(not errors, f'{where}, no errors on {view} ({scheme})' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()
    print('pictures in', out)


def harbor(browser, base, out):
    """The picture at the top through one day (early, midday, sunset, night) and through the year (one day a season)."""
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True)
    year = datetime.datetime.now(ET).year
    runs = [(None, h) for h in (7, 13, 18, 22)] + [(datetime.date(year, m, 15), 13) for m in (1, 4, 7, 10)]
    for day, hour in runs:
        ctx, page, errors = open_view(browser, base, 'today', 'light', hour, day=day)
        box = page.evaluate('() => { const r = document.querySelector(".strip").getBoundingClientRect(); return r.bottom + 8; }')
        seen = page.evaluate('() => [document.documentElement.dataset.tod, document.documentElement.dataset.season]')
        name = 'harbor-' + (day.isoformat() if day else 'today') + '-' + str(hour)
        page.screenshot(path=str(out / (name + '.png')), clip={'x': 0, 'y': 0, 'width': 412, 'height': box})
        check(not errors and all(seen), f'the harbor at {hour}:00' + (' on ' + day.isoformat() if day else '') + f' ({seen[0]}, {seen[1]})')
        ctx.close()
    # the sun (or the moon) never sits behind the name or the date, on a small phone or a wider one, with the longest date
    for width in (320, 360, 412, 768):
        for hour in (7, 13, 18, 22):
            ctx, page, errors = open_view(browser, base, 'today', 'light', hour, width=width, day=datetime.date(year, 9, 30))
            hit = page.evaluate('''() => { const r = s => document.querySelector(s).getBoundingClientRect(), sun = r(".scene .sun");
                return [".wordmark", ".mast-date"].filter(s => { const t = r(s); return sun.left < t.right && t.left < sun.right && sun.top < t.bottom && t.top < sun.bottom; }); }''')
            check(not hit, f'the sun at {hour}:00 stays clear of the name and the date, {width} wide' + ('' if not hit else ': behind ' + ', '.join(hit)))
            ctx.close()


def main():
    a = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    a.add_argument('folder', nargs='?', default='/tmp/landing-look')
    a.add_argument('--hour', type=int, default=10)
    a.add_argument('--inside', action='store_true')
    a.add_argument('--harbor', action='store_true', help='also the picture at the top at four hours and in four seasons')
    args = a.parse_args()
    httpd, base = serve()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)
        shoot(browser, base, args.folder, args.hour, args.inside)
        if args.harbor: harbor(browser, base, args.folder)
        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
