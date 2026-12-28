#!/usr/bin/env python3
"""See the app's look: the main page and Health with pretend data (nothing real), every view, light and dark, at a
phone's size.

On December 12, 2026 the page got a fresher look ("things get lost with so much plain text"), and the ask was for the
look to be refreshed now and then, not once. This is how a change to the look gets checked before it goes live: it
opens the page as the phone app, fills it with a pretend day (a made-up person's week, nothing from the private page),
and saves a picture of each view, the whole page and its first screen, in light and dark. It fails if the page throws
an error, if a view comes out empty, if a section has lost its heading or its icon, or if the harbor's sun sits behind
the name or the date, or if a buoy on the strip below it can't be seen and tapped at a phone's width. Health is a page of
its own that wears the same look, so this also fails when the two drift apart.

Needs: pip install playwright, and Chrome or Chromium.
Run:   python3 tools/look.py [folder]          pictures go to the folder (default: /tmp/landing-look)
       python3 tools/look.py [folder] --inside  the same page as it runs inside Claude (no phone app around it)
       python3 tools/look.py [folder] --hour 16 the page at another hour of the owner's day (Eastern)
       python3 tools/look.py [folder] --harbor  also the picture at the top, through a day and through the year
       python3 tools/look.py [folder] --only health   just the Health page (or --only page, just the main page)"""
import argparse, base64, datetime, json, os, pathlib, re, sys
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, MOCK, ROOT, check, chrome, serve  # noqa: E402

ET = ZoneInfo('America/New_York')
VIEWS = ['today', 'checkin', 'social', 'life', 'loops', 'horizon']


def pretend_people(D):
    """Made-up people for the Social tab, by circle, the way meta/social keeps them. Real names stay in the private page."""
    who = lambda order, name, circle, every, last, how='text', **more: dict({'name': name, 'circle': circle, 'order': order, 'every': every, 'last': last, 'how': how}, **more)
    return {
        'circles': [{'id': 'family', 'name': 'Family'}, {'id': 'friends', 'name': 'Friends'}, {'id': 'choir', 'name': 'Choir', 'day': 6}],
        'after': ['a chapter of your book', 'ten minutes at the piano'],
        'people': {
            'mom': who(1, 'Mom', 'family', 7, D(-9), 'call', asks=['How is the garden doing?', 'What are you reading?']),
            'ray': who(2, 'Uncle Ray', 'family', 30, D(-12), 'email', first='Ray', about='He is planning a trip in the spring.', birthday=D(5)[5:]),
            'avery': who(3, 'Avery Lane', 'family', 14, D(-6)),
            'dana': who(4, 'Dana Whitfield', 'friends', 14, D(-23), about='You talked about a walk by the lake, and Dana was going to pick the day.',
                        words=['Hey Dana! I am still up for that walk by the lake. Does Saturday work, or is Sunday better?', 'Hi Dana! How is the new job treating you?'],
                        note='The dog is called Biscuit.'),
            'theo': who(5, 'Theo Marsh', 'friends', 30, D(-26), about='Theo sent you a song to listen to.'),
            'priya': who(6, 'Priya Nolan', 'friends', 60, D(-51), 'email'),
            'lou': who(7, 'Lou Ferris', 'choir', 14, D(-15)),
            'grace': who(8, 'Grace Tilden', 'choir', 30, D(-24)),
            'gracem': who(9, 'Grace Moreno', 'choir', 30, D(-4)),
            'sam': who(10, 'Sam Ortega', 'choir', 60, D(-20), rest=D(21)),
        },
    }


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
        # eleven in all, as many as the real page has: with six, the strip had room to spare and hid what didn't fit
        'areas/garden': {'name': 'Garden', 'order': 7, 'buoy': ['#6a8f3a', '#e8e2cf'], 'about': 'Beds, seeds and the compost.'},
        'areas/reading': {'name': 'Reading', 'order': 8, 'buoy': ['#b5651d', '#ffffff'], 'about': 'The pile by the chair.'},
        'areas/spanish': {'name': 'Spanish', 'order': 9, 'buoy': ['#2f8f9d', '#e8e2cf'], 'about': 'A little every day.'},
        'areas/trips': {'name': 'Trips', 'order': 10, 'buoy': ['#d1495b', '#ffffff'], 'about': 'The next one, and what it needs.'},
        'areas/street': {'name': 'The street', 'order': 11, 'buoy': ['#5b6c7d', '#e8e2cf'], 'about': 'Neighbors and the spring cleanup.'},
        'days/' + D(): {
            'date': D(), 'long': long(0), 'edition': 'Morning edition', 'writtenLabel': '8:16 AM',
            'nameTheDay': 'A quiet Saturday: one real errand, a walk before the rain, and room to breathe.',
            'weather': 'Cloudy, 36° to 41°, light rain after 3 PM and clearing by midnight. Tomorrow: sun, a light north wind and 30° to 38°. The steps may be icy after dark.',
            'oneThing': {'title': 'Book the car inspection', 'why': 'It is due by the end of the month, and the good morning slots go first.',
                         'firstStep': 'Open the garage’s booking page and pick any morning next week.', 'minutes': 10, 'area': 'home', 'loopId': 'l-car',
                         'script': 'Hi, I’d like to book a state inspection. Any morning next week works.',
                         'alternates': [{'title': 'Sort the receipts folder', 'loopId': 'l-receipts', 'why': 'Ten minutes now saves an hour in April.', 'area': 'money'}]},
            'today': [
                {'id': 't1', 'time': '9:30 AM', 'title': 'Walk before the rain', 'note': 'Twenty minutes is plenty.', 'area': 'health'},
                {'id': 't2', 'time': '11:00 AM', 'title': 'Call the bank about the new card', 'note': 'Ask when it ships, and whether the old one keeps working until then. The number is on the back of the card.', 'area': 'money', 'loopId': 'l-bank'},
                {'id': 'move', 'time': 'Afternoon', 'title': 'After the walk: Day A, balance', 'note': 'Only if the day leaves room. Each move done twice: heel raises, 10; wall push-ups, 8; one-leg stand, 20 seconds a side. One move counts.', 'area': 'health'},
                {'id': 't3', 'time': 'Afternoon', 'title': 'Practice the new piece', 'note': 'The second page, slowly.', 'area': 'music'},
                {'id': 't5', 'time': 'Any time', 'title': 'Plan the spring trip', 'area': 'friends', 'loopId': 'l-trip'},
                {'id': 't4', 'time': '6:30 PM', 'title': 'Dinner with friends', 'kind': 'event', 'area': 'friends'},
            ],
            'ticks': {'t1': True, 'move': True, 'move:heels:1': True, 'move:wall:1': True},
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
                'garden': {'status': 'quiet', 'line': 'Nothing to do until March.'},
                'reading': {'status': 'moving', 'line': 'Halfway through the mystery.'},
                'spanish': {'status': 'steady', 'line': 'Ten minutes on five days this week.'},
                'trips': {'status': 'needs', 'line': 'The spring trip has no dates yet.', 'next': 'Pick a weekend together.'},
                'street': {'status': 'needs', 'line': 'The cleanup needs a yes by Friday.', 'next': 'Tell them which morning.'},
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
        'loops/l-trip': {'title': 'Plan the spring trip', 'status': 'open', 'area': 'friends', 'minutes': 5, 'offer': 'Lay out three weekends in April with the train times.'},
        'loops/l-shelf': {'title': 'Fix the wobbly shelf', 'status': 'unsure', 'area': 'home', 'source': 'from a note last month'},
        'loops/l-quote': {'title': 'Insurance quote', 'status': 'waiting', 'area': 'money', 'why': 'Waiting on the agent to send the numbers.'},
        'loops/l-draft': {'title': 'Draft the January schedule', 'status': 'open', 'due': D(2), 'area': 'work',
                          'handoff': {'status': 'ready', 'askedAt': at(-1, 15), 'doneAt': at(0, 8, 12),
                                      'result': {'summary': 'A first draft with the four standing meetings and two open slots.',
                                                 'body': 'Mondays 9:00  Team check-in\nWednesdays 2:00  Planning\nThursdays 10:00  One-on-ones\nFridays 3:00  Wrap-up'}}},
        'loops/l-water': {'title': 'Pay the water bill', 'status': 'done', 'doneAt': at(-1, 16), 'area': 'money'},
        'loops/l-lamp': {'title': 'Pick a reading lamp', 'status': 'done', 'doneAt': at(-1, 18), 'area': 'home',
                         'handoff': {'status': 'ready', 'askedAt': at(-2, 15), 'doneAt': at(-1, 13, 10), 'result': {'summary': 'Three lamps under $40, the warm one first.'}}},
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
            'workout': {'item': 'move', 'times': 2, 'days': {
                'A': [{'id': 'heels', 'name': 'Heel raises', 'count': '10'}, {'id': 'wall', 'name': 'Wall push-ups', 'count': '8'}, {'id': 'stand', 'name': 'One-leg stand', 'count': '20 seconds a side'}],
                'B': [{'id': 'march', 'name': 'Marching in place', 'count': '1 minute'}]}},
        },
        'meta/status': {'next': 'Next: the after-lunch update, about 1:15 PM.'},
        'meta/social': pretend_people(D),
        'checkins/' + D(-1): {'date': D(-1), 'so_lou': 'done'},
        'checkins/' + D(-3): {'date': D(-3), 'so_mom': 'done', 'so_theo': 'later'},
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


def open_view(browser, base, view, scheme='light', hour=10, inside=False, width=412, height=915, day=None, needs=None):
    """The page at this hour of today (or of another day), Eastern, as the phone app (or inside Claude), with the
    pretend week in it. needs is how many parts of life need the person, instead of the week's own."""
    when = datetime.datetime.combine(day or datetime.datetime.now(ET).date(), datetime.time(hour, 0), ET)
    docs, ring = pretend(when.date(), hour)
    if needs is not None:
        for i, a in enumerate(docs['days/' + when.date().isoformat()]['areas'].values()): a['status'] = 'needs' if i < needs else 'steady'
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


def strip_fits(browser, base, hour=10, inside=False):
    """The strip under the harbor: every buoy can be seen and tapped, whatever the count beside them says, from a very
    small phone to a tablet. (Until December 28, 2026 the count lay over the last two of the eleven on a phone.)"""
    see = """() => { const r = e => e.getBoundingClientRect(), note = document.getElementById('stripNote'), n = r(note), card = r(document.querySelector('.strip-in'));
        const all = [...document.querySelectorAll('#stripBuoys .sb')], bad = all.filter(b => { const t = r(b), s = r(b.querySelector('svg')); return t.right > n.left + .5 || t.left < card.left - .5 || t.width < s.width || t.height < 44; });
        return [all.length, note.innerText.replace(/\\s+/g, ' ').trim(), bad.map(b => b.getAttribute('aria-label').split(':')[0]), n.right > card.right + .5 || document.documentElement.scrollWidth > innerWidth]; }"""
    for needs, says in ((0, 'All on course'), (1, '1 needs you'), (11, '11 need you')):
        ctx, page, errors = open_view(browser, base, 'today', 'light', hour, inside, needs=needs)
        for width in (320, 360, 412, 480, 768):
            page.set_viewport_size({'width': width, 'height': 915}); page.wait_for_timeout(100)
            count, note, bad, out = page.evaluate(see)
            check(count == 11 and note == says and not bad and not out, f'the strip, {width} wide: every buoy is clear of "{note}"' + ('' if not bad else ': not ' + ', '.join(bad)) + ('' if not out else ', and it sticks out'))
        check(not errors, f'no errors on a day like that ({says})' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()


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
            sun_clear(page, f'the name and the date, {width} wide at {hour}:00')
            ctx.close()
            ctx, page, errors = open_health(browser, base, 'health-off-night', 'light', hour, width=width)
            sun_clear(page, f"Health's name and the ring's, {width} wide at {hour}:00")
            ctx.close()


def sun_clear(page, what):
    hit = page.evaluate('''() => { const r = s => document.querySelector(s).getBoundingClientRect(), sun = r(".scene .sun");
        return [".wordmark", ".mast-date"].filter(s => { const t = r(s); return sun.left < t.right && t.left < sun.right && sun.top < t.bottom && t.top < sun.bottom; }); }''')
    check(not hit, 'the sun stays clear of ' + what + ('' if not hit else ': behind ' + ', '.join(hit)))


# ---------- Health ----------
# the ring connected and live; a night off the ring's usual, with the ring out of reach; a phone that has never met a
# ring; a phone that isn't linked to The Landing
HEALTH = ['health', 'health-off-night', 'health-first-time', 'health-not-linked']


def pretend_ring(when, off=False):
    """Eleven made-up days from a ring, the way Health keeps them on the phone, up to this moment. With off, last night
    was off the usual: warmer skin, a higher resting heart rate, a lower HRV."""
    now_min = when.hour * 60 + when.minute
    days = {}
    # each day: minutes asleep, resting heart rate, steps, overnight HRV, bedtime (from midnight), minutes awake, deep, REM
    for i, (slept, rest, steps, hrv, start, awake, deep, rem) in enumerate([
            (418, 58, 7300, 42, -65, 9, 90, 94), (402, 58, 6400, 41, -75, 8, 88, 92), (431, 57, 8100, 44, -50, 12, 96, 101), (385, 60, 5200, 38, -20, 22, 81, 84),
            (455, 56, 9400, 47, -90, 6, 104, 110), (410, 58, 7000, 42, -60, 10, 90, 95), (398, 59, 6100, 40, -40, 15, 86, 90), (440, 57, 8800, 45, -70, 9, 99, 104),
            (372, 60, 4300, 39, 10, 28, 66, 80), (388, 59, 5600, 41, 25, 31, 62, 77), (426, 57, 5900, 44, -35, 12, 92, 97)]):
        ago = 10 - i
        day = (when.date() - datetime.timedelta(days=ago)).isoformat()
        if off and not ago: rest, hrv = rest + 9, hrv - 15
        till = now_min if not ago else 1440
        end = start + slept + awake
        # the night in five rounds: deep sleep mostly early, REM mostly late, a short wake between rounds
        light, st = slept - deep - rem, []
        for d, r in ((.36, .06), (.30, .14), (.18, .22), (.10, .27), (.06, .31)):
            st += [[2, round(light * .12)], [3, round(deep * d)], [2, round(light * .08)], [4, round(rem * r)], [5, round(awake / 4)]]
        st = [x for x in st[:-1] if x[1] > 0]
        wave = lambda k, n: (k * 7 + ago * 3) % n
        hr = [0 if k % 6 or k * 5 >= till else rest + (wave(k // 6, 5) if start < k * 5 < end else 14 + wave(k // 6, 11) + (38 if 145 <= k < 152 else 0)) for k in range(288)]
        hours = {7: .10, 8: .13, 9: .06, 10: .04, 12: .24, 13: .10, 15: .05, 17: .16, 18: .09, 20: .03}
        walked = [round(steps * hours.get(h, 0)) if h * 60 < till else 0 for h in range(24)]
        half = lambda night, day_: [0 if k * 30 >= till else night(k) if k * 30 < end else day_(k) for k in range(48)]
        days[day] = {
            'hr': {'range': 5, 'v': hr}, 'read': int(when.timestamp() * 1000) - 540000 - ago * 86400000,
            'steps': walked, 'meters': [round(n * .76) for n in walked], 'kcal': [round(n * .042, 1) for n in walked],
            'sleep': {'start': start, 'end': end, 'st': st},
            'hrv': half(lambda k: hrv - 3 + wave(k, 7), lambda k: hrv - 12 + wave(k, 6)),
            'stress': half(lambda k: 18 + wave(k, 6), lambda k: 34 + wave(k, 17)),
            'temp': [[k, round((34.9 if off and not ago else 34.1) + wave(k, 4) / 10, 1) if k * 30 < end else round(32.6 + wave(k, 9) / 10, 1)] for k in range(48) if k * 30 < till],
            'o2h': [[h, 94 + wave(h, 2), 97 + wave(h, 3) // 2] for h in range(7)],
        }
        if not ago and till > 900: days[day]['spot'] = [[815, 88], [816, 91], [817, 86]]
    return {'v': 1, 'days': days, 'prefs': {}, 'keep': {}, 'device': {'id': 'mock-ring-1', 'name': 'COLMI Ring 2', 'fw': 'RT00_1.00', 'hw': 'RT00_V1.0', 'ok': 1, 'synced': int(when.timestamp() * 1000) - 540000}}


def open_health(browser, base, state='health', scheme='light', hour=10, width=412, height=915, day=None, live=5000):
    """Health at this hour of today (or of another day), Eastern, with a pretend ring and a pretend week. live is how
    long to watch the live number, so its line has something to draw."""
    when = datetime.datetime.combine(day or datetime.datetime.now(ET).date(), datetime.time(hour, 10), ET)
    mode = {'name': 'COLMI Ring 2', 'halfHourly': True, 'allOn': True, 'o2On': True, 'ringFields': ['sleep', 'hrv', 'stress', 'temp']}
    if state == 'health': mode['remembered'] = True
    if state == 'health-not-linked': mode['unlinked'] = True
    seed = 'window.__LANDING_TEST__ = { noSW: true }; window.__MOCK_RING__ = ' + json.dumps(mode) + ';'
    if state in ('health', 'health-off-night'): seed += 'if (!localStorage.getItem("tl.ring")) localStorage.setItem("tl.ring", JSON.stringify(' + json.dumps(pretend_ring(when, state == 'health-off-night')) + '));'
    ctx = browser.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2, color_scheme=scheme, timezone_id='America/New_York')
    ctx.add_init_script(seed + '\n' + MOCK)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
    page.clock.install(time=when)
    page.goto(base + 'health.html')
    page.wait_for_function('() => !!window.LandingHealth')
    if state == 'health':
        try: page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        except Exception: pass
        page.wait_for_timeout(live)
    try: page.evaluate('document.fonts.ready')
    except Exception: pass
    page.wait_for_timeout(300)
    return ctx, page, errors


def shoot_health(browser, base, out, hour=10):
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True)
    for scheme in ('light', 'dark'):
        for state in HEALTH:
            ctx, page, errors = open_health(browser, base, state, scheme, hour)
            name = f'{state}-{scheme}'
            page.screenshot(path=str(out / (name + '-top.png')))
            page.screenshot(path=str(out / (name + '.png')), full_page=True)
            plain = page.evaluate("""() => [...document.querySelectorAll('h1.h, h2.h')].filter(h => h.offsetParent && (!h.querySelector(':scope > .ico svg') || !(h.querySelector(':scope > .ht') || {}).textContent)).map(h => h.textContent.trim())""")
            check(not plain, f'every section title on {state} ({scheme}) has its icon' + ('' if not plain else ': not ' + ', '.join(plain[:4])))
            if state == 'health':
                unfold(page); page.screenshot(path=str(out / f'health-open-{scheme}.png'), full_page=True)
            check(not errors, f'no errors on {state} ({scheme})' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()
    print('pictures of Health in', out)


def unfold(page):
    page.evaluate('() => document.querySelectorAll("details").forEach(d => { if (d.offsetParent) d.open = true; })')
    page.wait_for_timeout(300)


# What Health takes from the main page, as the browser works it out: where it is on each page, and what must be the same.
SAME = [('page', 'body', 'body', 'backgroundColor color fontFamily fontSize'),
        ('cards', '#view-today section.sec', '#daySec', 'backgroundColor borderRadius boxShadow'),
        ('titles', '#view-today h2.h .ht', '#daySec h2.h .ht', 'fontFamily fontSize fontWeight color'),
        ('icon tiles', '#view-today h2.h .ico', '#daySec h2.h .ico', 'width height borderRadius'),
        ('name at the top', '.mast .wordmark', '.mast .wordmark', 'fontFamily fontSize fontWeight color')]


def same_look(browser, base, hour=10):
    """Health is a page of its own, so nothing but these checks keeps it looking like the rest of the app."""
    main, health = [(ROOT / 'site' / f).read_text(encoding='utf-8') for f in ('index.html', 'health.html')]
    pieces = re.findall(r'\[look: ([^\]]+)\][^\n]*\n(.*?)\n[^\n]*\[end look\]', health, re.S)
    for name, piece in pieces: check(piece in main, f"Health's copy of the {name} is the main page's" + ('' if piece in main else ': run tools/build_app.py --stamp'))
    check(len(pieces) == 3, f'Health takes three pieces from the main page ({len(pieces)})')
    style = """([sel, props]) => { const e = document.querySelector(sel); if (!e) return null; const s = getComputedStyle(e); return props.split(' ').map(p => s[p]); }"""
    sky = """() => { const d = document.documentElement, s = getComputedStyle(d); return [d.dataset.tod, d.dataset.season, document.querySelector('meta[name="theme-color"]').content, s.getPropertyValue('--sky-a'), s.getPropertyValue('--sea-a')]; }"""
    for scheme in ('light', 'dark'):
        a, mpage, _ = open_view(browser, base, 'today', scheme, hour)
        b, hpage, _ = open_health(browser, base, 'health-off-night', scheme, hour)
        for name, there, here, props in SAME:
            was, now = mpage.evaluate(style, [there, props]), hpage.evaluate(style, [here, props])
            check(was and was == now, f"Health's {name}: the same as on the main page ({scheme})" + ('' if was == now else f': {was} there, {now} here'))
        was, now = mpage.evaluate(sky), hpage.evaluate(sky)
        check(was == now and all(now), f'Health shows the same harbor as the main page at {hour}:00 ({scheme}: {now[0]}, {now[1]})' + ('' if was == now else f': {was} there'))
        a.close(); b.close()


def health_fits(browser, base, hour=10):
    """Nothing on Health sticks out of the screen, from a very small phone to a tablet, with everything unfolded."""
    out = """() => { const w = document.documentElement.clientWidth;
        return [...document.querySelectorAll('main *, .mast-in *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 0.5 || r.left < -0.5); }).slice(0, 4).map(e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '.' + (e.className.baseVal ?? e.className))); }"""
    for width in (320, 360, 412, 768):
        for state in ('health', 'health-off-night'):
            ctx, page, errors = open_health(browser, base, state, 'light', hour, width=width, live=0)
            page.evaluate("() => { document.getElementById('ringName').textContent = 'A ring with quite a long name.'; }")      # as long as the page allows
            sun_clear(page, f"the name and the ring's, {width} wide ({state})")
            unfold(page); bad = page.evaluate(out)
            check(not bad and not errors, f'{state} fits a screen {width} wide' + ('' if not bad else ': not ' + ', '.join(bad)) + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()


def main():
    a = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    a.add_argument('folder', nargs='?', default='/tmp/landing-look')
    a.add_argument('--hour', type=int, default=10)
    a.add_argument('--inside', action='store_true')
    a.add_argument('--harbor', action='store_true', help='also the picture at the top at four hours and in four seasons')
    a.add_argument('--only', choices=['page', 'health'], help='just the main page, or just Health')
    args = a.parse_args()
    httpd, base = serve()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)
        if args.only != 'health':
            shoot(browser, base, args.folder, args.hour, args.inside)
            strip_fits(browser, base, args.hour, args.inside)
            if args.harbor: harbor(browser, base, args.folder)
        if args.only != 'page' and not args.inside:
            shoot_health(browser, base, args.folder, args.hour)
            same_look(browser, base, args.hour)
            health_fits(browser, base, args.hour)
        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
