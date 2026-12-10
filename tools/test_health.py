#!/usr/bin/env python3
"""Open the Health page in a real browser with a pretend ring (tools/mock_ring.js) and check that it works:
it connects, passes every first-connection check, shows live heart rate, reads the logs, draws the day, measures
blood oxygen, changes the ring's setting, and what it would send to Claude passes the agent's own rule.
Also checks a ring that doesn't speak the COLMI language, a ring that ends each live session early, and a phone
that isn't linked. Screenshots go to the folder given with --shots (light and dark).

Needs: pip install playwright, and Chrome or Chromium. Run: python3 tools/test_health.py [--shots DIR]"""
import argparse, functools, http.server, json, os, pathlib, shutil, socketserver, sys, threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import landing_sync  # noqa: E402  (the agent's rule for what a tap may change)

MOCK = (ROOT / 'tools' / 'mock_ring.js').read_text(encoding='utf-8')
FAILS = []


def check(ok, what):
    print(('ok   ' if ok else 'FAIL ') + what)
    if not ok: FAILS.append(what)


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    handler = functools.partial(Quiet, directory=str(ROOT / 'site'))
    httpd = socketserver.TCPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f'http://127.0.0.1:{httpd.server_address[1]}/'


def chrome():
    for p in ('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'):
        if os.path.exists(p): return p
    return None


def open_page(browser, base, mode, scheme='light'):
    ctx = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2, color_scheme=scheme)
    ctx.add_init_script('window.__LANDING_TEST__ = { noSW: true }; window.__MOCK_RING__ = ' + json.dumps(mode) + ';\n' + MOCK)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base + 'health.html')
    page.wait_for_function('() => !!window.LandingHealth')
    return ctx, page, errors


def main_card(browser, base):
    """The main page's Check in view: in the phone app the card reads this phone's ring history and opens Health;
    inside Claude (no LandingApp) it lists the days the phone has sent."""
    import base64, datetime
    from zoneinfo import ZoneInfo
    key = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    # the page's days are the owner's (Eastern), so between 7 PM and midnight there the date here must be Eastern too
    now = datetime.datetime.now(ZoneInfo('America/New_York')).date()
    today = now.isoformat()
    yday = (now - datetime.timedelta(days=1)).isoformat()
    docs = {'days/' + today: {'date': today}, 'meta/config': {},
            'ring/' + today: {'day': today, 'by': 'ring', 'rest': 57, 'low': 51, 'high': 128, 'steps': 3120, 'meters': 2400},
            'ring/' + yday: {'day': yday, 'by': 'ring', 'rest': 59, 'low': 53, 'high': 140, 'steps': 9050, 'meters': 7100}}
    edition = {'sid': 'S1', 'asOf': datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'), 'folded': [], 'docs': docs}
    ring = {'v': 1, 'days': {today: {'sum': {'rest': 58, 'low': 52, 'high': 131, 'steps': 4210, 'meters': 3388}}}, 'device': {'name': 'R02_A1B2', 'synced': 1765300000000}}
    seed = ('window.__LANDING_TEST__ = { noSW: true, relay: "http://127.0.0.1:9/", archive: "data/none.json", edition: "http://127.0.0.1:9/e.json" };'
            'localStorage.setItem("tl.key", JSON.stringify(' + json.dumps(key) + '));'
            'localStorage.setItem("tl.base", JSON.stringify(' + json.dumps(edition) + '));'
            'localStorage.setItem("tl.ring", JSON.stringify(' + json.dumps(ring) + '));')
    for inside in (False, True):
        ctx = browser.new_context(viewport={'width': 412, 'height': 915})
        ctx.add_init_script(seed + ('Object.defineProperty(window, "LandingApp", { configurable: true, get() { return undefined; }, set(v) {} });' if inside else ''))
        page = ctx.new_page(); errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base + 'index.html#checkin')
        try: page.wait_for_selector('#ciRg', timeout=10000)
        except Exception: pass
        where = 'inside Claude' if inside else 'in the phone app'
        card = page.locator('#ciRg').locator('xpath=..')
        text = card.inner_text() if card.count() else ''
        if inside:
            check('Today: resting 57' in text and 'Yesterday: resting 59' in text and '9,050 steps' in text, 'the Health card ' + where + ' lists the days the phone sent')
            check(page.locator('[data-act="openhealth"]').count() == 0, 'no Open Health button ' + where + ' (no Bluetooth there)')
        else:
            check('Today: resting 58 · 52–131 bpm · 4,210 steps · 2.1 mi' in text, 'the Health card ' + where + ' shows today from this phone (' + text.replace('\n', ' ')[:90] + ')')
            page.click('[data-act="openhealth"]')
            page.wait_for_url('**/health.html', timeout=5000)
            check(True, 'Open Health opens the Health page')
        check(not errors, 'no errors on the main page ' + where + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--shots', default='')
    a = ap.parse_args()
    if a.shots: os.makedirs(a.shots, exist_ok=True)
    httpd, base = serve()
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)

        # ---------- a ring that speaks the language ----------
        ctx, page, errors = open_page(browser, base, {})
        check(page.inner_text('#what') == 'Not connected', 'starts not connected')
        try: page.wait_for_selector('#prepSec', state='visible', timeout=5000)
        except Exception: pass
        prep = (page.text_content('#prepSec') or '') if page.is_visible('#prepSec') else ''
        check('Before you connect' in prep and 'charger' in prep and 'Forget' in prep and 'QRing' in prep, 'a phone that has never connected a ring shows Before you connect')
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(True, 'connects, reads the logs and goes live by itself')
        req = page.evaluate('window.__btRequests[0]')
        check(any(f.get('services') == ['6e40fff0-b5a3-f393-e0a9-e50e24dcca9e'] for f in req.get('filters', [])), 'the Bluetooth chooser looks for the COLMI channel')
        check(any(f.get('namePrefix') and 'COLMI Ring 2'.startswith(f['namePrefix']) for f in req.get('filters', [])), 'the chooser lists a ring named "COLMI Ring 2"')
        check(page.is_hidden('#prepSec'), 'Before you connect goes away once the ring is connected')
        page.wait_for_timeout(1500)
        st = page.evaluate('window.LandingHealth.state()')
        checks = st['checks']
        for k in ('found', 'channel', 'clock', 'battery', 'setting', 'logs', 'live'):
            check(checks.get(k) is True, 'first-connection check passes: ' + k)
        clock = page.evaluate('window.__ringState.clock')
        check(clock is not None and clock[-1] == 1, 'the ring was given the time (local, English)')
        num = page.inner_text('#num')
        check(num.split('bpm')[0].strip().isdigit(), 'the big number shows a live heart rate (' + num.replace('\n', ' ') + ')')
        check('64%' in page.inner_text('#batt'), 'shows the ring battery')
        hist = page.evaluate('window.LandingHealth.history()')
        days = sorted(hist['days'])
        check(len(days) >= 3, 'kept three days of history (' + ', '.join(days) + ')')
        t = page.evaluate("(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()")
        today = hist['days'].get(t, {})
        check(isinstance(today.get('hr'), dict) and today['hr']['range'] == 5, "today's heart-rate log is filed under today, 5 minutes apart")
        y = page.evaluate("window.LandingHealth.summary(Object.keys(window.LandingHealth.history().days).sort().slice(-2)[0])")
        check(y['rest'] is not None and 50 <= y['rest'] <= 62, 'resting heart rate comes from the lowest half hour (' + str(y['rest']) + ')')
        check(y['steps'] > 0 and y['meters'] > 0, 'steps and distance were read (' + str(y['steps']) + ' steps)')
        # the charts are checked on yesterday, a whole day of the pretend ring's log whatever the time is now
        # (just after midnight, today has almost nothing in it yet)
        page.locator('#days .drow').nth(1).click()
        check(page.locator('#dayChart path.chart-l').count() >= 1, 'the day chart draws the log')
        check(page.locator('#stepChart path.chart-b').count() >= 1, 'the steps chart draws bars')
        check(page.locator('#days .drow').count() == 7, 'the week list has seven days')
        check(not page.is_hidden('#checkSec'), 'the first-connection list is shown')
        # the tooltip follows a finger on the chart
        chart = page.locator('#dayChart')
        chart.scroll_into_view_if_needed()
        box = chart.bounding_box()
        chart.hover(position={'x': box['width'] * 0.3, 'y': box['height'] * 0.5})
        check(page.is_visible('#tipDay') and 'bpm' in page.inner_text('#tipDay'), 'the heart-rate chart shows a reading under the pointer (' + page.inner_text('#tipDay').replace('\n', ' ') + ')')
        bars = page.locator('#stepChart')
        bars.hover(position={'x': 34 + (bars.bounding_box()['width'] - 42) * (30.5 / 96), 'y': 60})
        check(page.is_visible('#tipSteps') and 'steps' in page.inner_text('#tipSteps'), 'the steps chart shows the hour under the pointer (' + page.inner_text('#tipSteps').replace('\n', ' ') + ')')
        page.focus('#dayChart'); page.keyboard.press('ArrowLeft')
        check(page.is_visible('#tipDay'), 'the heart-rate chart can be read with the arrow keys')
        page.mouse.move(5, 5); page.locator('#days .drow').nth(0).click(); page.locator('#liveH').scroll_into_view_if_needed()
        # what would go to Claude
        page.wait_for_function('() => window.__sent.length > 0', timeout=8000)
        sent = page.evaluate('window.__sent')
        check(all(s['path'].startswith('ring/') for s in sent), 'only ring/<date> documents are sent (' + str(len(sent)) + ')')
        for s in sent:
            did = s['path'].split('/')[1]
            why = landing_sync.check_op({'id': 'testtesttest', 'ts': int(__import__('time').time() * 1000), 'w': 'set', 'p': s['path'], 'd': s['data']}, {})
            check(why is None, 'the agent would accept ' + did + ('' if why is None else ' (refused: ' + why + ')'))
            check(len(json.dumps(s['data'])) < 9000, did + ' is small enough to send (' + str(len(json.dumps(s['data']))) + ' characters)')
        n_sent = len(sent)
        if a.shots:
            page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(a.shots, 'health-light.png'), full_page=True)
        # blood oxygen
        page.click('#bSpo2')
        page.wait_for_function("() => /Blood oxygen \\d+%/.test(document.getElementById('say').textContent)", timeout=20000)
        check(True, 'blood oxygen check gives a reading (' + page.inner_text('#say') + ')')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=15000)
        check(True, 'live heart rate comes back after the oxygen check')
        # the ring's heart-rate setting
        page.select_option('#hrEvery', '10')
        page.click('#bHrSet')
        page.wait_for_function("() => /every 10 minutes/.test(document.getElementById('hrSetNote').textContent)", timeout=8000)
        check(page.evaluate('window.__ringState.settings') == {'enabled': True, 'minutes': 10}, 'changes how often the ring checks heart rate')
        # stop and start
        page.click('#bLive')
        page.wait_for_timeout(500)
        check(page.inner_text('#bLive') == 'Live heart rate' and page.evaluate('window.__ringState.stops') >= 1, 'Stop live tells the ring to stop')
        page.click('#bFind')
        page.wait_for_timeout(300)
        check(page.evaluate('window.__ringState.finds') == 1, 'Find my ring lights the ring')
        # picking another day
        page.locator('#days .drow').nth(1).click()
        check(page.inner_text('#dayH').strip().lower() == 'yesterday', 'tapping a day shows that day')
        page.locator('#days .drow').nth(0).click()
        # the ring drops the connection and comes back
        page.evaluate('window.__mockDrop()')
        page.wait_for_function("() => window.LandingHealth.state().state === 'ready'", timeout=15000)
        check(True, 'reconnects by itself after the ring drops the connection')
        check(not page.locator('#details').inner_text() == '', 'ring details are filled in')
        copied = page.evaluate("(() => { document.getElementById('bCopy').click(); return true; })()")
        page.wait_for_timeout(300)
        check(copied, 'copying the details works without an error')
        check(not errors, 'no errors in the page' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        if a.shots:
            page.emulate_media(color_scheme='dark')
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(a.shots, 'health-dark.png'), full_page=True)
        ctx.close()

        # ---------- a COLMI Ring 2: its own name, the same language, a longer warm-up ----------
        ctx, page, errors = open_page(browser, base, {'name': 'COLMI Ring 2', 'ring2': True})
        page.click('#bConnect')
        page.wait_for_function("() => /about 15 seconds/.test(document.getElementById('what').textContent)", timeout=20000)
        check(True, 'while the ring warms up, it says how long a reading takes')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        page.wait_for_timeout(800)
        checks = page.evaluate('window.LandingHealth.state().checks')
        check(all(checks.get(k) is True for k in ('found', 'channel', 'clock', 'battery', 'setting', 'logs', 'live')), 'a COLMI Ring 2 passes every first-connection check')
        check(page.text_content('#ringName') == 'COLMI Ring 2', 'and the page calls it by its name')
        page.wait_for_timeout(11000)
        st = page.evaluate('window.__ringState')
        check(st['liveStarts'] and st['liveStarts'][0] == [1, 0], "live heart rate starts the way the ring's own app starts it (69 01 00)")
        check(len(st['liveStarts']) == 1 and st['continues'] == 0, 'and nothing interrupts the ring while it measures (' + str(len(st['liveStarts'])) + ' starts in 15 seconds)')
        check(page.inner_text('#what') == 'Live', 'live heart rate keeps coming after 15 seconds')
        page.click('#bSpo2')
        page.wait_for_function("() => /Blood oxygen \\d+%/.test(document.getElementById('say').textContent)", timeout=40000)
        check(True, 'a COLMI Ring 2 gives a blood oxygen reading after its warm-up (' + page.inner_text('#say') + ')')
        st = page.evaluate('window.__ringState')
        ox = [x for x in st['liveStarts'] if x[0] == 3]
        check(ox == [[3, 0x25]], "blood oxygen starts once, the way the ring's own app starts it (69 03 25)")
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(True, 'and live heart rate comes back after it')
        check(not errors, 'no errors with a COLMI Ring 2' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a ring Chrome can't see (asleep, or paired in the phone's Bluetooth settings) ----------
        ctx, page, errors = open_page(browser, base, {'noneFound': True})
        page.click('#bConnect')
        page.wait_for_function("() => /Before you connect/.test(document.getElementById('say').textContent)", timeout=8000)
        check(page.is_visible('#prepSec'), 'when no ring is picked, it points to the steps under Before you connect')
        page.evaluate("localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: {}, device: { id: 'mock-ring-1', name: 'COLMI Ring 2', ok: 1 } }))")
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.is_hidden('#prepSec'), 'a phone whose ring has connected before skips Before you connect')
        page.click('#bConnect')
        page.wait_for_function("() => /Before you connect/.test(document.getElementById('say').textContent)", timeout=8000)
        check(page.is_visible('#prepSec'), 'and shows it again when the ring is not in the list')
        check(not errors, 'no errors when no ring is picked' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        if a.shots:
            page.screenshot(path=os.path.join(a.shots, 'health-not-found.png'), full_page=True)
        ctx.close()

        # ---------- a ring that ends live sessions early ----------
        ctx, page, errors = open_page(browser, base, {'endsEarly': True})
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        page.wait_for_timeout(13000)
        starts = page.evaluate('window.__ringState.starts')
        check(starts >= 2, 'asks again when the ring stops a live session by itself (' + str(starts) + ' starts)')
        check(not errors, 'no errors in the page' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a device that isn't linked to The Landing ----------
        ctx, page, errors = open_page(browser, base, {'unlinked': True, 'remembered': True, 'watch': True})
        page.wait_for_function("() => document.getElementById('what').textContent === 'Locked'", timeout=8000)
        check(page.is_visible('#noBt') and 'your own devices' in page.inner_text('#noBt'), 'Health stays locked on a device that is not linked')
        check(page.is_hidden('#bConnect') and page.is_hidden('#dayH'), 'and shows no Connect button and no history')
        page.wait_for_timeout(1500)
        check(page.evaluate('window.__btRequests.length') == 0 and page.evaluate('window.__watches') == 0, 'and never touches Bluetooth')
        check(not errors, 'no errors in the page' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- auto-reconnect, with Chrome's experimental web features on ----------
        ctx, page, errors = open_page(browser, base, {'remembered': True, 'watch': True, 'outOfRange': True})
        page.evaluate("localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: {}, device: { id: 'mock-ring-1', name: 'R02_A1B2' } }))")
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_timeout(1500)
        check(page.evaluate('window.__watches') >= 1 and page.inner_text('#what') == 'Not connected', 'watches for a known ring that is out of range, without the chooser')
        page.evaluate('window.__mockRange(true)')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(page.evaluate('window.__btRequests.length') == 0, 'connects by itself the moment the ring comes into range')
        page.evaluate('window.__mockWalkAway()')
        page.wait_for_timeout(2500)
        check('back in range' in page.inner_text('#say'), 'says it will reconnect when the ring walks out of range')
        page.evaluate('window.__mockRange(true)')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(True, 'and reconnects by itself when the ring comes back')
        check(not errors, 'no errors while reconnecting' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a ring that doesn't speak the language ----------
        ctx, page, errors = open_page(browser, base, {'unsupported': True, 'name': 'SomeRing'})
        page.click('#bConnect')
        page.wait_for_function("() => window.LandingHealth.state().state === 'unsupported'", timeout=15000)
        check('COLMI' in page.inner_text('#say'), 'says plainly when a ring is not understood')
        check(page.locator('#checks .ck.no').count() >= 1, 'the first-connection list shows what failed')
        check('Device information' in page.inner_text('#details'), 'lists what the ring does offer')
        ctx.close()

        # ---------- a remembered ring, and dark mode ----------
        ctx, page, errors = open_page(browser, base, {'remembered': True}, scheme='dark')
        page.evaluate("localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: {}, device: { id: 'mock-ring-1', name: 'R02_A1B2' } }))")
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(True, 'a ring this phone has met connects without the chooser')
        check(not errors, 'no errors in dark mode' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()
        # ---------- The Landing's own Health card ----------
        main_card(browser, base)
        browser.close()
    httpd.shutdown()
    print(('%d problems' % len(FAILS)) if FAILS else 'all Health checks passed')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
