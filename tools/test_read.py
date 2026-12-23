#!/usr/bin/env python3
"""Open the main page in a real browser with a made-up ring history and check the morning read: the one plain word for
the shape last night left the owner in (Well rested, Ready, Pace yourself, Take it easy) and the line that says why. It
stands at the top of the Health card, and on Today until noon.

Checks what each number counts for, alone and together (a short night, short nights lately, resting heart rate, HRV, a
big day on foot), that taps under Check in and what Health found worth a look come first, that nothing is said without
a night and a usual to hold it against, when Today shows it and where a tap on it goes, that it is saved nowhere, and
that the page inside Claude says the same from the days the phone sent.

Needs: pip install playwright, and Chrome or Chromium. Run: python3 tools/test_read.py"""
import datetime, json, os, sys

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check, chrome, serve  # noqa: E402
from test_page import ET, at, open_main  # noqa: E402

USUAL = {'rest': 58, 'low': 52, 'high': 130, 'steps': 8000, 'meters': 6000, 'slept': 420, 'hrv': 45}   # every ordinary day here
NEAR = 'Last night was near your usual.'
BUSY = {1: {'steps': 14000}}                                                                         # yesterday, a lot of steps
CHECKS = [{'id': 'sleep', 'label': "Last night's sleep", 'options': [{'v': 'rough', 't': 'Rough'}, {'v': 'ok', 't': 'OK'}]},
          {'id': 'body', 'label': 'Body right now', 'options': [{'v': 'ok', 't': 'OK'}, {'v': 'off', 't': 'A bit off'}, {'v': 'sick', 't': 'Sick'}]}]


def ymd(i):
    """The date i days ago, on the owner's clock."""
    return (datetime.datetime.now(ET).date() - datetime.timedelta(days=i)).isoformat()


def history(changes=None, nights=17, look=None):
    """The ring's days as Health keeps them on the phone: the usual, but for what changes gives (days ago -> numbers)."""
    days = {ymd(i): {'sum': dict(USUAL, **(changes or {}).get(i, {}))} for i in range(nights)}
    return dict({'v': 1, 'days': days, 'device': {'name': 'COLMI Ring 2', 'synced': 1765300000000}}, **({'look': look} if look else {}))


def give(page, ring):
    """Hand the page a ring history the way Health does: saved on the phone, then told."""
    page.evaluate('''async ring => { localStorage.setItem("tl.ring", JSON.stringify(ring)); window.postMessage({ type: "landing-health-saved" }, location.origin);
        await new Promise(r => setTimeout(r, 80)); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }''', ring)


def read(page, sel='#ciRg + .card .hw-read'):
    """The word and the line under it, or None."""
    return page.evaluate('''sel => { const e = document.querySelector(sel); if (!e) return null; const b = e.querySelector("b"); return [b.textContent, b.nextElementSibling.textContent]; }''', sel)


def text_of(page, sel):
    return page.evaluate('sel => { const e = document.querySelector(sel); return e ? e.textContent : ""; }', sel)


# what the ring says -> the word, and why
SAYS = [
    ('an ordinary night', {}, 'Ready', NEAR),
    ('an ordinary night after a big day', BUSY, 'Ready', NEAR[:-1] + ', even after a lot of steps yesterday.'),
    ('a night 35 minutes short', {0: {'slept': 385}}, 'Ready', 'Near your usual, apart from a little less sleep (6 h 25 m).'),
    ('a night an hour short', {0: {'slept': 360}}, 'Ready', 'Near your usual, apart from less sleep (6 h 00 m).'),
    ('a night an hour short after a big day', {0: {'slept': 360}, **BUSY}, 'Pace yourself', 'Less sleep (6 h 00 m) than usual, after a lot of steps yesterday.'),
    ('a night two hours short', {0: {'slept': 300}}, 'Pace yourself', 'Less sleep (5 h 00 m) than usual.'),
    ('two short nights, then an ordinary one', {1: {'slept': 340}, 2: {'slept': 340}}, 'Ready', 'Near your usual, apart from short nights lately.'),
    ('three nights an hour short', {i: {'slept': 360} for i in range(3)}, 'Pace yourself', 'Less sleep (6 h 00 m) than usual.'),
    ('resting heart rate 3 beats up', {0: {'rest': 61}}, 'Ready', 'Near your usual, apart from a slightly higher resting heart rate.'),
    ('resting heart rate 5 beats up', {0: {'rest': 63}}, 'Pace yourself', 'A higher resting heart rate than usual.'),
    ('HRV 16% down', {0: {'hrv': 38}}, 'Ready', 'Near your usual, apart from a lower HRV.'),
    ('HRV 20% down', {0: {'hrv': 36}}, 'Pace yourself', 'A lower HRV than usual.'),
    ('a short night and a resting heart rate a little up', {0: {'slept': 360, 'rest': 61}}, 'Pace yourself', 'Less sleep (6 h 00 m) and a slightly higher resting heart rate than usual.'),
    ('resting heart rate up after short nights', {0: {'rest': 61}, 1: {'slept': 340}, 2: {'slept': 340}}, 'Pace yourself', 'A slightly higher resting heart rate than usual, and short nights lately.'),
    ('two hours short and resting heart rate 5 up', {0: {'slept': 300, 'rest': 63}}, 'Take it easy', 'Less sleep (5 h 00 m) and a higher resting heart rate than usual.'),
    ('everything off at once', {0: {'slept': 270, 'rest': 66, 'hrv': 34}, **BUSY}, 'Take it easy', 'Less sleep (4 h 30 m), a higher resting heart rate and a lower HRV than usual, after a lot of steps yesterday.'),
    ('a long night and a lower resting heart rate', {0: {'slept': 470, 'rest': 54}}, 'Well rested', 'More sleep (7 h 50 m) and a lower resting heart rate than usual.'),
    ('an ordinary night with a higher HRV', {0: {'hrv': 53}}, 'Well rested', 'A higher HRV than usual.'),
    ('a slightly short night with a lower resting heart rate', {0: {'slept': 410, 'rest': 54}}, 'Ready', 'Sleep near your usual, with a lower resting heart rate.'),
    ('a long night while resting heart rate has run high', {0: {'slept': 470, 'rest': 59}, 1: {'rest': 64}, 2: {'rest': 64}}, 'Ready', 'Near your usual, apart from a higher resting heart rate lately.'),
    ('a night with no HRV', {0: {'hrv': None}}, 'Ready', NEAR),
    ('a night with no resting heart rate', {0: {'rest': None}}, 'Ready', NEAR),
]


def the_word(browser, base):
    """In the app: what each night comes to, the owner's taps, Health's own findings, and when there is nothing to say."""
    ctx, page, errors = open_main(browser, base, ymd(0), at(9), inside=False, view='checkin', extra={'meta/config': {'checkin': CHECKS}})
    page.wait_for_selector('#ciRg', timeout=10000)
    check(read(page) is None, 'with no ring history there is no read')
    for what, changes, word, why in SAYS:
        give(page, history(changes))
        got = read(page)
        check(got == [word, why], f'{what}: {word}' + ('' if got == [word, why] else f' (wanted {why!r}, got {got})'))

    # what stands under it on the card must not blur it
    give(page, history({0: {'rest': 63}}))
    check(text_of(page, '.hw-head') == '', 'a night that was off speaks without "a steady stretch" under it')
    give(page, history())
    check(text_of(page, '.hw-head').startswith('A steady stretch'), 'an ordinary one keeps it')
    give(page, history({0: {'slept': 330, 'rest': 63}, 1: {'slept': 540}, 2: {'slept': 540}}))
    check(text_of(page, '.hw-head') == 'Lately: more sleep than usual.' and text_of(page, '.hw-idea') == '' and read(page)[0] == 'Pace yourself', 'and "Nice. Keep it going." never follows Pace yourself')

    # nothing to go by
    for what, ring in (('no night from the ring yet', history({0: {'slept': None}})), ('nothing but sleep last night', history({0: {'rest': None, 'hrv': None}})),
                       ('a ring still learning the usual', history(nights=7))):
        give(page, ring)
        check(read(page) is None, f'{what}: no read')
    give(page, history(nights=8))
    check(read(page) == ['Ready', NEAR], 'with five nights before the last three, the read begins')

    # what Health found worth a look about last night
    look = {'day': ymd(0), 'h': 'Worth a look', 'items': ['Your skin ran 1.1 °F warmer than your usual overnight.'], 'note': '', 'warn': ''}
    found = 'Health found something worth a look about last night.'
    for what, l, want in (('one thing worth a look', look, ['Pace yourself', found]),
                          ('two together', dict(look, items=look['items'] * 2), ['Take it easy', found]),
                          ('low blood oxygen alone', dict(look, items=['Blood oxygen dipped under 90% in one hour last night.'], warn='About blood oxygen.'), ['Pace yourself', found]),
                          ('one thing and low blood oxygen', dict(look, items=look['items'] * 2, warn='About blood oxygen.'), ['Pace yourself', found]),
                          ('something from the night before', dict(look, day=ymd(1)), ['Ready', NEAR])):
        give(page, history(look=l))
        check(read(page) == want, f'Health found {what}: {want[0]}' + ('' if read(page) == want else f' (got {read(page)})'))
    give(page, history({0: {'slept': 300, 'rest': 63}}, look=look))
    check(read(page)[0] == 'Take it easy' and 'Less sleep' in read(page)[1], "and it never lifts a word that is already lower")

    # the owner's own taps, on the real buttons
    def tap(label, answer):
        page.locator('#view-checkin .seg', has_text=label).locator('button', has_text=answer).first.click()
        page.wait_for_timeout(120)
    off = 'The ring saw nothing off.'
    give(page, history({0: {'slept': 470}}))
    check(read(page) == ['Well rested', 'More sleep (7 h 50 m) than usual.'], 'before any tap, the ring speaks')
    tap("Last night's sleep", 'Rough')
    check(read(page) == ['Ready', 'You said your sleep was rough. ' + off], f'a night called rough is never Well rested ({read(page)})')
    tap('Body right now', 'A bit off')
    check(read(page) == ['Pace yourself', 'You said you feel a bit off. ' + off], f'a tap on A bit off: Pace yourself ({read(page)})')
    give(page, history({0: {'rest': 61}}))
    check(read(page) == ['Pace yourself', 'You said you feel a bit off. A slightly higher resting heart rate than usual.'], f'with what the ring saw ({read(page)})')
    tap('Body right now', 'Sick')
    check(read(page) == ['Take it easy', 'You said you feel sick. A slightly higher resting heart rate than usual.'], f'a tap on Sick: Take it easy ({read(page)})')
    kept = page.evaluate('() => JSON.stringify(Object.assign({}, localStorage))')
    check(not any(w in kept for w in ('Take it easy', 'Pace yourself', 'You said you feel')), 'the read itself is saved nowhere and goes out with no tap')
    check(not errors, 'no errors in the app' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()


def on_today(browser, base):
    """On Today it shows in the morning only, comes by itself once Health has saved, and opens the card."""
    strip = '#todayTop .mread'
    older = {'days/' + ymd(1): {'date': ymd(1), 'long': 'Yesterday', 'edition': 'Morning edition', 'nameTheDay': 'The day before.', 'today': [], 'areas': {}}}
    ctx, page, errors = open_main(browser, base, ymd(0), at(9), inside=False, extra=older)
    page.wait_for_selector('#todayTop section.now', timeout=10000)
    check(read(page, strip) is None, 'before the ring is read, Today says nothing about it')
    give(page, history({0: {'rest': 63}}))
    check(read(page, strip) == ['Pace yourself', 'A higher resting heart rate than usual.'], f'once Health has read the ring, it is on Today ({read(page, strip)})')
    check(page.evaluate('() => document.querySelector("#todayTop section.now").nextElementSibling.classList.contains("mread")'), 'right under the hour')
    check(page.locator(strip + ' .ico svg').count() == 1, 'with its icon')
    page.click('#todayTop [data-act="older"]')
    page.wait_for_function('() => /The day before/.test(document.getElementById("todayTop").textContent)', timeout=3000)
    check(page.locator(strip).count() == 0, "an earlier day's edition doesn't carry this morning's read")
    page.click('#todayTop [data-act="newer"]')
    page.wait_for_selector(strip, timeout=3000)
    page.click(strip)
    page.wait_for_selector('#ciRg', timeout=3000)
    check(page.is_visible('#view-checkin .hw-read') and page.evaluate('() => window.scrollY') == 0 and read(page) == ['Pace yourself', 'A higher resting heart rate than usual.'], 'a tap opens the Health card, which says the same')
    check(not errors, 'no errors on Today' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()

    for hour, newest, today, card, what in ((4, 0, False, False, 'at 4 AM the night is not over: no read'), (7, 1, True, True, "before today's edition is in, the read is there already"),
                                            (13, 0, False, True, 'after noon it leaves Today and stays on the card')):
        ctx, page, errors = open_main(browser, base, ymd(newest), at(hour), inside=False)
        page.wait_for_selector('#todayTop .edition', timeout=10000)
        give(page, history())
        here = page.locator(strip).count() == 1
        page.click('.tab[data-id="checkin"]')
        page.wait_for_selector('#ciRg', timeout=3000)
        check((here, read(page) is not None) == (today, card), what)
        ctx.close()


def inside_claude(browser, base):
    """The page in Claude works the same word out of the days the phone sent."""
    for changes, want in (({}, ['Ready', NEAR]), ({0: {'slept': 300, 'rest': 63, 'hrv': 34}, **BUSY}, ['Take it easy', 'Less sleep (5 h 00 m), a higher resting heart rate and a lower HRV than usual, after a lot of steps yesterday.'])):
        docs = {}
        for i in range(17):
            s = dict(USUAL, **changes.get(i, {}))
            docs['ring/' + ymd(i)] = {'day': ymd(i), 'by': 'ring', 'rest': s['rest'], 'low': s['low'], 'high': s['high'], 'steps': s['steps'], 'meters': s['meters'],
                                      'sleep': {'start': -60, 'end': s['slept'] - 50, 'asleep': s['slept'], 'deep': 80, 'light': s['slept'] - 160, 'rem': 80, 'awake': 10},
                                      'hrv': [[60, s['hrv']], [180, s['hrv']], [840, 90]]}        # the afternoon's reading isn't the night's
        ctx, page, errors = open_main(browser, base, ymd(0), at(9), inside=True, extra=docs)
        page.wait_for_selector('#todayTop .mread', timeout=10000)
        check(read(page, '#todayTop .mread') == want, f'inside Claude, on Today: {want[0]}' + ('' if read(page, '#todayTop .mread') == want else f' (got {read(page, "#todayTop .mread")})'))
        page.click('#todayTop .mread')
        page.wait_for_selector('#ciRg', timeout=3000)
        check(read(page) == want and not errors, 'and the same on the card' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()


def main():
    httpd, base = serve()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)
        the_word(browser, base)
        on_today(browser, base)
        inside_claude(browser, base)
        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
