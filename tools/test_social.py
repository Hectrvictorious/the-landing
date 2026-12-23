#!/usr/bin/env python3
"""Open the Social tab in a real browser, as the phone app and as it runs inside Claude, with made-up people, and check
that it does what it promises: one person a day, picked by how long it has been against their own rhythm, and one
tap to check them off.

Checks who comes up and in what order (birthdays, people seen that day anyway, the morning run's own pick), that the pick
holds still after the first tap, that Not today is taken at its word for three days, that every tap shows at once,
survives a reload and is one the daily run's tool accepts (the version the daily task is pinned to and the one here),
that the page never sends anything itself, that changes to the list are kept, that the page inside Claude moves finished
days into the list and never writes from an old copy, and that six tabs fit the smallest phone.

Needs: pip install playwright cryptography, git with this repository's history, and Chrome or Chromium.
Run: python3 tools/test_social.py"""
import datetime, importlib.util, json, os, pathlib, re, subprocess, sys, tempfile

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
from test_health import FAILS, check, chrome, serve  # noqa: E402
from test_page import ET, open_main  # noqa: E402

# the commit the daily task takes its tool from, as test_taps.py has it
PINNED = re.search(r"^PINNED = '(\w+)'", (ROOT / 'tools' / 'test_taps.py').read_text(encoding='utf-8'), re.M).group(1)
NOW = datetime.datetime.now(ET).date()
WED = NOW + datetime.timedelta(days=(2 - NOW.weekday()) % 7)      # every check happens on this day unless it says another


def day(n=0, base=None):
    """The date n days from the day the checks happen on."""
    return ((base or WED) + datetime.timedelta(days=n)).isoformat()


def who(name, circle, every, ago, how='text', **more):
    return dict({'name': name, 'circle': circle, 'every': every, 'how': how}, **({} if ago is None else {'last': day(-ago)}), **more)


def people():
    """Five made-up people. Robin is furthest along their own rhythm, then Kit, then Lee; Max and Sam aren't due yet."""
    return {'robin': who('Robin Vale', 'friends', 14, 24, order=2, about='Robin was going to pick a day for lunch.', words=['Hi {f}! Is lunch still on?', 'Hey {f}! How was the trip?']),
            'kit': who('Kit Adair', 'family', 30, 40, order=1), 'lee': who('Lee Brandt', 'choir', 30, 30, 'email', order=3),
            'max': who('Max Orton', 'friends', 30, 5, order=4), 'sam': who('Sam Weller', 'choir', 60, 33, order=5)}


def lists(P, **more):
    return dict({'circles': [{'id': 'family', 'name': 'Family'}, {'id': 'friends', 'name': 'Friends'}, {'id': 'choir', 'name': 'Choir', 'day': 0}], 'people': P}, **more)


def open_social(browser, base, social, inside=False, on=None, hour=10, checkins=None, extra=None):
    d = on or WED
    docs = {'checkins/' + k: dict({'date': k}, **v) for k, v in (checkins or {}).items()}
    if social is not None: docs['meta/social'] = social
    docs.update(extra or {})
    ctx, page, errors = open_main(browser, base, d.isoformat(), datetime.datetime.combine(d, datetime.time(hour), ET), inside=inside, view='social', extra=docs)
    page.wait_for_selector('#view-social section', timeout=10000)
    return ctx, page, errors


def text(page, sel):
    return page.evaluate('s => { const e = document.querySelector(s); return e ? e.innerText.replace(/\\s+/g, " ").trim() : ""; }', sel)


def settle(page):
    page.evaluate('() => new Promise(r => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 40))')


def tap(page, act, sel='', **data):
    """Tap the button that does this (and has this id or value), the way a finger would."""
    page.locator((sel + ' ' if sel else '') + f'[data-act="{act}"]' + ''.join(f'[data-{k}="{v}"]' for k, v in data.items())).first.click(timeout=4000)
    settle(page)


def reopen(page):
    """Close the page and open it again five minutes later."""
    page.clock.set_fixed_time(datetime.datetime.fromtimestamp(page.evaluate('() => Date.now()') / 1000 + 300, ET))
    page.reload(); page.wait_for_selector('#view-social section', timeout=10000); settle(page)


def name(page): return text(page, '#view-social .one h2')
def card(page): return text(page, '#view-social .one')
def badge(page): return page.is_visible('#socialCount')
def ops(page): return page.evaluate('() => JSON.parse(localStorage.getItem("tl.ops") || "[]")')


def saved(page, on=None):
    """What the taps left in the day's check-in."""
    out = {}
    for o in ops(page):
        if o['p'] == 'checkins/' + (on or WED).isoformat(): out.update(o['d'])
    return {k: v for k, v in out.items() if k.startswith('so')}


def tool(commit):
    """The daily run's tool, as it is at this commit (or here, without one)."""
    code = subprocess.run(['git', 'show', commit + ':tools/landing_sync.py'], cwd=ROOT, capture_output=True, text=True, check=True).stdout if commit else (ROOT / 'tools' / 'landing_sync.py').read_text(encoding='utf-8')
    f = pathlib.Path(tempfile.mkdtemp()) / 'tool.py'; f.write_text(code, encoding='utf-8')
    spec = importlib.util.spec_from_file_location('tool_' + (commit or 'here'), f); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m


def taken(page, what, docs=()):
    """Every tap made on this page is one the daily run's tool lets in, both the pinned one and the one here."""
    for commit, which in ((PINNED, 'the daily task is pinned to'), (None, 'in this repository')):
        t, have, no = tool(commit), {p: {} for p in docs}, []
        for o in ops(page):
            why = t.check_op({k: o.get(k) for k in ('id', 'ts', 'w', 'p', 'd')}, have); have.setdefault(o['p'], {})
            if why: no.append(f"{o['p']} {list(o.get('d') or {})}: {why}")
        check(not no and ops(page), f'{what}: every tap is taken by the tool {which}' + ('' if not no else ': not ' + '; '.join(no[:3])))


def order_of(browser, base, social, **kw):
    """Who comes up, in order: today's person, then each tap on Show me someone else until it is back at the first."""
    ctx, page, errors = open_social(browser, base, social, **kw)
    seen = [name(page)]
    while page.locator('[data-act="soswap"]').count() and len(seen) < 9:
        tap(page, 'soswap')
        if name(page) == seen[0]: break
        seen.append(name(page))
    ctx.close()
    return seen


def who_comes_up(browser, base):
    P = people()
    got = order_of(browser, base, lists(P))
    check(got == ['Robin Vale', 'Kit Adair', 'Lee Brandt'], f'whoever it has been longest with, for their own rhythm, comes first, and people not due stay out ({", ".join(got)})')

    P = people(); P['max']['birthday'] = day()[5:]
    ctx, page, _ = open_social(browser, base, lists(P))
    check(name(page) == 'Max Orton' and 'It’s Max’s birthday today.' in card(page) and 'Happy birthday, Max!' in card(page), 'a birthday comes before everything, with words for it')
    ctx.close()
    P['max']['birthday'] = day(-2)[5:]
    ctx, page, _ = open_social(browser, base, lists(P))
    check(name(page) == 'Max Orton' and 'birthday was Monday. A late one still counts.' in card(page), 'one that went by two days ago still comes up')
    ctx.close()
    P['max']['last'] = day(-1)
    check(order_of(browser, base, lists(P))[0] == 'Robin Vale', 'but not when they were in touch since')
    P = people(); P['max']['birthday'] = '02-29'
    ctx, page, _ = open_social(browser, base, lists(P), on=datetime.date(2027, 2, 28))
    check(name(page) == 'Max Orton', 'a February 29 birthday comes up on the 28th in an ordinary year')
    ctx.close()

    sunday = WED - datetime.timedelta(days=3)
    ctx, page, _ = open_social(browser, base, lists(people()), on=sunday)
    check(name(page) == 'Lee Brandt' and 'You’ll likely see Lee today anyway.' in card(page) and 'When you see Lee' in card(page) and 'Something to ask' in card(page),
          'on the day a circle is seen anyway, its people come first, to talk to instead of write to')
    ctx.close()

    P = people(); P['robin']['rest'] = day(9); P['kit']['off'] = True
    check(order_of(browser, base, lists(P)) == ['Lee Brandt'], 'someone resting or off the list never comes up')
    P = {k: dict(v, last=day(-1)) for k, v in people().items()}
    ctx, page, _ = open_social(browser, base, lists(P))
    check(name(page) == 'Nobody is waiting on you' and not badge(page) and page.locator('#soM').count() == 0, 'with everyone in touch lately it says so and asks for nothing')
    ctx.close()
    P = people(); P['new'] = who('Ash Quill', 'friends', 30, None, order=9)
    check('Ash Quill' in order_of(browser, base, lists(P)), 'someone nobody has marked yet comes up too')


def the_runs_pick(browser, base):
    plan = {'date': day(), 'id': 'max', 'why': 'Max starts something new tomorrow.', 'firstStep': 'Open the chat with Max.', 'script': 'Good luck tomorrow, {f}!', 'after': 'a walk',
            'steps': [{'id': 's1', 'text': 'Find the photo from June'}, {'id': 's2', 'text': 'Send it with one line'}]}
    ctx, page, errors = open_social(browser, base, lists(people(), plan=plan))
    t = card(page)
    check(name(page) == 'Max Orton' and all(x in t for x in ('Max starts something new tomorrow.', 'Open the chat with Max.', 'Good luck tomorrow, Max!', 'Then: a walk', 'Step by step · 0 of 2')), "the morning run's own pick for today is used, in its words")
    tap(page, 'sostep', val='s2')
    check('Step by step · 1 of 2' in card(page) and saved(page).get('sos_max') == 's2', 'its steps can be ticked')
    tap(page, 'sostep', val='s1'); tap(page, 'sostep', val='s2')
    check('Step by step · 1 of 2' in card(page) and saved(page).get('sos_max') == 's1', 'and unticked')
    tap(page, 'soswap')
    check(name(page) == 'Robin Vale' and 'Good luck tomorrow' not in card(page), 'someone else gets their own words, not the pick\'s')
    taken(page, 'steps', docs=())
    check(not errors, 'no errors' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()
    check(order_of(browser, base, lists(people(), plan=dict(plan, date=day(-1))))[0] == 'Robin Vale', "yesterday's pick is left alone")
    check(order_of(browser, base, lists(people(), plan=plan), checkins={day(-1): {'so_max': 'later'}})[0] == 'Robin Vale', 'and Not today counts for more than the run')


def one_day(browser, base):
    """A whole day of tapping, in the app and inside Claude."""
    for inside in (False, True):
        where = 'inside Claude' if inside else 'in the app'
        ctx, page, errors = open_social(browser, base, lists(people()), inside=inside, extra={'loops/l1': {'title': 'Ask Robin for the recipe', 'status': 'open', 'person': 'robin', 'area': 'home'}})
        check(name(page) == 'Robin Vale' and badge(page), f'{where}, today\'s person is there, and the tab shows a small 1')
        check('It’s been about 3 weeks. Robin was going to pick a day for lunch.' in card(page) and ('Is lunch still on?' in card(page) or 'How was the trip?' in card(page)), f'{where}, with why now and words of their own')
        check('Already on your list: Ask Robin for the recipe' in card(page) and 'Ask Robin for the recipe' in text(page, '#view-social'), f'{where}, a task about them is named, so one message can cover both')
        first = text(page, '.so-say p'); tap(page, 'sowords'); second = text(page, '.so-say p'); tap(page, 'sowords')
        check(first != second and text(page, '.so-say p') == first, f'{where}, Other words changes them and comes around again')

        tap(page, 'solater')
        check('Set down for today' in card(page) and 'comes back around in a few days' in card(page) and not badge(page) and saved(page).get('so_robin') == 'later', f'{where}, Not today sets them down, and the 1 goes away')
        tap(page, 'soundo')
        check('I did it' in card(page) and badge(page) and saved(page).get('so_robin') == '', f'{where}, and they can be picked back up')

        tap(page, 'sodid')
        check(card(page).startswith('In touch today Robin Vale That counts. Robin comes back around in about two weeks.') and not badge(page), f'{where}, I did it lands it')
        check(saved(page).get('so_robin') == 'done' and saved(page).get('sop') == 'robin', f'{where}, and it is saved for the next edition')
        check('You’ve been in touch with Robin.' in text(page, '#view-social') and page.locator('.so-d.tod i.on').count() == 1, f'{where}, the week gets its dot and their name')
        page.fill('#soK-robin', 'Allergic to nuts'); page.press('#soK-robin', 'Enter'); settle(page)
        check('To remember: Allergic to nuts' in card(page) and saved(page).get('son_robin') == 'Allergic to nuts', f'{where}, something to remember is kept')
        page.click('.one [data-act="done"]'); settle(page)
        check(any(o['p'] == 'loops/l1' and o['d'].get('status') == 'done' for o in ops(page)) and page.locator('#soL').count() == 0, f'{where}, the task about them can be finished right there')

        extras = page.locator('#soM').locator('xpath=..').locator('.trow')
        check(extras.count() == 2 and 'Kit Adair' in extras.nth(0).inner_text() and 'Lee Brandt' in extras.nth(1).inner_text(), f'{where}, two more are offered')
        extras.nth(0).locator('.tick').click(); settle(page)
        check(saved(page).get('so_kit') == 'done' and name(page) == 'Robin Vale' and page.locator('#soM').locator('xpath=..').locator('.trow.on').count() == 1, f'{where}, a tick there counts, and today\'s person stays where they were')
        check('You’ve been in touch with Robin and Kit.' in text(page, '#view-social') or 'You’ve been in touch with Kit and Robin.' in text(page, '#view-social'), f'{where}, both are in the week')
        reopen(page)
        check(card(page).startswith('In touch today Robin Vale') and page.locator('#soM').locator('xpath=..').locator('.trow.on').count() == 1, f'{where}, all of it is still there after closing the page')
        tap(page, 'soundo')
        check('I did it' in card(page), f'{where}, and Undo still works')
        if not inside: taken(page, where, docs=('loops/l1',))
        check(not errors, f'{where}, no errors' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()


def days_after(browser, base):
    """Not today is taken at its word, a day's pick holds still, and what was tapped lately counts."""
    for ago, first in ((1, 'Kit Adair'), (2, 'Kit Adair'), (3, 'Robin Vale')):
        got = order_of(browser, base, lists(people()), checkins={day(-ago): {'so_robin': 'later'}})
        check(got[0] == first and ('Robin Vale' in got) == (ago == 3), f'set down {ago} day{"s" if ago > 1 else ""} ago: ' + ('back again' if ago == 3 else 'not asked again yet'))
    got = order_of(browser, base, lists(people()), checkins={day(-6): {'so_robin': 'done'}})
    check(got == ['Kit Adair', 'Lee Brandt'], 'someone ticked last week is in touch, even while the list still says otherwise')
    ctx, page, _ = open_social(browser, base, lists(people(), plan={'date': day(), 'id': 'lee'}), checkins={day(): {'sop': 'kit'}})
    check(name(page) == 'Kit Adair', 'once the day has settled on someone, a later edition doesn\'t change who it is')
    ctx.close()
    ctx, page, _ = open_social(browser, base, lists(people()), checkins={day(): {'energy': 'low'}})
    check('Low-energy day. One line counts.' in card(page), 'on a low-energy day one line counts')
    ctx.close()


def the_list(browser, base):
    P = people(); P['robin2'] = who('Robin Hale', 'choir', 30, 3, order=8)
    ctx, page, errors = open_social(browser, base, lists(P))
    folds = page.locator('.so-h').all_inner_texts()
    check([f.split('\n')[0] for f in folds] == ['Family', 'Friends', 'Choir'] and page.locator('.so-p').count() == 0, 'the list is folded by circle')
    check('Robin Vale, Max' in folds[1] and 'Robin Hale' in folds[2], 'two people with the same first name go by their whole names')
    tap(page, 'soopen', id='friends'); tap(page, 'soperson', id='max')
    check(page.locator('.so-p').count() == 2 and page.locator('.so-b').count() == 1, 'a circle opens, then a person')
    tap(page, 'soevery', id='max', val='7'); tap(page, 'sohow', id='max', val='call')
    row = page.locator('.so-n[data-id="max"]').inner_text()
    check('every week' in row and saved(page).get('soe_max') == 7 and saved(page).get('soh_max') == 'call' and page.locator('.so-b .chip[aria-pressed="true"]').all_inner_texts() == ['Every week', 'Call'], 'how often and how can be changed')
    tap(page, 'sopick', '.so-b', id='max')
    check(name(page) == 'Max Orton' and 'tap call' in card(page) and 'Something to ask' in card(page), 'anyone can be today\'s person, and a call gets something to ask')
    page.fill('#soP-max', 'The new boat'); tap(page, 'sonote', '.so-b', id='max'); tap(page, 'sonoteopen', '.so-b')
    check(page.input_value('#soP-max') == 'The new boat', 'a note can be changed later')
    page.fill('#soP-max', ''); tap(page, 'sonote', '.so-b', id='max')
    check('To remember' not in text(page, '.so-b') and saved(page).get('son_max') == '', 'or cleared')

    tap(page, 'sorest', id='max')
    check(name(page) == 'Robin Vale' and 'Resting until' in text(page, '#view-social') and saved(page).get('sor_max') == day(30), 'resting for a month takes them out of the way')
    tap(page, 'soback', id='max'); tap(page, 'sooff', id='max')
    check('Off the list' in text(page, '#view-social') and saved(page).get('sox_max') == 'yes', 'off the list is only set aside')
    tap(page, 'soback', id='max')
    check('Set aside' not in text(page, '#view-social') and saved(page).get('sox_max') == '', 'and can be brought back')

    tap(page, 'soaddopen'); page.fill('#soName', 'Jo <b>Finch</b>'); tap(page, 'soaddset', id='c:choir'); tap(page, 'soaddset', id='e:14'); tap(page, 'soaddset', id='h:email')
    check(page.input_value('#soName') == 'Jo <b>Finch</b>', 'choosing doesn\'t lose the name being typed')
    page.press('#soName', 'Enter'); settle(page)
    added = [json.loads(v) for k, v in saved(page).items() if k.startswith('soa_')]
    check(added == [{'n': 'Jo <b>Finch</b>', 'c': 'choir', 'e': 14, 'h': 'email'}] and 'Jo <b>Finch</b>' in text(page, '#view-social') and page.locator('.so-n b b').count() == 0, 'someone can be added, and a name is only ever a name')
    new = page.locator('.so-n', has_text='Finch').get_attribute('data-id')
    tap(page, 'sotick', id=new)
    check(saved(page).get('so_' + new) == 'done' and all(len(k) <= 40 for k in saved(page)), 'and ticked right away')
    reopen(page); tap(page, 'soopen', id='choir')
    check('In touch today · every two weeks' in page.locator('.so-n', has_text='Finch').inner_text().replace('\n', ' '), 'and is still there after closing the page')
    tap(page, 'soaddopen'); page.press('#soName', 'Enter'); settle(page)
    check('Write a name first.' in text(page, '#toastHost'), 'an empty name is asked for')
    taken(page, 'changes to the list')
    check(not errors, 'no errors on the list' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()

    ctx, page, errors = open_social(browser, base, None)
    check('Your list hasn’t reached this phone yet.' in text(page, '#view-social') and not badge(page), 'before the list has arrived, the app says so')
    tap(page, 'soaddopen'); page.fill('#soName', 'Wren'); tap(page, 'soadd')
    check('Wren' in text(page, '#view-social .so-c'), 'and it can be started with one name')
    check(not errors, 'no errors without a list' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()


def never_sends(browser, base):
    """The page offers words. Copy puts them on the clipboard, Start a message opens the phone's own share list, and that is all."""
    ctx, page, _ = open_social(browser, base, lists(people()))
    check(page.locator('#view-social a').count() == 0 and page.locator('[data-act="soshare"]').count() == 0, 'no links out of the tab, and no Start a message where the browser can\'t share')
    page.evaluate('() => { window.__copied = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async t => { window.__copied.push(t); } } }); }')
    said = text(page, '.so-say p'); tap(page, 'socopy')
    check(page.evaluate('() => window.__copied') == [said] and 'send it yourself' in text(page, '#toastHost') and 'so_robin' not in saved(page), 'Copy only copies the words, and doesn\'t say it was sent')
    page.evaluate('() => { window.__shared = []; navigator.share = async d => { window.__shared.push(d); }; }'); tap(page, 'sowords')
    said = text(page, '.so-say p'); tap(page, 'soshare')
    check(page.evaluate('() => window.__shared') == [{'text': said}] and 'so_robin' not in saved(page) and 'I did it' in card(page), 'Start a message hands the words to the phone, nobody\'s name or number, and waits for the tap on I did it')
    page.evaluate('() => { window.__copied.length = 0; navigator.share = async () => { const e = new Error("x"); e.name = "NotAllowedError"; throw e; }; }'); tap(page, 'soshare')
    check(page.evaluate('() => window.__copied') == [said], 'if sharing isn\'t allowed, the words are copied instead')
    ctx.close()


def social_writes(page): return [o for o in ops(page) if o['p'] == 'meta/social']


def finished_days(browser, base):
    """Inside Claude the page moves finished days into the list; the phone never writes the list."""
    taps = {day(-1): {'so_lee': 'done'}, day(-2): {'so_kit': 'done', 'son_kit': 'Moved to Bath'}, day(-3): {'so_robin': 'later', 'soe_max': 90, 'soa_wren-1a2b': json.dumps({'n': 'Wren', 'c': 'choir', 'e': 14, 'h': 'text'})},
            day(-20): {'so_wren-1a2b': 'done', 'so_kit': 'done'}, day(-40): {'so_sam': 'done', 'sox_max': 'yes'}}
    P = people(); P['max']['on'] = day(-10); P['robin']['note'] = 'Left as it is'
    ctx, page, errors = open_social(browser, base, lists(P), inside=True, checkins=taps)
    page.wait_for_timeout(1900)
    w = social_writes(page); got = w[0]['d']['people'] if w else {}
    check(len(w) == 1 and w[0]['w'] == 'upd' and set(w[0]['d']) == {'people', 'updatedAt', 'by'}, 'inside Claude, finished days are written into the list, once, and nothing else in it is touched')
    check(got.get('kit') == {'last': day(-2), 'note': 'Moved to Bath', 'noteOn': day(-2)}, f'the newest tick and a note ({got.get("kit")})')
    check(got.get('max') == {'every': 90, 'on': day(-3)}, f'a change since the line was last set, and not one from before ({got.get("max")})')
    check(got.get('wren-1a2b') == {'name': 'Wren', 'circle': 'choir', 'every': 14, 'how': 'text', 'last': day(-20), 'on': day(-3)}, f'someone Josh added ({got.get("wren-1a2b")})')
    check(set(got) == {'kit', 'max', 'wren-1a2b'}, f"not yesterday's taps, which may still change, and nobody without news ({sorted(got)})")
    tap(page, 'sotick', '#view-social', id=page.locator('#soM ~ ul .tick').first.get_attribute('data-id')); page.wait_for_timeout(1900)
    reopen(page); page.wait_for_timeout(1900)
    check(len(social_writes(page)) == 1, 'doing it again writes nothing, nor does a tap today')
    check(not errors, 'no errors' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()
    ctx, page, _ = open_social(browser, base, lists(people()), checkins=taps); page.wait_for_timeout(1900)
    check(not social_writes(page), 'the phone app never writes the list')
    ctx.close()
    ctx, page, _ = open_social(browser, base, None, inside=True, checkins={day(-3): taps[day(-3)]}); page.wait_for_timeout(1900)
    w = social_writes(page)
    check(len(w) == 1 and w[0]['w'] == 'set' and list(w[0]['d']['people']) == ['wren-1a2b'], 'with no list yet, someone Josh added starts it')
    ctx.close()


# Inside Claude a listener may first hand over the copy the browser kept from an earlier visit. This plays that: an old
# list first (Robin last met a year ago, nobody else), the real one two seconds later.
OLD_COPY = '''(() => { let real; const old = { people: { robin: { name: "Robin Vale", circle: "friends", every: 14, last: "2020-01-01" } } };
  Object.defineProperty(window, "claude", { configurable: true, get: () => real, set: v => { real = Object.assign({}, v, { use: async n => {
    const db = await v.use(n); if (n !== "db") return db;
    return Object.assign({}, db, { doc: p => { const d = db.doc(p); return p !== "meta/social" ? d : Object.assign({}, d, { onSnapshot: (next, err) => {
      setTimeout(() => next({ id: "social", exists: true, data: () => old, metadata: { fromCache: true, hasPendingWrites: false } }), 0);
      setTimeout(() => d.onSnapshot(next, err), 2500); return () => {}; } }); } }); } }); } }); })();'''


def never_from_an_old_copy(browser, base):
    ctx, page, _ = open_social(browser, base, lists(people()), inside=True, checkins={day(-3): {'so_robin': 'done'}})
    ctx.add_init_script(OLD_COPY); page.evaluate('() => localStorage.setItem("tl.ops", "[]")')
    page.reload(); page.wait_for_timeout(2000)
    check(page.locator('#view-social section').count() == 0 and not social_writes(page), 'inside Claude, an old copy of the list is neither shown nor written from')
    page.wait_for_selector('#view-social section', timeout=10000); page.wait_for_timeout(1900)
    w = social_writes(page)
    check(name(page) == 'Kit Adair' and len(w) == 1 and w[0]['d']['people'] == {'robin': {'last': day(-3)}}, 'and the real one is, once it is here')
    ctx.close()


def six_tabs(browser, base):
    """Six tabs fit, from the smallest phone to a tablet, and nothing in the view sticks out."""
    P = people(); P['robin']['name'] = 'Robin Featherstonehaugh-Cholmondeley'; P['robin']['words'] = ['A' * 90 + ' https://example.com/' + 'b' * 80]
    for width in (320, 360, 412, 768):
        ctx, page, _ = open_social(browser, base, lists(P)); page.set_viewport_size({'width': width, 'height': 800})
        for f in ('family', 'friends', 'choir'): tap(page, 'soopen', id=f)
        tap(page, 'soperson', id='robin'); tap(page, 'soaddopen')
        page.evaluate('() => document.querySelectorAll(".tab .count").forEach(c => { c.hidden = false; c.textContent = c.textContent || "9+"; })')
        bad = page.evaluate('''() => { const w = document.documentElement.clientWidth, out = [];
            document.querySelectorAll("#view-social *, .tabs *").forEach(e => { const r = e.getBoundingClientRect(); if (r.width && (r.right > w + 0.5 || r.left < -0.5)) out.push(e.tagName + "." + (e.className.baseVal ?? e.className)); });
            const tabs = [...document.querySelectorAll(".tab")];
            tabs.forEach((t, i) => { const g = document.createRange(); g.selectNodeContents(t); const r = [...t.childNodes].filter(n => n.nodeType === 3).map(n => { g.selectNode(n); return g.getBoundingClientRect(); })[0], b = t.getBoundingClientRect();
                if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.height > 24) out.push("label " + t.dataset.id); });
            return [tabs.length, out.slice(0, 5)]; }''')
        check(bad == [6, []], f'six tabs and the whole view fit a screen {width} wide' + ('' if bad == [6, []] else f': {bad}'))
        ctx.close()


def main():
    httpd, base = serve()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)
        for part in (who_comes_up, the_runs_pick, one_day, days_after, the_list, never_sends, finished_days, never_from_an_old_copy, six_tabs): part(browser, base)
        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
