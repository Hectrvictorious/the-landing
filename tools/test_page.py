#!/usr/bin/env python3
"""Open the main page in a real browser, as the phone app and as it runs inside Claude, and check what it says when
the newest edition isn't today's, and that Check in always has a Health card.

Since December 9, 2026 the phone opens the page in Claude, which is always current; the app keeps Health and a copy.
So: in the app an old copy points to today's page in Claude; inside Claude, before 9 AM an old edition is simply
early, and after 9 it says plainly that the morning run hasn't written today's.

Needs: pip install playwright, and Chrome or Chromium. Run: python3 tools/test_page.py"""
import base64, datetime, json, os, sys
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check, chrome, serve  # noqa: E402

LIVE = 'https://claude.ai/artifact/CnwPP3qZ9F9NBQmzL7FcFj'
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


def main():
    httpd, base = serve()
    today = datetime.datetime.now(ET).date()
    yday = (today - datetime.timedelta(days=1)).isoformat()
    older = (today - datetime.timedelta(days=2)).isoformat()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)

        # The phone app with a copy from two days ago: it points to today's page in Claude.
        ctx, page, errors = open_main(browser, base, older, at(10), inside=False)
        text = notice_text(page)
        check('This copy is from' in text and "Today's page is in Claude" in text, 'the app says its copy is old (' + text.replace('\n', ' ')[:110] + ')')
        link = page.locator('#todayTop a', has_text="Open today's page")
        check(link.count() == 1 and link.get_attribute('href') == LIVE, "the app's notice opens today's page in Claude")
        check(not errors, 'no errors in the app' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # Inside Claude, yesterday's edition before 9 AM: simply early.
        ctx, page, errors = open_main(browser, base, yday, at(7), inside=True)
        text = notice_text(page)
        check("Today's is ready before 9 in the morning." in text and "hasn't been written" not in text, 'inside Claude before 9, an old edition is just early')
        ctx.close()

        # Inside Claude, yesterday's edition after 9 AM: the morning run missed, said plainly.
        ctx, page, errors = open_main(browser, base, yday, at(10), inside=True)
        text = notice_text(page)
        check("Today's edition hasn't been written yet." in text, 'inside Claude after 9, a missing edition is said plainly')
        check(page.locator('#todayTop .notice.bad').count() == 1, 'and it stands out')
        check(page.locator('#todayTop a', has_text="Open today's page").count() == 0, 'inside Claude there is no link to itself')
        check(not errors, 'no errors inside Claude' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # Today's edition: no notice at all.
        ctx, page, errors = open_main(browser, base, today.isoformat(), at(10), inside=True)
        text = notice_text(page)
        check("hasn't been written" not in text and 'ready before 9' not in text and 'This copy is from' not in text, "today's edition carries no notice")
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

        browser.close()
    httpd.shutdown()
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
