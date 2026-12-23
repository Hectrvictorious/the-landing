#!/usr/bin/env python3
"""Open the main page in a real browser with a made-up day and check the parts of Today he acts on:

  hand      Hand it to Claude is in sight wherever a task offers it: on a closed task, on its line of today's list and
            above the box that Edit opens; that box has room to write, and words already typed there go along.
  workout   the workout has a box for each move and each time it is done; the first box ticks the line, clearing the
            last one clears it, and the moves come from the settings.
  evening   the evening card asks how the day went and then for tomorrow's one thing, right there.
  checks    the quick checks come one at a time on Today, and all together under Check in.
  bedtime   tonight's bedtime, worked out from the ring's nights, and when nothing is said.
  tidy      what came back from Claude can be put away on a finished task too; a long forecast stays inside its box; the
            words on a line of today's list have the card's width.

Every tap these make is also held against landing_sync.py's own list of what a phone may change, so none can be shown on
the phone and then be turned away by the morning run.

Needs: pip install playwright cryptography, and Chrome or Chromium.
Run:   python3 tools/test_today.py            everything, one part after the other
       python3 tools/test_today.py hand       one part (or several), so the parts can run side by side"""
import datetime, os, sys

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from landing_sync import check_op  # noqa: E402
from test_health import FAILS, check, chrome, serve  # noqa: E402
from test_page import ET, at, open_main  # noqa: E402
from test_read import give, ymd  # noqa: E402

AREAS = {'areas/home': {'name': 'Home', 'order': 1, 'buoy': ['#1f433a', '#e8e2cf']}}


def edition(today=(), ticks=None, day=0, **more):
    """One day's edition with this list on it."""
    d = ymd(day); when = datetime.date.fromisoformat(d)
    return {'days/' + d: dict({'date': d, 'long': when.strftime('%A, %B ') + str(when.day), 'edition': 'Morning edition', 'nameTheDay': 'A test day.', 'today': list(today), 'ticks': ticks or {}, 'areas': {}}, **more)}


def saved(page):
    """The taps this device has kept to send, in order."""
    return page.evaluate('() => JSON.parse(localStorage.getItem("tl.ops") || "[]")')


def allowed(page, docs, what):
    """The morning run takes every one of them."""
    ops = saved(page); known = {p: {'data': d} for p, d in docs.items()}
    for o in ops:                                                      # what this device made first is there for its next tap
        if o['w'] == 'set': known.setdefault(o['p'], {'data': {}})
    bad = [(o['p'], check_op(o, {k: v for k, v in known.items() if o['w'] != 'set' or k in docs})) for o in ops]
    bad = [x for x in bad if x[1]]
    check(ops and not bad, f'the morning run takes every tap on {what} ({len(ops)})' + ('' if not bad else f': turned away {bad[:3]}'))


def text(page, sel):
    return ' '.join(page.evaluate('sel => { const e = document.querySelector(sel); return e ? e.innerText : ""; }', sel).split())


def tap(page, loc):
    """Tap it the way a finger does; False when it isn't there to tap."""
    try: loc.first.click(timeout=3000)
    except Exception: return False
    page.wait_for_timeout(120)
    return True


def no_errors(errors, where):
    check(not errors, f'no errors {where}' + ('' if not errors else ': ' + ' | '.join(errors[:3])))


# ---------- Hand it to Claude ----------
HAND = 'Hand it to Claude'


def hand(browser, base):
    seen = {'status': 'seen', 'askedAt': '2026-01-01T12:00:00Z', 'result': {'summary': 'Here it is.'}}
    docs = dict(AREAS, **edition([{'id': 't1', 'time': 'Any time', 'title': 'Plan the trip', 'loopId': 'offer', 'area': 'home'},
                                  {'id': 't2', 'time': 'Any time', 'title': 'Sort the drawer', 'loopId': 'plain', 'area': 'home'}]), **{
        'loops/offer': {'title': 'Plan the trip', 'status': 'open', 'kind': 'ask-claude', 'area': 'home', 'firstStep': "Tap Hand it to Claude, just below. That's the whole step.", 'offer': 'Lay out three weekends.'},
        'loops/plain': {'title': 'Sort the drawer', 'status': 'open', 'kind': 'task', 'area': 'home'},
        'loops/seen': {'title': 'Compare the two quotes', 'status': 'open', 'kind': 'task', 'area': 'home', 'offer': 'Compare them.', 'handoff': seen},
        'loops/wait': {'title': 'The form from the office', 'status': 'waiting', 'kind': 'task', 'area': 'home', 'offer': 'Draft the nudge.'},
        'loops/rem': {'title': 'Trash out', 'status': 'open', 'kind': 'reminder', 'due': ymd(0), 'area': 'home', 'offer': 'Nothing.'}})
    row = lambda page, title: page.locator('.loop', has=page.locator('.loop-title', has_text=title))
    for inside in (False, True):
        where = 'inside Claude' if inside else 'in the app'
        ctx, page, errors = open_main(browser, base, ymd(0), at(10), inside=inside, view='loops', extra=docs)
        page.wait_for_selector('.loop', timeout=10000)
        trip = row(page, 'Plan the trip'); button = trip.locator('button', has_text=HAND)
        check(button.count() == 1, f'{where}, a closed task that Claude can take shows Hand it to Claude')
        others = {t: row(page, t).locator('button', has_text=HAND).count() for t in ('Sort the drawer', 'Compare the two quotes', 'The form from the office', 'Trash out')}
        check(not any(others.values()), f'{where}, and no other closed task does ({others})')
        # the way he met it: the first step says "just below", and Edit is what a closed task has always shown
        tap(page, trip.locator('button', has_text='Edit'))
        check(trip.locator('input').count() == 1 and button.count() == 1 and trip.locator('button', has_text='Send to Claude').count() == 1, f'{where}, with the Edit box open the button is still there')
        wide = lambda box: round(box.evaluate('e => e.getBoundingClientRect().width'))
        check(wide(trip.locator('input')) >= 300, f'{where}, and there is room to write ({wide(trip.locator("input"))} wide)')
        trip.locator('input').fill('Somewhere by train, please')
        tap(page, button)
        said = ' '.join(trip.inner_text().split())
        check('Handed to Claude' in said and 'Your note: Somewhere by train, please' in said and trip.locator('input').count() == 0, f'{where}, tapping it hands the task over, with the words already typed')
        last = saved(page)[-1]
        check(last['p'] == 'loops/offer' and {k: last['d']['handoff'].get(k) for k in ('status', 'changes', 'note')} == {'status': 'asked', 'changes': '', 'note': 'Somewhere by train, please'}, f'{where}, and that is what is saved')
        tap(page, trip.locator('button', has_text='Take it back'))
        check(button.count() >= 1 and 'Handed to Claude' not in trip.inner_text(), f'{where}, Take it back brings the button back')
        # a task without an offer can still be handed over once it's open, as before
        plain = row(page, 'Sort the drawer'); tap(page, plain.locator('.loop-title'))
        check(plain.locator('button', has_text=HAND).count() == 1 and plain.locator('button', has_text='Edit and send to Claude').count() == 1, f'{where}, an open task shows both buttons')
        tap(page, plain.locator('button', has_text='Edit and send to Claude'))
        plain.locator('input').fill('It is the kitchen one'); tap(page, plain.locator('button', has_text='Send to Claude'))
        check(saved(page)[-1]['d']['handoff'].get('changes') == 'It is the kitchen one', f'{where}, Send to Claude still sends the words as the change')

        # on Today: the line for that task
        page.click('.tab[data-id="today"]'); page.wait_for_selector('.trow', timeout=3000)
        line = page.locator('.trow', has_text='Plan the trip'); lb = line.locator('button', has_text=HAND)
        check(lb.count() == 1, f'{where}, its line on today\'s list has the button too')
        tap(page, line.locator('button', has_text='Edit'))
        check(wide(line.locator('input')) >= 300, f'{where}, Edit on that line leaves room to write too ({wide(line.locator("input"))} wide)')
        line.locator('input').fill('In April'); tap(page, lb)
        check('Handed to Claude. It comes back with the next edition.' in ' '.join(line.inner_text().split()) and lb.count() == 0 and line.locator('input').count() == 0, f'{where}, one tap there hands it over and says so')
        check(saved(page)[-1]['d']['handoff'].get('note') == 'In April', f'{where}, with the words typed on that line')
        tap(page, line.locator('button', has_text='Take it back'))
        check(lb.count() == 1, f'{where}, and it can be taken back there')
        check(page.locator('.trow', has_text='Sort the drawer').locator('button', has_text=HAND).count() == 0, f'{where}, a line Claude has no offer for stays as it was')
        allowed(page, docs, f'Hand it to Claude, {where}')
        no_errors(errors, f'handing over {where}')
        ctx.close()


# ---------- the workout ----------
NOTE = 'Only if the day leaves room. Each move done twice: heel raises, 10; wall push-ups, 8. One move counts.'
WORKOUT = {'item': 'move', 'times': 2, 'days': {'A': [{'id': 'heels', 'name': 'Heel raises', 'count': '10 times'}, {'id': 'wall', 'name': 'Wall push-ups', 'count': '8 times'}],
                                                'B': [{'id': 'march', 'name': 'Marching in place', 'count': '1 minute'}]}}


def workout(browser, base):
    line = lambda title, note=NOTE: {'id': 'move', 'time': 'Afternoon', 'title': title, 'note': note, 'area': 'home'}
    habit = {'habits/h1': {'title': 'The workout', 'anchor': 'I hang up the leash', 'tiny': 'do one move', 'status': 'building', 'startedOn': ymd(3), 'days': {}, 'rhythmId': 'move'}}
    docs = dict(AREAS, **edition([line('After the walk: Day A, balance')]), **edition([line('After the walk: Day B, balance')], day=1), **habit, **{'meta/config': {'workout': WORKOUT}})
    ticks = lambda page: {k: bool(v) for o in saved(page) if o['p'].startswith('days/') for k, v in (o['d'].get('ticks') or {}).items()}
    for inside in (False, True):
        where = 'inside Claude' if inside else 'in the app'
        ctx, page, errors = open_main(browser, base, ymd(0), at(14), inside=inside, extra=docs)
        page.wait_for_selector('.trow', timeout=10000)
        row = page.locator('.trow'); boxes = row.locator('.wk .tick'); main = row.locator(':scope > .tick')
        pressed = lambda: [b.get_attribute('aria-pressed') == 'true' for b in boxes.all()]
        check(boxes.count() == 4 and 'Heel raises 10 times' in text(page, '.wk') and 'Marching' not in text(page, '.wk'), f'{where}, Day A shows its two moves, a box for each time')
        check(text(page, '.tnote') == 'Only if the day leaves room.' and 'One move counts.' in text(page, '.wk'), f'{where}, and the line no longer lists them in a sentence ({text(page, ".tnote")!r})')
        size = boxes.first.evaluate('e => { const r = e.getBoundingClientRect(), b = getComputedStyle(e, "::before"); return r.width - 2 * parseFloat(b.left); }')
        check(size >= 44, f'{where}, a box is as wide as a finger ({size:.0f})')
        tap(page, boxes.nth(0))
        check(pressed() == [True, False, False, False] and main.get_attribute('aria-pressed') == 'true', f'{where}, one move ticks its box and the line')
        check(ticks(page) == {'move:heels:1': True, 'move': True}, f'{where}, and both are saved ({ticks(page)})')
        check(any((o['d'].get('days') or {}).get(ymd(0)) == 'yes' for o in saved(page) if o['p'] == 'habits/h1'), f'{where}, and the habit tied to it is done for today')
        check('That counts.' in text(page, '.wk') and page.evaluate('() => getComputedStyle(document.querySelector(".ttitle")).textDecorationLine') == 'none', f'{where}, it counts, and the rest stays open')
        for i in (1, 2, 3): tap(page, boxes.nth(i))
        check(pressed() == [True] * 4 and 'All of it. Nicely done.' in text(page, '.wk') and main.get_attribute('aria-pressed') == 'true', f'{where}, all four and it says so')
        for i in range(4): tap(page, boxes.nth(i))
        check(pressed() == [False] * 4 and main.get_attribute('aria-pressed') == 'false', f'{where}, clearing the last box clears the line')
        tap(page, main)
        check(row.locator('.wk').count() == 0 and main.get_attribute('aria-pressed') == 'true', f'{where}, ticking the line as a whole puts the moves away')
        page.click('#todayTop [data-act="older"]'); page.wait_for_timeout(150)
        check(page.locator('.wk').count() == 0 and 'Each move done twice' in text(page, '.tnote'), f'{where}, an earlier day keeps its line as it was written')
        allowed(page, docs, f'the workout, {where}')
        no_errors(errors, f'on the workout {where}')
        ctx.close()
    for what, title, cfg, n in (('Day B shows its own move', 'After the walk: Day B, balance', WORKOUT, 2), ('a title with no day has no boxes', 'After the walk', WORKOUT, 0),
                                ('a day the settings do not know has none', 'After the walk: Day C', WORKOUT, 0), ('without the settings the line is as it was', 'After the walk: Day A, balance', None, 0)):
        ctx, page, errors = open_main(browser, base, ymd(0), at(14), inside=False, extra=dict(AREAS, **edition([line(title)]), **{'meta/config': {'workout': cfg} if cfg else {}}))
        page.wait_for_selector('.trow', timeout=10000)
        got = page.locator('.wk .tick').count()
        check(got == n and ('Each move done twice' in text(page, '.tnote')) == (n == 0) and not errors, what + f' ({got})')
        ctx.close()


# ---------- the evening ----------
def evening(browser, base):
    docs = dict(AREAS, **edition(), **{
        'loops/a': {'title': 'Call the garage', 'status': 'open', 'kind': 'task', 'area': 'home', 'due': ymd(-2), 'weight': 2},
        'loops/b': {'title': 'Sort the receipts', 'status': 'open', 'kind': 'task', 'area': 'home', 'weight': 5},
        'loops/c': {'title': 'Trash out', 'status': 'open', 'kind': 'reminder', 'area': 'home', 'due': ymd(-1)}})
    now = '#todayTop section.now'
    for hour, head in ((20, 'This evening'), (22, 'The day is done')):
        for inside in ((False, True) if hour == 20 else (False,)):
            where = f'at {hour}:00 ' + ('inside Claude' if inside else 'in the app')
            ctx, page, errors = open_main(browser, base, ymd(0), at(hour), inside=inside, extra=docs)
            page.wait_for_selector(now, timeout=10000)
            card = page.locator(now); b = lambda t: card.locator('button', has_text=t)
            check(head in text(page, now) and 'How did today go?' in text(page, now) and b('Mixed').count() == 1 and 'Tomorrow\'s one thing' not in text(page, now), f'{where}, the card asks how the day went, and only that')
            check(b('Close the day').count() == 0, f'{where}, nothing sends him elsewhere for it')
            tap(page, b('Mixed'))
            rated = [o for o in saved(page) if o['p'] == 'checkins/' + ymd(0)]
            check(rated and rated[-1]['d'].get('rating') == 'mixed' and 'Today: Mixed' in text(page, now), f'{where}, one tap answers it, and it is saved')
            picks = [x.strip() for x in card.locator('button.wide').all_inner_texts()]
            check(picks == ['Call the garage', 'Sort the receipts', 'The Landing picks'], f'{where}, then it offers tomorrow\'s one thing ({picks})')
            tap(page, b('Sort the receipts'))
            nx = [o for o in saved(page) if o['p'] == 'meta/next'][-1]['d']
            check((nx['loopId'], nx['forDate']) == ('b', ymd(-1)) and "Tomorrow's one thing: Sort the receipts" in text(page, now) and card.locator('button.wide').count() == 0, f'{where}, the pick is saved for tomorrow and the card is quiet')
            tap(page, card.locator('button[data-act="pickagain"]'))
            check(card.locator('button[aria-pressed="true"]', has_text='Sort the receipts').count() == 1, f'{where}, change brings the choices back, with the pick marked')
            tap(page, b('The Landing picks'))
            nx = [o for o in saved(page) if o['p'] == 'meta/next'][-1]['d']
            check(nx['loopId'] == '' and "Tomorrow's one thing: The Landing picks" in text(page, now), f'{where}, or it is left to The Landing')
            tap(page, card.locator('button[data-act="check"]'))
            check('How did today go?' in text(page, now), f'{where}, and the first answer can change too')
            tap(page, b('Good'))
            page.click('.tab[data-id="checkin"]'); page.wait_for_selector('#ciC', timeout=3000)
            close = page.locator('section', has=page.locator('#ciC'))
            check(close.locator('button[aria-pressed="true"]').all_inner_texts() == ['Good', 'The Landing picks'], f'{where}, Close the day under Check in shows the same answers')
            allowed(page, docs, f'the evening card {where}')
            no_errors(errors, f'on the evening card {where}')
            ctx.close()
    for hour in (9, 15):
        ctx, page, errors = open_main(browser, base, ymd(0), at(hour), inside=False, extra=docs)
        page.wait_for_selector(now, timeout=10000)
        check('How did today go?' not in text(page, now), f'at {hour}:00 it doesn\'t ask yet')
        ctx.close()


# ---------- the quick checks ----------
CHECKS = [{'id': i, 'label': t, 'options': [{'v': 'low', 't': 'Low'}, {'v': 'ok', 't': 'OK'}, {'v': 'good', 't': 'Good'}]} for i, t in (('energy', 'Energy right now'), ('sleep', 'Sleep last night'), ('mood', 'Mood right now'))]


def checks(browser, base):
    docs = dict(AREAS, **edition(), **{'meta/config': {'checkin': CHECKS}})
    asked = lambda page: page.locator('.quick .seg .lab').all_inner_texts()
    said = lambda page: [' '.join(x.split()) for x in page.locator('.quick .chip').all_inner_texts()]
    for inside in (False, True):
        where = 'inside Claude' if inside else 'in the app'
        ctx, page, errors = open_main(browser, base, ymd(0), at(10), inside=inside, extra=docs)
        page.wait_for_selector('.quick', timeout=10000)
        b = lambda t: page.locator('.quick .seg button', has_text=t)
        check(asked(page) == ['Energy right now'] and not said(page) and page.locator('.quick .skip').count() == 0, f'{where}, Today asks one check')
        tap(page, b('Low'))
        check(asked(page) == ['Sleep last night'] and said(page) == ['Energy right now Low'], f'{where}, one tap and the next one is there')
        tap(page, page.locator('.quick .chip'))
        check(asked(page) == ['Energy right now'] and not said(page), f'{where}, a tap on an answer asks it again')
        tap(page, b('OK')); tap(page, b('Good')); tap(page, b('OK'))
        check(not asked(page) and said(page) == ['Energy right now OK', 'Sleep last night Good', 'Mood right now OK'] and page.locator('.quick .skip').count() == 0, f'{where}, when all are answered it is one quiet line')
        page.click('.tab[data-id="checkin"]'); page.wait_for_selector('#ciN', timeout=3000)
        there = page.locator('section', has=page.locator('#ciN')).locator('button[aria-pressed="true"]').all_inner_texts()
        check(there == ['OK', 'Good', 'OK'], f'{where}, Check in shows all of them, with the same answers ({there})')
        allowed(page, docs, f'the quick checks, {where}')
        no_errors(errors, f'on the quick checks {where}')
        ctx.close()
    for keeps in (True, False):
        ctx, page, errors = open_main(browser, base, ymd(0), at(10), inside=False, extra=docs)
        page.wait_for_selector('.quick', timeout=10000)
        tap(page, page.locator('.quick .seg button', has_text='OK'))
        if not keeps: page.evaluate('() => { Storage.prototype.setItem = () => { throw new Error("full"); }; }')
        tap(page, page.locator('.quick .skip'))
        check(not asked(page) and said(page) == ['Energy right now OK'] and not errors, 'Skip the rest ends the questions for today' + ('' if keeps else ', also where the browser keeps nothing'))
        if keeps:
            page.reload(); page.wait_for_selector('.quick', timeout=10000)
            check(not asked(page), 'also after the app is closed and opened again')
            page.evaluate('y => localStorage.setItem("tl.cskip", y)', ymd(1)); page.reload(); page.wait_for_selector('.quick', timeout=10000)
            check(asked(page) == ['Sleep last night'], 'and only for today')
        ctx.close()


# ---------- tonight's bedtime ----------
def nights(start, end, n=14, slept=None, fall=None, awake=0, last=None):
    """n nights alike (start and end in minutes from that morning's midnight), the newest ones changed by last."""
    one = {'rest': 58, 'steps': 8000, 'sleepStart': start, 'sleepEnd': end, 'slept': end - start - awake if slept is None else slept, 'awake': awake, **({'fall': fall} if fall is not None else {})}
    return {'v': 1, 'days': {ymd(i): {'sum': dict(one, **((last or {}).get(i, {})))} for i in range(n)}, 'device': {'name': 'COLMI Ring 2', 'synced': 1765300000000}}


USUAL = "That's your usual, and steady is what helps."
BED = [
    ('a steady 11 PM', nights(-60, 420), 'Lights out by about 11:00 PM. ' + USUAL),
    ('a usual between the quarters', nights(-50, 430), 'Lights out by about 11:00 PM. ' + USUAL),
    ('a usual just after midnight', nights(9, 480), 'Lights out by about midnight. ' + USUAL),
    ('twenty minutes to fall asleep', nights(-40, 440, fall=20), 'Lights out by about 11:00 PM. ' + USUAL),
    ('too late for 7 hours', nights(0, 390), 'Lights out by about 11:15 PM. 45 minutes before your usual, to give you 7 hours.'),
    ('a little too late for 7 hours', nights(-15, 420), 'Lights out by about 11:45 PM. ' + USUAL),
    ('far too late for 7 hours', nights(120, 420), 'Lights out by about 1:15 AM. 45 minutes before your usual, to give you 7 hours.'),
    ('three short nights', nights(-60, 420, last={i: {'slept': 420} for i in range(3)}), 'Lights out by about 10:30 PM. Half an hour before your usual, because the last few nights ran short.'),
    ('one short night', nights(-60, 420, last={0: {'slept': 420}}), 'Lights out by about 11:00 PM. ' + USUAL),
    ('four nights only', nights(-60, 420, n=4), ''),
    ('five nights', nights(-60, 420, n=5), 'Lights out by about 11:00 PM. ' + USUAL),
]


def bedtime(browser, base):
    line = '#todayTop .bedline'
    docs = dict(AREAS, **edition(), **edition(day=1))
    ctx, page, errors = open_main(browser, base, ymd(0), at(20), inside=False, extra=docs)
    page.wait_for_selector('#todayTop section.now', timeout=10000)
    check(text(page, line) == '', 'without the ring nothing is said about bedtime')
    for what, ring, want in BED:
        give(page, ring)
        got = text(page, line)
        check(got == want, f'{what}: {want or "nothing"}' + ('' if got == want else f' (got {got!r})'))
    give(page, nights(-60, 420))
    kept = page.evaluate('() => JSON.stringify(Object.assign({}, localStorage))')
    check('Lights out' not in kept and not saved(page), 'it is saved nowhere and goes out with no tap')
    page.click('#todayTop [data-act="older"]'); page.wait_for_timeout(150)
    check(page.locator(line).count() == 0, 'an earlier day says nothing about tonight')
    no_errors(errors, 'on the bedtime')
    ctx.close()
    for hour, minute, there in ((18, 55, False), (19, 0, True), (23, 25, True), (23, 35, False)):
        ctx, page, errors = open_main(browser, base, ymd(0), at(hour) + datetime.timedelta(minutes=minute), inside=False, extra=docs)
        page.wait_for_selector('#todayTop section.now', timeout=10000)
        give(page, nights(-60, 420))
        check((page.locator(line).count() == 1) == there, f'at {hour}:{minute:02d}, with 11:00 PM the usual, it is ' + ('there' if there else 'not there'))
        ctx.close()
    # inside Claude, from the days the phone sent
    ring = {'ring/' + ymd(i): {'day': ymd(i), 'by': 'ring', 'rest': 58, 'steps': 8000, 'sleep': {'start': -60, 'end': 420, 'asleep': 480, 'deep': 80, 'light': 300, 'rem': 100, 'awake': 0}} for i in range(8)}
    ctx, page, errors = open_main(browser, base, ymd(0), at(20), inside=True, extra=dict(docs, **ring))
    page.wait_for_selector(line, timeout=10000)
    check(text(page, line) == 'Lights out by about 11:00 PM. ' + USUAL and not errors, 'inside Claude it says the same')
    ctx.close()


# ---------- what only a full page shows ----------
def tidy(browser, base):
    back = lambda title, status: {'title': title, 'status': status, 'kind': 'task', 'area': 'home', 'handoff': {'status': 'ready', 'askedAt': '2026-01-01T12:00:00Z', 'doneAt': '2026-01-01T18:00:00Z', 'result': {'summary': 'Here is what I found.'}}}
    long = 'Rain and wind through the afternoon, clearing by midnight. ' * 6
    docs = dict(AREAS, **edition([{'id': 't1', 'time': 'Morning', 'title': 'Water the plants', 'note': 'The ones in the window first, then the big one by the door, and turn it a little. ' * 2, 'area': 'home'},
                                  {'id': 't2', 'title': 'A line with no time and a title long enough to run past its first line', 'area': 'home'}], weather=long),
                **{'loops/open': back('Compare the two quotes', 'open'), 'loops/done': dict(back('Pick a lamp', 'done'), doneAt='2026-01-01T15:00:00Z')})
    box = lambda page, sel: page.evaluate('sel => { const r = document.querySelector(sel).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }', sel)
    for inside in (False, True):
        where = 'inside Claude' if inside else 'in the app'
        ctx, page, errors = open_main(browser, base, ymd(0), at(10), inside=inside, extra=docs)
        page.wait_for_selector('.backrow', timeout=10000)
        row = lambda t: page.locator('.backrow', has_text=t)
        check(row('Pick a lamp').locator('button', has_text='Got it').count() == 1 and row('Compare').locator('button', has_text='Looks good').count() == 1, f'{where}, an answer on a finished task has Got it, and an open one Looks good')
        tap(page, row('Pick a lamp').locator('button', has_text='Got it'))
        check(row('Pick a lamp').count() == 0 and row('Compare').count() == 1, f'{where}, one tap takes it off the top of Today')
        last = saved(page)[-1]
        check(last['p'] == 'loops/done' and last['d']['handoff'].get('status') == 'seen' and 'status' not in last['d'], f'{where}, and it is saved as seen, still done')
        allowed(page, docs, f'Got it, {where}')
        corner = page.evaluate('() => { const s = getComputedStyle(document.querySelector(".weather")); return [parseFloat(s.borderTopLeftRadius), document.querySelector(".weather").getBoundingClientRect().height]; }')
        check(corner[1] > 100 and corner[0] <= 20, f'{where}, a long forecast is a box with small round corners ({corner[0]:.0f} on {corner[1]:.0f} high)')
        card, note, title, edit = box(page, '.tlist.day'), box(page, '.tnote'), box(page, '.ttitle'), box(page, '.tedit')
        check(card[2] - note[2] < 2 or note[2] - note[0] > 300, f'{where}, the words on a line reach the edge of the card ({note[2] - note[0]:.0f} of {card[2] - card[0]:.0f} wide)')
        check(note[1] >= title[3] - 1 and note[0] == title[0], f'{where}, under its title')
        second = page.evaluate('() => { const li = document.querySelectorAll(".tlist.day .trow")[1], t = li.querySelector(".ttitle").getBoundingClientRect(), e = li.querySelector(".tedit").getBoundingClientRect(); return [t.right, e.left]; }')
        check(second[0] <= second[1], f'{where}, and a title beside Edit stays clear of it')
        no_errors(errors, f'on a full page {where}')
        ctx.close()
    for width in (320, 360, 412, 768):
        ctx, page, errors = open_main(browser, base, ymd(0), at(10), inside=False, extra=docs)
        page.set_viewport_size({'width': width, 'height': 915}); page.wait_for_selector('.trow', timeout=10000); page.wait_for_timeout(120)
        over = page.evaluate('() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll("#todayTop *")].filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className)]')
        check(over[0] <= 0 and len(over) == 1, f'nothing on Today sticks out of a screen {width} wide' + ('' if len(over) == 1 else f': {over[1:4]}'))
        ctx.close()


PARTS = {'hand': hand, 'workout': workout, 'evening': evening, 'checks': checks, 'bedtime': bedtime, 'tidy': tidy}


def main():
    wanted = sys.argv[1:] or list(PARTS)
    if any(w not in PARTS for w in wanted): sys.exit('the parts are: ' + ', '.join(PARTS))
    httpd, base = serve()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)
        for w in wanted: PARTS[w](browser, base)
        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
