#!/usr/bin/env python3
"""Open the main page in a real browser, as the phone app and as it runs inside Claude, and check what it says when
the newest edition isn't today's, that Check in always has a Health card, that every button's action has a name of
its own, and that the habit's Done today and Not today are saved.

The app is the main way in: full screen, current by 9 each morning. Before 9, yesterday's edition is simply early.
After 9, or when the newest is older than yesterday's, the morning run has missed, and both the app and the page in
Claude say so plainly; the app offers Check now. Neither ever sends the phone off to the page in Claude.

Needs: pip install playwright, and Chrome or Chromium. Run: python3 tools/test_page.py"""
import base64, datetime, json, os, re, sys
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check, chrome, serve  # noqa: E402

ET = ZoneInfo('America/New_York')


def at(hour):
    """Today at this hour on the owner's clock (Eastern)."""
    now = datetime.datetime.now(ET)
    return now.replace(hour=hour, minute=0, second=0, microsecond=0)


def open_main(browser, base, newest, when, inside, view='today', extra=None):
    key = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    d = datetime.date.fromisoformat(newest)
    docs = {'days/' + newest: {'date': newest, 'long': d.strftime('%A, %B ') + str(d.day), 'edition': 'Morning edition', 'nameTheDay': 'A test day.', 'today': [], 'areas': {}},
            'meta/config': {}}
    docs.update(extra or {})
    edition = {'sid': 'S1', 'asOf': when.astimezone(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'), 'folded': [], 'docs': docs}
    seed = ('window.__LANDING_TEST__ = { noSW: true, relay: "http://127.0.0.1:9/", archive: "data/none.json", edition: "http://127.0.0.1:9/e.json" };'
            'localStorage.setItem("tl.key", JSON.stringify(' + json.dumps(key) + '));'
            'localStorage.setItem("tl.base", JSON.stringify(' + json.dumps(edition) + '));')
    ctx = browser.new_context(viewport={'width': 412, 'height': 915})
    ctx.add_init_script(seed + ('Object.defineProperty(window, "LandingApp", { configurable: true, get() { return undefined; }, set(v) {} });' if inside else ''))
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.clock.set_fixed_time(when)
    page.goto(base + 'index.html' + ('#' + view if view != 'today' else ''))
    return ctx, page, errors


def notice_text(page):
    try: page.wait_for_selector('#todayTop .edition', timeout=10000)
    except Exception: return ''
    return page.inner_text('#todayTop')


def tap_names():
    """Every button names what it does (data-act), and the page's ACT table holds one function per name. A name written
    twice in that table keeps only the second, with no error anywhere: from December 10, 2026 the Health card's day tap
    was also called "hday", the name of the habit's Done today and Not today, and those buttons quietly did nothing."""
    src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'page.js'), encoding='utf-8').read()
    m = re.search(r'\n  const ACT = \{\n(.*?)\n  \};\n', src, re.S)
    check(m is not None, "the page's table of tap actions is where this test looks for it")
    if not m: return
    names = re.findall(r'^    (?:async )?([A-Za-z_$][\w$]*)\s*(?:\(|:)', m.group(1), re.M)
    twice = sorted({n for n in names if names.count(n) > 1})
    check(len(names) > 50 and not twice, 'every tap action has a name of its own' + (': named twice: ' + ', '.join(twice) if twice else ''))
    missing = sorted(set(re.findall(r'data-act="([a-z0-9_]+)"', src)) - set(names))
    check(not missing, 'every button names an action that exists' + (': missing ' + ', '.join(missing) if missing else ''))


def saved_days(page):
    """What this device saved for the habit: the days its taps set, in order."""
    ops = page.evaluate('() => JSON.parse(localStorage.getItem("tl.ops") || "[]")')
    return [o['d']['days'] for o in ops if o.get('p') == 'habits/h1' and isinstance(o.get('d'), dict) and isinstance(o['d'].get('days'), dict)]


def habit_taps(browser, base, today):
    """The habit card's Done today, Not today and yesterday's Yes are saved and shown, in the app and inside Claude."""
    start = (today - datetime.timedelta(days=5)).isoformat()
    habit = {'habits/h1': {'title': 'Stretch', 'anchor': 'I pour my coffee', 'tiny': 'stretch for one minute', 'status': 'building', 'startedOn': start, 'days': {}}}

    def tap(loc):
        try: loc.first.click(timeout=3000); return True
        except Exception: return False

    def waits(page, sel):
        try: page.wait_for_selector(sel, timeout=3000); return True
        except Exception: return False

    def shows(page, pattern, present=True):
        js = '([p, want]) => new RegExp(p).test((document.querySelector("section.habit") || {}).textContent || "") === want'
        try: page.wait_for_function(js, arg=[pattern, present], timeout=3000); return True
        except Exception: return False

    for inside in (False, True):
        where = 'inside Claude' if inside else 'in the app'
        ctx, page, errors = open_main(browser, base, today.isoformat(), at(10), inside=inside, extra=habit)
        card = page.locator('section.habit')
        try: page.wait_for_selector('section.habit button[data-val="yes"]', timeout=10000)
        except Exception: pass
        done = card.locator('button', has_text='Done today')
        day = (done.first.get_attribute('data-day') if done.count() else '') or today.isoformat()
        y = (datetime.date.fromisoformat(day) - datetime.timedelta(days=1)).isoformat()
        ok = tap(done) and shows(page, r'Done today\.') and card.locator('button', has_text='Not today').count() == 0
        check(ok, f'{where}, Done today marks the habit done')
        check(any(d.get(day) == 'yes' for d in saved_days(page)), f'{where}, and the tap is saved for the next edition')
        if ok:
            ok = tap(card.locator('button', has_text='undo')) and waits(page, 'section.habit button[data-val="no"][data-day="' + day + '"]')
            check(ok, f'{where}, undo brings Done today and Not today back')
            ok = tap(card.locator('button[data-day="' + day + '"]', has_text='Not today')) and shows(page, r'Not today\. One missed day')
            check(ok and saved_days(page)[-1:] == [{day: 'no'}], f'{where}, Not today is shown and saved')
            ok = tap(card.locator('button[data-day="' + y + '"]', has_text='Yes, did it')) and shows(page, r'And yesterday\?', present=False)
            check(ok and saved_days(page)[-1:] == [{y: 'yes'}], f'{where}, yesterday\'s Yes is shown and saved')
        check(not errors, f'no errors on the habit card {where}' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()


def main():
    tap_names()
    httpd, base = serve()
    today = datetime.datetime.now(ET).date()
    yday = (today - datetime.timedelta(days=1)).isoformat()
    older = (today - datetime.timedelta(days=2)).isoformat()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)

        # The phone app with yesterday's copy before 9: simply early, and Check now is there.
        ctx, page, errors = open_main(browser, base, yday, at(7), inside=False)
        text = notice_text(page)
        check("Today's comes before 9 in the morning." in text and "hasn't reached" not in text, 'in the app before 9, yesterday\'s edition is just early')
        check(page.locator('#todayTop button', has_text='Check now').count() == 1, 'and Check now looks again')
        ctx.close()

        # The phone app after 9 with yesterday's copy, and before 9 with an older one: said plainly, in red.
        for hour, newest, what in ((10, yday, 'after 9'), (7, older, 'before 9 with a copy from two days ago')):
            ctx, page, errors = open_main(browser, base, newest, at(hour), inside=False)
            text = notice_text(page)
            check("Today's edition hasn't reached this phone yet." in text, f'in the app {what}, a missing edition is said plainly')
            check(page.locator('#todayTop .notice.bad').count() == 1, 'and it stands out')
            check(page.locator('a[href*="claude.ai"]').count() == 0, 'the app never sends the phone to the page in Claude')
            check(not errors, 'no errors in the app' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()

        # Inside Claude, yesterday's edition before 9 AM: simply early.
        ctx, page, errors = open_main(browser, base, yday, at(7), inside=True)
        text = notice_text(page)
        check("Today's comes before 9 in the morning." in text and "hasn't been written" not in text, 'inside Claude before 9, an old edition is just early')
        ctx.close()

        # Inside Claude, yesterday's edition after 9 AM: the morning run missed, said plainly.
        ctx, page, errors = open_main(browser, base, yday, at(10), inside=True)
        text = notice_text(page)
        check("Today's edition hasn't been written yet." in text, 'inside Claude after 9, a missing edition is said plainly')
        check(page.locator('#todayTop .notice.bad').count() == 1, 'and it stands out')
        check(page.locator('#todayTop button', has_text='Check now').count() == 0, 'inside Claude there is nothing to check')
        check(not errors, 'no errors inside Claude' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # Today's edition: no notice at all.
        ctx, page, errors = open_main(browser, base, today.isoformat(), at(10), inside=True)
        text = notice_text(page)
        check("hasn't been written" not in text and 'before 9' not in text and "hasn't reached" not in text, "today's edition carries no notice")
        ctx.close()

        # Check in inside Claude, with no ring days yet: the Health card is still there, and opens Health in the app.
        app = {'meta/app': {'url': 'https://example.github.io/the-landing/'}}
        ctx, page, errors = open_main(browser, base, today.isoformat(), at(10), inside=True, view='checkin', extra=app)
        try: page.wait_for_selector('#ciRg', timeout=10000)
        except Exception: pass
        card = page.locator('#ciRg').locator('xpath=..')
        text = card.inner_text() if card.count() else ''
        check("Claude's pages can't use Bluetooth" in text, 'inside Claude with no ring days, Check in still has a Health card')
        a = card.locator('a', has_text='Open Health')
        check(a.count() == 1 and a.get_attribute('href') == 'https://example.github.io/the-landing/health.html', 'its Open Health link goes to the app\'s Health page')
        check(not errors, 'no errors in Check in inside Claude' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # The habit's Done today, Not today and yesterday's Yes: each is shown and saved, in the app and inside Claude.
        habit_taps(browser, base, today)

        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
