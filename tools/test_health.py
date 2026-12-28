#!/usr/bin/env python3
"""Open the Health page in a real browser with a pretend ring (tools/mock_ring.js) and check that it works:
it connects, passes every first-connection check, shows live heart rate, reads the logs and the night's sleep, draws
the day, measures blood oxygen (a second way when the first gives nothing), turns on the ring's own blood oxygen,
HRV, stress and skin temperature checks and shows them, says when a night is off the ring's usual, takes a name for
the ring, changes the ring's setting, and what it would send to Claude passes the agent's own rule (the newer numbers
only once the morning run says it takes them). Also checks a ring that doesn't speak the COLMI language, a ring that ends each live session early, a ring
with no large-data channel, a phone that isn't linked, Health opened over The Landing's page in the app, where
the ring stays connected after Health is closed, the Health card's week (how the last days compare with the usual, a
chart for each number, a tap on a day), and Health reading the ring quietly as the app opens. Screenshots go to the folder given with --shots (light and dark).

Needs: pip install playwright, and Chrome or Chromium. Run: python3 tools/test_health.py [--shots DIR]"""
import argparse, functools, http.server, json, os, pathlib, re, shutil, socketserver, sys, threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import landing_sync  # noqa: E402  (the agent's rule for what a tap may change)

MOCK = (ROOT / 'tools' / 'mock_ring.js').read_text(encoding='utf-8')
FAILS = []


NOW_HALF = '(() => { const n = new Date(); return Math.floor((n.getHours() * 60 + n.getMinutes()) / 30); })()'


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


def words(page, sel):
    """What a part of the page says, as plain words with single spaces."""
    return ' '.join(page.inner_text(sel).split())


def row(page, n):
    """What a row of This week says (0 is today), the way a screen reader reads it."""
    return page.locator('#days .drow').nth(n).get_attribute('aria-label')


def open_page(browser, base, mode, scheme='light', test=None):
    ctx = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2, color_scheme=scheme)
    ctx.add_init_script('window.__LANDING_TEST__ = ' + json.dumps(dict({'noSW': True}, **(test or {}))) + '; window.__MOCK_RING__ = ' + json.dumps(mode) + ';\n' + MOCK)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base + 'health.html')
    page.wait_for_function('() => !!window.LandingHealth')
    return ctx, page, errors


def landing_seed():
    """A linked phone with one edition (today's) and a little ring history."""
    import base64, datetime
    from zoneinfo import ZoneInfo
    key = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    # the page's days are the owner's (Eastern), so between 7 PM and midnight there the date here must be Eastern too
    now = datetime.datetime.now(ZoneInfo('America/New_York')).date()
    today = now.isoformat()
    yday = (now - datetime.timedelta(days=1)).isoformat()
    docs = {'days/' + today: {'date': today}, 'meta/config': {},
            'areas/work': {'name': 'Work', 'order': 1}, 'areas/health': {'name': 'Health', 'order': 2},
            'ring/' + today: {'day': today, 'by': 'ring', 'rest': 57, 'low': 51, 'high': 128, 'steps': 3120, 'meters': 2400},
            'ring/' + yday: {'day': yday, 'by': 'ring', 'rest': 59, 'low': 53, 'high': 140, 'steps': 9050, 'meters': 7100}}
    edition = {'sid': 'S1', 'asOf': datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'), 'folded': [], 'docs': docs}
    ring = {'v': 1, 'days': {today: {'sum': {'rest': 58, 'low': 52, 'high': 131, 'steps': 4210, 'meters': 3388}}}, 'device': {'name': 'R02_A1B2', 'synced': 1765300000000}}
    return docs, edition, ring, key, today


def seed_script(key, edition, ring):
    return ('window.__LANDING_TEST__ = { noSW: true, relay: "http://127.0.0.1:9/", archive: "data/none.json", edition: "http://127.0.0.1:9/e.json" };'
            'localStorage.setItem("tl.key", JSON.stringify(' + json.dumps(key) + '));'
            'localStorage.setItem("tl.base", JSON.stringify(' + json.dumps(edition) + '));'
            'localStorage.setItem("tl.ring", JSON.stringify(' + json.dumps(ring) + '));')


def main_card(browser, base):
    """The main page's Check in view: in the phone app the card reads this phone's ring history and opens Health;
    inside Claude (no LandingApp) it lists the days the phone has sent."""
    docs, edition, ring, key, today = landing_seed()
    seed = seed_script(key, edition, ring)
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
            full = card.text_content() if card.count() else ''
            check('Today: resting 57' in text and 'Yesterday: resting 59' in full and '9,050 steps' in full, 'the Health card ' + where + ' shows the days the phone sent (' + text.replace('\n', ' ')[:90] + ')')
            check(page.locator('[data-act="openhealth"]').count() == 0, 'no Open Health button ' + where + ' (no Bluetooth there)')
        else:
            check('Today: resting 58 · 52–131 bpm · 4,210 steps · 2.1 mi' in text, 'the Health card ' + where + ' shows today from this phone (' + text.replace('\n', ' ')[:90] + ')')
            page.click('[data-act="nav"][data-id="life"]')
            page.wait_for_selector('#area-health', timeout=5000)
            check(page.locator('#area-health .ringmini [data-act="openhealth"]').count() == 1 and page.locator('#area-work .ringmini').count() == 0, 'Life shows the ring under Health, and only there')
            check('resting 58' in page.inner_text('#area-health'), "and today's numbers with it")
            page.click('[data-act="nav"][data-id="checkin"]')
            page.wait_for_selector('#view-checkin [data-act="openhealth"]', timeout=5000)
            first = page.evaluate("(() => { const s = document.querySelector('#view-checkin section.sec'); return s ? s.textContent.slice(0, 40) : ''; })()")
            check(first.startswith('Health'), 'Health is the first section of Check in (' + first[:30] + ')')
            page.click('#view-checkin [data-act="openhealth"]')
            page.wait_for_selector('.hlayer iframe', state='visible', timeout=5000)
            check(page.get_attribute('.hlayer iframe', 'src') == 'health.html', 'Open Health opens Health over the page')
            page.wait_for_function('() => { const f = document.querySelector(".hlayer iframe"); return !!(f && f.contentWindow && f.contentWindow.LandingHealth); }', timeout=10000)
            page.frame_locator('.hlayer iframe').locator('.back').click()
            page.wait_for_selector('.hlayer', state='hidden', timeout=5000)
            check(True, "Health's back link closes it")
        check(not errors, 'no errors on the main page ' + where + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()


def over_the_page(browser, base, shots=''):
    """In the app, Health opens in a frame over The Landing's page. Closing it keeps the ring connected, so opening it
    again needs no second pick from Chrome's list."""
    docs, edition, ring, key, today = landing_seed()
    ctx = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2)
    ctx.add_init_script(seed_script(key, edition, {'v': 1, 'days': {}}) +
                        # only in Health's frame (its first, blank document's window carries over to health.html)
                        'if (window.top !== window) { window.__MOCK_RING__ = { name: "COLMI Ring 2", ring2: true };\n' + MOCK + '\n}')
    page = ctx.new_page(); errors = []
    # the main page's own syncing knocks on test addresses that aren't there (127.0.0.1:9, and data/none.json, a 404):
    # that isn't Health's doing
    page.on('console', lambda m: m.type == 'error' and '127.0.0.1:9/' not in m.text and 'status of 404' not in m.text and errors.append(m.text))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base + 'index.html#checkin')
    page.wait_for_selector('#view-checkin [data-act="openhealth"]', timeout=10000)
    page.click('#view-checkin [data-act="openhealth"]')
    page.wait_for_selector('.hlayer iframe', state='visible', timeout=5000)
    frame = page.frame_locator('.hlayer iframe')
    fr = lambda: next(f for f in page.frames if f.url.endswith('/health.html'))
    page.wait_for_function('() => { const f = document.querySelector(".hlayer iframe"); return !!(f && f.contentWindow && f.contentWindow.LandingHealth); }', timeout=10000)
    frame.locator('#bConnect').click()
    fr().wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
    check(True, 'over the page, Health connects and goes live')
    check(fr().evaluate('window.LandingApp === window.parent.LandingApp'), "and uses the page's own engine (no second sync)")
    frame.locator('.back').click()
    page.wait_for_selector('.hlayer', state='hidden', timeout=5000)
    page.wait_for_timeout(800)
    st = fr().evaluate('window.LandingHealth.state()')
    check(st['state'] == 'ready' and st['away'], 'closing Health keeps the ring connected, out of sight')
    check(fr().evaluate('window.__ringState.stops') >= 1, 'and stops the live reading while it is closed')
    page.click('#view-checkin [data-act="openhealth"]')
    page.wait_for_selector('.hlayer iframe', state='visible', timeout=5000)
    fr().wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
    check(fr().evaluate('window.__btRequests.length') == 1, "opening it again needs no second pick from Chrome's list")
    page.go_back()
    page.wait_for_selector('.hlayer', state='hidden', timeout=5000)
    check(True, "the phone's back gesture closes Health")
    check(page.is_visible('#view-checkin'), 'and leaves The Landing where it was')
    check(not errors, 'no errors with Health over the page' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()


def week_card(browser, base, shots=''):
    """The Health card's week, before Health is opened: a plain sentence on how the last three days compare with his
    usual, a chart of the last seven days for each number with the usual drawn in, a tap on a day for that day's
    numbers, and what Health found worth a look about last night. Inside Claude, the same from the days sent."""
    import datetime
    docs, edition, _, key, today = landing_seed()
    t = datetime.date.fromisoformat(today)
    ago = lambda i: (t - datetime.timedelta(days=i)).isoformat()

    def history(n, short_sleep=False, look=None, start=None, stages=None):
        """start: when each night began, in minutes from that day's midnight (i nights ago -> minutes), as Health keeps it;
        stages: each night's minutes of deep and REM sleep (i nights ago -> (deep, rem))"""
        days = {}
        for i in range(n):
            s = {'rest': 58, 'low': 52, 'high': 130, 'steps': 2500 if i == 0 else 8000, 'meters': 6000, 'slept': 330 if short_sleep and i < 3 else 420, 'hrv': 45}
            if start: s.update(sleepStart=start(i), sleepEnd=start(i) + s['slept'] + 10, awake=10)
            if stages: s.update(deep=stages(i)[0], rem=stages(i)[1])
            days[ago(i)] = {'sum': s}
        r = {'v': 1, 'days': days, 'device': {'name': 'COLMI Ring 2', 'synced': 1765300000000}}
        if look: r['look'] = look
        return r

    def open_card(ring, ed=None, inside=False, scheme='light'):
        ctx = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2, color_scheme=scheme)
        ctx.add_init_script(seed_script(key, ed or edition, ring) + ('Object.defineProperty(window, "LandingApp", { configurable: true, get() { return undefined; }, set(v) {} });' if inside else ''))
        page = ctx.new_page(); errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base + 'index.html#checkin')
        page.wait_for_selector('#ciRg', timeout=10000)
        return ctx, page, errors

    card = lambda page: page.locator('#ciRg').locator('xpath=..')
    ctx, page, errors = open_card(history(16, short_sleep=True))
    c = card(page)
    check(c.locator('.hw-head').inner_text() == 'Lately: less sleep than usual.', 'three short nights: the card says less sleep than usual (' + c.locator('.hw-head').inner_text() + ')')
    check(c.locator('.hw-idea').inner_text() == 'An earlier night tonight would help most.', 'with one small idea')
    check(c.locator('.hw-c svg').count() == 4, 'a week chart each for sleep, resting heart rate, steps and HRV')
    check(c.locator('.hw-c').first.locator('.hw-bar').count() == 7 and c.locator('.hw-usual').count() == 4, 'seven days of sleep, and the usual drawn on every chart')
    txt = c.inner_text()
    check('5 h 30 m last night' in txt and 'usual 7 h 00 m' in txt and '2,500 today so far' in txt, 'the newest number beside each, and the usual (' + txt.replace('\n', ' ')[:120] + ')')
    check(c.locator('.hw-day').inner_text().startswith('Today: slept 5 h 30 m · resting 58'), "today's numbers under the charts")
    c.locator('.hw-days button[data-id="' + ago(5) + '"]').click()
    page.wait_for_function('d => /slept 7 h 00 m/.test(document.querySelector(".hw-day").textContent) && document.querySelector(\'.hw-days button[data-id="\' + d + \'"]\').getAttribute("aria-pressed") === "true"', arg=ago(5), timeout=3000)
    check(True, 'a tap on a day shows that day')
    c.locator('.hw-c').nth(2).locator('.hw-hit[data-id="' + ago(2) + '"]').click(force=True)
    page.wait_for_function('() => /slept 5 h 30 m/.test(document.querySelector(".hw-day").textContent)', timeout=3000)
    check(True, 'and so does a tap on a chart')
    c.locator('.hw-days button[data-id="' + ago(2) + '"]').click()
    page.wait_for_function('() => document.querySelector(".hw-day").textContent.indexOf("Today:") === 0', timeout=3000)
    check(True, 'a second tap goes back to today')
    if shots: c.screenshot(path=os.path.join(shots, 'card-week.png'))
    check(not errors, 'no errors drawing the week' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()

    ctx, page, errors = open_card(history(16), scheme='dark')
    check(card(page).locator('.hw-head').inner_text() == 'A steady stretch: sleep, resting heart rate, steps and HRV all near your usual.', 'an ordinary stretch: says so, in one line')
    check(card(page).locator('.hw-idea').count() == 0, 'with no idea to add')
    if shots: card(page).screenshot(path=os.path.join(shots, 'card-week-dark.png'))
    ctx.close()

    look = {'day': today, 'h': 'Worth a look', 'items': ['Your resting heart rate was 6 beats above your usual.'], 'note': 'One change on its own is usually a short night, a late meal, a drink or a hard workout. Worth watching, not worrying about.', 'warn': '', 'learning': 14}
    ctx, page, errors = open_card(history(16, look=look))
    c = card(page)
    check(c.locator('.hw-look').count() == 1 and 'Worth a look' in c.locator('.hw-look').inner_text() and '6 beats above your usual' in c.locator('.hw-look').inner_text(), "what Health found about last night shows on the card")
    check(c.locator('.hw-head').count() == 0, 'and leads, instead of "a steady stretch"')
    ctx.close()
    ctx, page, errors = open_card(history(16, look=dict(look, day=ago(1))))
    check(card(page).locator('.hw-look').count() == 0, "an older night's heads-up stays off the card")
    ctx.close()

    ctx, page, errors = open_card(history(3))
    head = card(page).locator('.hw-head').inner_text()
    check(head == 'So far: 7 h 00 m of sleep a night, resting heart rate 58 bpm and 8,000 steps a day.', 'with three days of history: the days so far, on average (' + head + ')')
    check('After about a week' in card(page).locator('.hw-idea').inner_text() and card(page).locator('.hw-usual').count() == 0, 'and when it starts comparing; no usual drawn yet')
    ctx.close()

    # the sleep score and the time sleep began: three nights two hours later than the usual 11 PM
    ctx, page, errors = open_card(history(17, start=lambda i: 60 if i < 3 else -60, stages=lambda i: (90, 70)))
    c = card(page)
    check(c.locator('.hw-head').inner_text() == 'Lately: later bedtimes than usual.', 'three late nights: the card says later bedtimes than usual (' + c.locator('.hw-head').inner_text() + ')')
    check(c.locator('.hw-idea').inner_text() == 'Falling asleep near your usual 11:00 PM tonight would help most.', 'with the usual time as the idea (' + c.locator('.hw-idea').inner_text() + ')')
    names = [x.strip() for x in c.locator('.hw-n').all_inner_texts()]
    check(names == ['Sleep score', 'Sleep', 'Fell asleep', 'Deep sleep', 'REM sleep', 'Resting heart rate', 'Steps', 'HRV'], 'a chart for the sleep score first, then sleep, when it began, and deep and REM sleep (' + ', '.join(names) + ')')
    vals = c.locator('.hw-k').all_inner_texts()
    check('79 Fair, last night' in vals[0] and 'usual 79' in vals[0], 'the score with its word and the usual score; a late bedtime no longer costs points (' + vals[0].replace('\n', ' ') + ')')
    check('1 h 30 m last night' in vals[3] and 'usual 1 h 30 m' in vals[3] and '1 h 10 m last night' in vals[4] and 'usual 1 h 10 m' in vals[4], 'deep and REM sleep with their usual (' + ' | '.join(v.replace('\n', ' ') for v in vals[3:5]) + ')')
    notes = c.locator('.hw-note').all_inner_texts()
    check(len(notes) == 2 and notes[0] == "Last night: sleep time 32 of 40, falling asleep 10 of 20 (the ring couldn't tell), deep 15 of 15, REM 12 of 15, awake 10 of 10.", 'under the score, what last night was made of (' + (notes[0] if notes else '') + ')')
    check('1:00 AM last night' in vals[2] and 'usual 11:00 PM' in vals[2], 'when sleep began, and the usual time (' + vals[2].replace('\n', ' ') + ')')
    check(len(notes) == 2 and notes[1] == 'Past 7 nights: you fell asleep between 11:00 PM and 1:00 AM, 2 h 00 m apart.', 'and under it, how far the week\'s bedtimes spread (' + (notes[1] if len(notes) > 1 else '') + ')')
    check(c.locator('.hw-day').inner_text().startswith('Today: slept 7 h 00 m from 1:00 AM, sleep score 79, deep 1 h 30 m, REM 1 h 10 m · resting 58'), "today's line says when sleep began, the score, and deep and REM sleep (" + c.locator('.hw-day').inner_text()[:100] + ')')
    bars = c.locator('.hw-c').first.locator('.hw-bar').count()
    check(bars == 7, 'a score bar for each of the seven nights (' + str(bars) + ')')
    if shots: c.screenshot(path=os.path.join(shots, 'card-sleep-score.png'))
    check(not errors, 'no errors drawing the sleep score' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()

    ctx, page, errors = open_card(history(17, start=lambda i: -60, stages=lambda i: (90, 70)), scheme='dark')
    c = card(page)
    check(c.locator('.hw-head').inner_text() == 'A steady stretch: sleep, bedtime, deep and REM sleep, resting heart rate, steps and HRV all near your usual.', 'a steady bedtime, and deep and REM sleep, count in the steady stretch (' + c.locator('.hw-head').inner_text() + ')')
    vals = c.locator('.hw-k').all_inner_texts()
    check('79 Fair, last night' in vals[0], '7 hours asleep, falling-asleep time unknown, scores 79, Fair (' + vals[0].replace('\n', ' ') + ')')
    check(c.locator('.hw-note').all_inner_texts()[-1] == 'Past 7 nights: you fell asleep at about 11:00 PM each time.', 'the same time every night says so')
    if shots: c.screenshot(path=os.path.join(shots, 'card-sleep-score-dark.png'))
    ctx.close()

    # deep and REM sleep: the card speaks up when they run below the usual, and only then
    for stages, said, idea, what in (
            (lambda i: (45, 70) if i < 3 else (90, 70), 'Lately: less deep sleep than usual.', 'A steady bedtime helps deep and REM sleep. Late meals and drinks show up here too.', 'three nights short on deep sleep'),
            (lambda i: (45, 35) if i < 3 else (90, 70), 'Lately: less deep and REM sleep than usual.', 'A steady bedtime helps deep and REM sleep. Late meals and drinks show up here too.', 'and on both, in one phrase'),
            (lambda i: (130, 70) if i < 3 else (90, 70), 'A steady stretch: sleep, bedtime, REM sleep, resting heart rate, steps and HRV all near your usual.', '', 'more deep sleep than usual is not called out')):
        ctx, page, errors = open_card(history(17, start=lambda i: -60, stages=stages))
        c = card(page)
        head = c.locator('.hw-head').inner_text()
        got = c.locator('.hw-idea').inner_text() if c.locator('.hw-idea').count() else ''
        check(head == said and got == idea, what + ' (' + head + ' / ' + got + ')')
        check(not errors, 'no errors with ' + what + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

    ctx, page, errors = open_card(history(3, start=lambda i: -30, stages=lambda i: (90, 70)))
    head = card(page).locator('.hw-head').inner_text()
    check(head == 'So far: 7 h 00 m of sleep a night, falling asleep around 11:30 PM, resting heart rate 58 bpm and 8,000 steps a day.', 'with three nights, the time sleep began joins the days so far, and deep and REM sleep wait for a usual (' + head + ')')
    check(card(page).locator('.hw-n', has_text='Sleep score').count() == 1, 'and a score from the first nights (Samsung needs no history)')
    ctx.close()

    # inside Claude: the days the phone sent
    sent = dict(edition, docs=dict(edition['docs']))
    for i in range(16):
        sent['docs']['ring/' + ago(i)] = {'day': ago(i), 'by': 'ring', 'rest': 58, 'low': 52, 'high': 130, 'steps': 8000, 'meters': 6000,
                                          'sleep': {'start': -60, 'end': 360 if i < 3 else 420, 'asleep': 330 if i < 3 else 420, 'deep': 60, 'light': 200, 'rem': 70, 'awake': 10}}
    ctx, page, errors = open_card({'v': 1, 'days': {}}, ed=sent, inside=True)
    page.wait_for_function('() => !!document.querySelector("#ciRg + .card .hw-head")', timeout=10000)
    c = card(page)
    check(c.locator('.hw-head').inner_text() == 'Lately: less sleep than usual.' and c.locator('.hw-c svg').count() == 7, 'inside Claude, the same sentence and charts from the days the phone sent (' + c.locator('.hw-head').inner_text() + ')')
    vals = c.locator('.hw-k').all_inner_texts()
    check('65 Attention, last night' in vals[0] and 'usual 75' in vals[0] and '11:00 PM last night' in vals[2], 'and the same sleep score and bedtime (' + ' | '.join(v.replace('\n', ' ') for v in vals[:3]) + ')')
    check(c.locator('.hw-note').first.inner_text() == "Last night: sleep time 16 of 40, falling asleep 10 of 20 (the ring couldn't tell), deep 14 of 15, REM 15 of 15, awake 10 of 10.", 'with what the score was made of (' + c.locator('.hw-note').first.inner_text() + ')')
    check('1 h 00 m last night' in vals[3] and '1 h 10 m last night' in vals[4], 'and deep and REM sleep from the nights the phone sent (' + ' | '.join(v.replace('\n', ' ') for v in vals[3:5]) + ')')
    check(not errors, 'no errors with the week inside Claude' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()


def quiet_read(browser, base):
    """With a ring Chrome already knows, Health starts out of sight as the app opens and reads the ring quietly: no
    live reading, no chooser. The card then shows the numbers before Health is opened, and opening Health goes live
    with no pick."""
    docs, edition, ring, key, today = landing_seed()
    ctx = browser.new_context(viewport={'width': 412, 'height': 915})
    # the page itself needs Chrome's lookups to start Health out of sight (the frame gets the whole pretend ring)
    top = 'if (window.top === window) Object.defineProperty(navigator, "bluetooth", { configurable: true, value: { getDevices: async () => [], requestDevice: async () => { throw new Error("not here"); } } });'
    ctx.add_init_script(seed_script(key, edition, {'v': 1, 'days': {}, 'device': {'id': 'mock-ring-1', 'name': 'COLMI Ring 2'}}) + top +
                        'if (window.top !== window) { window.__MOCK_RING__ = { name: "COLMI Ring 2", ring2: true, remembered: true, watch: true };\n' + MOCK + '\n}')
    page = ctx.new_page(); errors = []
    page.on('console', lambda m: m.type == 'error' and '127.0.0.1:9/' not in m.text and 'status of 404' not in m.text and errors.append(m.text))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base + 'index.html#checkin')
    page.wait_for_selector('.hlayer iframe', state='attached', timeout=10000)
    check(page.is_hidden('.hlayer'), 'with a ring Chrome knows, Health starts out of sight as the app opens')
    fr = lambda: next(f for f in page.frames if f.url.endswith('/health.html'))
    page.wait_for_function('() => { const f = document.querySelector(".hlayer iframe"); const h = f && f.contentWindow && f.contentWindow.LandingHealth; return !!(h && h.state().state === "ready"); }', timeout=40000)
    check(True, 'and connects to the ring by itself')
    page.wait_for_function("() => /From COLMI Ring 2, read/.test(document.getElementById('view-checkin').textContent)", timeout=30000)
    text = page.locator('#ciRg').locator('xpath=..').inner_text()
    check('Today:' in text and 'steps' in text, "the card shows the ring's numbers before Health is opened (" + text.replace('\n', ' ')[:100] + ')')
    check(fr().evaluate('window.__btRequests.length') == 0, "without Chrome's list")
    check(fr().evaluate('window.__ringState.starts') == 0 and fr().evaluate('window.LandingHealth.state().away'), 'and with no live reading while Health is out of sight')
    page.click('#view-checkin [data-act="openhealth"]')
    fr().wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
    check(fr().evaluate('window.__btRequests.length') == 0, 'opening Health then goes live, with no pick')
    check(not errors, 'no errors reading the ring quietly' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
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
        check(page.is_hidden('#hrEvery'), "the ring's settings are folded away until they are wanted")
        page.click('#setFold > summary')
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
        check(page.inner_text('#dayH').strip().lower() == 'yesterday', 'tapping a day of the week shows that day')
        page.wait_for_function("() => { const r = document.getElementById('daySec').getBoundingClientRect(); return r.top >= 0 && r.top < 60; }", timeout=5000)
        check(True, 'and brings its numbers into view')
        page.locator('#week7 button').nth(6).click()
        check(page.inner_text('#dayH').strip().lower() == 'today' and page.locator('#week7 button[aria-pressed="true"]').count() == 1 and page.locator('#days .drow.on').count() == 1, 'the row of days above the numbers does the same')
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
        # sleep and the ring's own blood oxygen checks, over the large-data channel
        st = page.evaluate('window.__ringState')
        asks = [a[:2] for a in st['bigAsks']]
        check([0xbc, 0x27] in asks and [0xbc, 0x2a] in asks, 'asks the ring for its sleep and its own blood oxygen checks')
        check(st['o2Writes'] == [1] and page.is_checked('#o2Auto'), "turns on the ring's own blood oxygen checks the first time")
        page.wait_for_selector('#sleepBox', state='visible', timeout=5000)
        check(page.inner_text('#sleepTotal') == '6 h 35 m', "shows last night's time asleep, less the 50 minutes heart rate says it took to fall asleep (" + page.inner_text('#sleepTotal') + ')')
        check(words(page, '#sleepSpan') == 'asleep, 12:00 AM to 6:50 AM (the ring said 11:10 PM; 50 m falling asleep)', 'and when it began and ended, beside what the ring said (' + words(page, '#sleepSpan') + ')')
        key = words(page, '#sleepKey')
        check('Deep 1 h 35 m' in key and 'Light 4 h 15 m' in key and 'REM 1 h 35 m' in key and 'Awake 15 m' in key, 'and each stage\'s total (' + key + ')')
        check(page.locator('#sleepChart rect').count() >= 10, 'the sleep timeline draws the stages')
        box = page.locator('#sleepChart').bounding_box()
        page.locator('#sleepChart').hover(position={'x': box['width'] * 0.3, 'y': 50})
        check(page.is_visible('#tipSleep') and ' to ' in page.inner_text('#tipSleep'), 'the sleep timeline shows the stage under the pointer (' + page.inner_text('#tipSleep').replace('\n', ' ') + ')')
        check('slept 6 h 35 m, score ' in row(page, 0) and '6 h 35 m' in page.locator('#days .drow').nth(0).inner_text(), 'the week list says how long you slept (' + row(page, 0) + ')')
        hist = page.evaluate('window.LandingHealth.history()')
        yday = sorted(hist['days'])[-2]
        check(len(hist['days'][yday].get('o2h', [])) == 7, "the ring's own blood oxygen checks are kept by the hour (" + str(len(hist['days'][yday].get('o2h', []))) + ')')
        doc = page.evaluate('(d => window.LandingHealth.docFor(d))(' + json.dumps(yday) + ')')
        check(doc and len(doc.get('spo2', [])) == 7 and doc['spo2'][0] == [30, 96] and 'sleep' not in doc, "they go to Claude as blood oxygen readings, and sleep stays on the phone")
        why = landing_sync.check_op({'id': 'testtesttest', 'ts': int(__import__('time').time() * 1000), 'w': 'set', 'p': 'ring/' + yday, 'd': doc}, {})
        check(why is None, 'the agent would accept that day' + ('' if why is None else ' (refused: ' + why + ')'))
        page.locator('#days .drow').nth(1).click()
        check(page.is_visible('#sleepBox') and page.inner_text('#sleepH').startswith('Sleep, ') and page.inner_text('#sleepH').endswith(' night'), 'an earlier day shows its own night (' + page.inner_text('#sleepH') + ')')
        check('Blood oxygen' in page.inner_text('#stats'), "and the blood oxygen the ring checked by itself")
        # HRV, stress and skin temperature, which the ring measures by itself once asked
        st = page.evaluate('window.__ringState')
        check(st['autoWrites'] == [[56, 1], [54, 1], [58, 1]], "turns on the ring's own HRV, stress and skin temperature checks the first time (" + str(st['autoWrites']) + ')')
        check(page.is_checked('#hrvAuto') and page.is_checked('#stressAuto') and page.is_checked('#tempAuto'), 'and shows them on under The ring')
        check(0 in st['hrvAsks'] and 1 in st['hrvAsks'] and 0 in st['stressAsks'] and 1 in st['stressAsks'] and [0xbc, 0x25] in [x[:2] for x in st['bigAsks']], 'reads the HRV and stress logs, a day at a time, and the skin temperature')
        skins = page.evaluate("(() => { const h = window.LandingHealth.history(), d = Object.keys(h.days).sort(); return d.map(k => (h.days[k].temp || []).map(q => q[0])); })()")
        check(len(skins) == 4 and skins[:3] == [list(range(48))] * 3, 'skin temperature comes in for every day the ring keeps, each reading at its own half hour (' + str([len(x) for x in skins]) + ' readings a day)')
        page.evaluate("navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }")
        page.click('#bCopy'); page.wait_for_function('() => !!window.__copied', timeout=3000)
        told = next((x for x in page.evaluate('window.__copied').split('\n') if x.startswith('By itself')), '')
        check('last temperature log 224 bytes in 4 answers, 4 days read, begins bc 25 32 00' in told and told.count(' 03 1e)') == 1, 'and the details for Claude say how the temperature log came and how it begins, without its readings (' + told[:210] + ')')
        stats = page.inner_text('#stats')
        check('HRV, overnight' in stats and 'ms' in stats, 'shows HRV overnight (' + stats.replace('\n', ' ') + ')')
        check('Calories' in stats and 'kcal' in stats, 'and calories')
        page.wait_for_function("() => { const h = window.LandingHealth.history(), d = Object.keys(h.days).sort(), t = h.days[d[d.length - 1]].tot; return !!(t && t.steps > 0); }", timeout=5000)
        tk = page.evaluate('(() => { const H = window.LandingHealth, h = H.history(), d = Object.keys(h.days).sort().pop(), m = H.summary(d); return [h.days[d].tot.kcal, h.days[d].tot.steps, m.kcal, m.steps]; })()')
        check(abs(tk[0] - tk[1] * 0.041) <= 1 and tk[2] <= tk[3] * 0.1 + 1, "today's calories from the ring's running total come in calories, so they keep the quarter-hour log's rate, not a hundred times it (" + str(tk) + ')')
        skin = page.locator('.stat', has_text='Skin, overnight')
        check(skin.count() == 1 and 85 < float(skin.locator('b').inner_text().split()[0]) < 100, 'and skin temperature overnight, in Fahrenheit (' + (skin.inner_text().replace('\n', ' ') if skin.count() else '') + ')')
        head = page.text_content('#dayHead')
        check('HRV' in head and 'Skin' in head, 'the day as a table has HRV and skin temperature (' + head + ')')
        check('HRV ' in row(page, 1) and 'resting ' in row(page, 1) and ' steps' in row(page, 1), "and the week list gives each day's resting heart rate, HRV and steps (" + row(page, 1) + ')')
        check(not any(k in doc for k in ('hrv', 'stress', 'temp', 'sleep')), "they stay on the phone while the morning run doesn't take them")
        check('stay on this phone until the morning run is ready' in page.inner_text('#claudeNote'), 'and the Claude section says so')
        page.locator('#days .drow').nth(0).click()
        # stress for today, up to the last half hour
        half = page.evaluate(NOW_HALF)
        stats = page.inner_text('#stats')
        if half >= 2:
            check('Stress' in stats and 'of 100' in stats and 'lower is calmer' in stats, "today shows stress, from the ring's log (" + stats.replace('\n', ' ') + ')')
            check('Stress' in page.text_content('#dayHead'), 'and the day as a table has it')
        else:
            check(True, 'just after midnight the ring has no stress for today yet, so that check waits (half hour ' + str(half) + ')')
        # a name for the ring
        page.click('#setFold > summary')
        page.fill('#nick', 'Test Ring')
        page.click('#bNick')
        check(page.text_content('#ringName') == 'Test Ring', 'a name typed under The ring shows at the top')
        check('Test Ring (COLMI Ring 2)' in page.inner_text('#details'), 'and in the ring details, with its own name')
        if a.shots:
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(a.shots, 'health-ring2.png'), full_page=True)
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.text_content('#ringName') == 'Test Ring', 'and it is kept on the phone')
        check(not errors, 'no errors with a COLMI Ring 2' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- the morning run takes the newer numbers ----------
        ctx, page, errors = open_page(browser, base, {'name': 'COLMI Ring 2', 'ring2': True, 'ringFields': ['sleep', 'hrv', 'stress', 'temp']})
        page.click('#bConnect')
        page.wait_for_function("() => window.__sent.some(x => x.data.hrv)", timeout=30000)
        hist = page.evaluate('window.LandingHealth.history()')
        yday = sorted(hist['days'])[-2]
        doc = page.evaluate('(d => window.LandingHealth.docFor(d))(' + json.dumps(yday) + ')')
        check(doc.get('sleep', {}).get('asleep', 0) > 0 and doc['sleep']['start'] == 0, 'with meta/config.ringFields set, the corrected night goes to Claude (' + json.dumps(doc.get('sleep')) + ')')
        # The run's tool is pinned: the copy it has had since December 12, 2026 knows these seven parts of a night and
        # turns away the whole day over any other
        check(set(doc['sleep']) == {'start', 'end', 'asleep', 'deep', 'light', 'rem', 'awake'}, "with only the parts the run's tool has always known, until ringFields names more (" + ', '.join(doc['sleep']) + ')')
        check(len(doc.get('hrv', [])) >= 20 and len(doc.get('temp', [])) >= 20, 'and the day\'s HRV and skin temperature, half hour by half hour')
        today = sorted(hist['days'])[-1]
        half = page.evaluate(NOW_HALF)
        tdoc = page.evaluate('(d => window.LandingHealth.docFor(d))(' + json.dumps(today) + ')')
        n = len((tdoc or {}).get('stress', []))
        check(half - 1 <= n <= half and len(doc.get('stress', [])) == 48, "and today's stress so far (" + str(n) + ' half hours, ' + str(half) + " gone by) and all of the day before's (" + str(len(doc.get('stress', []))) + ')')
        if n:
            why = landing_sync.check_op({'id': 'testtesttest', 'ts': int(__import__('time').time() * 1000), 'w': 'set', 'p': 'ring/' + today, 'd': tdoc}, {})
            check(why is None, 'and the agent would accept today too' + ('' if why is None else ' (refused: ' + why + ')'))
        check(doc['temp'][0][0] == 0 and 30 < doc['temp'][0][1] < 40 and doc['hrv'][0][0] == 0, 'as [minute, value] pairs, skin in Celsius (' + str(doc['temp'][:2]) + ')')
        why = landing_sync.check_op({'id': 'testtesttest', 'ts': int(__import__('time').time() * 1000), 'w': 'set', 'p': 'ring/' + yday, 'd': doc}, {})
        check(why is None, 'and the agent would accept that day' + ('' if why is None else ' (refused: ' + why + ')'))
        check('with sleep, HRV, stress and skin temperature' in page.inner_text('#claudeNote'), 'the Claude section says they go too')
        check(not errors, 'no errors sending the newer numbers' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a run whose tool also takes how long falling asleep took ----------
        # two pretend histories: a log every five minutes, where heart rate settles 50 minutes in, and one every half hour,
        # too sparse to tell
        nights = '''(sparse => {
          const pad = x => String(x).padStart(2, '0'), ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          const days = {};
          for (let i = 0; i <= 2; i++) {
            const d = new Date(); d.setDate(d.getDate() - i);
            days[ymd(d)] = { hr: { range: 5, v: Array.from({ length: 288 }, (_, k) => (sparse && k % 6 ? 0 : k < 6 ? 78 : k < 84 ? 56 + (k % 3) : k > 275 ? 80 : 74)) },
              sleep: { start: -20, end: 400, st: [[2, 150], [3, 70], [5, 12], [4, 70], [2, 118]] } };
          }
          localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: days, device: { id: 'x', name: 'COLMI Ring 2', ok: 1 } }));
        })'''
        for sparse in ('false', 'true'):
            ctx, page, errors = open_page(browser, base, {'ringFields': ['sleep', 'hrv', 'stress', 'temp', 'fall']})
            page.evaluate(nights + '(' + sparse + ')'); page.reload()
            page.wait_for_function('() => window.__sent.length >= 3', timeout=8000)
            sent = page.evaluate('window.__sent')
            night = sent[1]['data']['sleep']
            if sparse == 'false':
                check(night['fall'] == 50 and night['start'] == 30 and night['ringStart'] == -20, 'once ringFields names "fall", the night says how long falling asleep took and when the ring said it began (' + json.dumps(night) + ')')
            else:
                check('fall' not in night and night['start'] == night['ringStart'] == -20, 'and when the ring\'s log is too sparse to tell, that number is left out, never sent empty (' + json.dumps(night) + ')')
            why = [landing_sync.check_op({'id': 'testtesttest', 'ts': int(__import__('time').time() * 1000), 'w': 'set', 'p': x['path'], 'd': x['data']}, {}) for x in sent]
            check(why == [None] * len(sent), 'and this tool takes every such day (' + str(why) + ')')
            check('with sleep, HRV, stress and skin temperature' in page.inner_text('#claudeNote'), 'the Claude section still says they go too')
            check(not errors, 'no errors sending those nights' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()

        # ---------- a night off this ring's usual ----------
        ctx, page, errors = open_page(browser, base, {})
        seed = '''(n => {
          const pad = x => String(x).padStart(2, '0'), ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          const days = {};
          for (let i = 0; i <= n; i++) {
            const d = new Date(); d.setDate(d.getDate() - i); const off = i === 0;
            days[ymd(d)] = { hr: { range: 5, v: Array.from({ length: 288 }, (_, k) => (k < 84 ? (off ? 66 : 58) : 72)) },
              hrv: Array.from({ length: 48 }, (_, k) => (k < 14 ? (off ? 36 : 50) : 0)),
              temp: Array.from({ length: 14 }, (_, k) => [k, off ? 34.8 : 34.0]),
              o2h: off ? [[2, 86, 92], [3, 88, 93]] : [] };
          }
          localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: days, device: { id: 'x', name: 'COLMI Ring 2', ok: 1 } }));
        })'''
        page.evaluate(seed + '(10)'); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.is_visible('#lookBox') and page.inner_text('#lookH') == 'Your body may be fighting something', 'warmer skin, a higher resting heart rate and a lower HRV together: says the body may be fighting something')
        look = page.inner_text('#lookBox')
        check('1.4 °F warmer' in look and '8 beats above' in look and '28% below' in look, 'and by how much, against the usual (' + look.replace('\n', ' ') + ')')
        check('a day or two before a cold' in look and "isn't a diagnosis" in look and 'doctor' in look, 'with what it can mean, that it is not a diagnosis, and when to ask a doctor')
        check('under 90% in 2 hours' in look, 'and names blood oxygen under 90% for two hours')
        check('About blood oxygen: a ring can read low when it sits loose' in look, 'with why a ring can read low, apart from the cold signs')
        check(page.is_hidden('#learnNote'), 'with ten nights of history it no longer says it is learning')
        page.wait_for_function("() => { const h = JSON.parse(localStorage.getItem('tl.ring') || '{}'); return !!(h.look && h.look.items); }", timeout=5000)
        kept = page.evaluate("JSON.parse(localStorage.getItem('tl.ring'))")
        lk = kept.get('look') or {}
        check(lk.get('h') == 'Your body may be fighting something' and len(lk.get('items', [])) == 4 and 'a day or two before a cold' in lk.get('note', '') and lk.get('warn', '').startswith('About blood oxygen'),
              "and keeps the same words for The Landing's Health card (" + json.dumps(lk)[:120] + ')')
        check(sum(1 for d in kept['days'].values() if d.get('sum')) == 11, "with a summary of every day kept, for the card's usual")
        check(' above usual' in page.locator('.stat', has_text='Skin, overnight').inner_text(), 'the skin temperature tile gives the change from the usual')
        beside = [' '.join(page.locator('.stat', has_text=n).inner_text().split()) for n in ('Resting', 'HRV, overnight')]
        check(all(re.search(r' (bpm|ms) usual \d+$', x) for x in beside), 'and resting heart rate and HRV stand beside their usual (' + '; '.join(beside) + ')')
        if a.shots:
            page.screenshot(path=os.path.join(a.shots, 'health-look.png'), full_page=True)
        page.evaluate(seed + '(2)'); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.is_visible('#learnNote') and '2 of 5 nights' in page.inner_text('#learnNote'), 'with two nights of history it says it is learning your usual (' + page.inner_text('#learnNote') + ')')
        check('fighting something' not in (page.inner_text('#lookBox') if page.is_visible('#lookBox') else ''), 'and compares nothing yet')
        page.wait_for_function("() => Object.values(JSON.parse(localStorage.getItem('tl.ring') || '{}').days || {}).some(d => d.sum)", timeout=5000)
        lk = page.evaluate("JSON.parse(localStorage.getItem('tl.ring')).look") or {}
        check(lk.get('h') == 'Worth a look' and len(lk.get('items', [])) == 1 and lk['items'][0].startswith('Blood oxygen dipped'), 'and keeps only the blood oxygen line for the card, which needs no usual (' + json.dumps(lk)[:100] + ')')
        check(not errors, 'no errors comparing nights' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a ring that logs every half hour (Josh's does) ----------
        ctx, page, errors = open_page(browser, base, {})
        page.evaluate('''(() => {
          const pad = x => String(x).padStart(2, '0'), ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          const days = {};
          for (let i = 0; i <= 10; i++) {
            const d = new Date(); d.setDate(d.getDate() - i);
            /* a reading every sixth five-minute slot: 61 and 62 by turns overnight (67 and 68 on the last night), 75 by day */
            days[ymd(d)] = { hr: { range: 5, v: Array.from({ length: 288 }, (_, k) => (k % 6 ? 0 : k < 84 ? (i === 0 ? 67 : 61) + (k % 12 ? 1 : 0) : 75)) } };
          }
          localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: days, device: { id: 'x', name: 'COLMI Ring 2', ok: 1 } }));
        })()''')
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        rests = page.evaluate('(() => { const H = window.LandingHealth, d = Object.keys(H.history().days).sort(); return [H.summary(d[d.length - 1]).rest, H.summary(d[0]).rest]; })()')
        check(rests == [67, 61], 'a ring that logs every half hour still gives a resting heart rate: its lowest half-hourly reading (' + str(rests) + ')')
        page.click('#howBox > summary')
        path = page.get_attribute('#dayChart path.chart-l', 'd') or ''
        check(path.count('M') == 1 and path.count('L') > 40 and page.locator('#dayChart circle.chart-pt').count() == 0 and 'every 30 minutes' in words(page, '#dayHow'), 'its day is drawn as one line, not loose dots, and called what it is (' + words(page, '#dayHow')[:60] + ')')
        look = page.inner_text('#lookBox') if page.is_visible('#lookBox') else ''
        check('resting heart rate was 6 beats above your usual' in look, 'and a night with it higher than usual is noticed (' + look.replace('\n', ' ')[:80] + ')')
        page.evaluate('''(() => { const h = JSON.parse(localStorage.getItem('tl.ring')); const k = Object.keys(h.days).sort().pop();
          h.days[k].hr.v = h.days[k].hr.v.map((x, i) => (i === 0 || i === 6 ? x : 0)); localStorage.setItem('tl.ring', JSON.stringify(h)); })()''')
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.evaluate('(() => { const H = window.LandingHealth, d = Object.keys(H.history().days).sort(); return H.summary(d[d.length - 1]).rest; })()') is None, 'but two readings in a day are not enough to call one resting')
        page.evaluate('''(() => { const h = JSON.parse(localStorage.getItem('tl.ring')); delete h.days[Object.keys(h.days).sort().pop()]; localStorage.setItem('tl.ring', JSON.stringify(h)); })()''')
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.is_hidden('#stats') and page.is_hidden('#chartSec') and 'Connect your ring to fill this in' in page.inner_text('#dayNote') and page.is_visible('#week7'), 'a day with nothing in it says so, with no empty tiles or charts')
        page.locator('#week7 button').nth(5).click()
        check(page.is_visible('#stats') and page.is_visible('#chartSec') and page.locator('#dayChart path.chart-l').count() == 1, 'and the day before it still has its own')
        check(not errors, 'no errors with a half-hourly log' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- the sleep score, and how steady bedtime is ----------
        # Eastern time on both pages, so Health's days (the phone's own clock) are the card's days
        sctx = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2, timezone_id='America/New_York')
        sctx.add_init_script('window.__LANDING_TEST__ = ' + json.dumps({'noSW': True}) + '; window.__MOCK_RING__ = {};\n' + MOCK)
        page = sctx.new_page(); errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base + 'health.html'); page.wait_for_function('() => !!window.LandingHealth')
        nights = '''(n => {
          const pad = x => String(x).padStart(2, '0'), ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          const days = {};
          for (let i = 0; i <= n; i++) {
            const d = new Date(); d.setDate(d.getDate() - i);
            /* stages: light 2, deep 3, REM 4, awake 5. Every night 11 PM, 7 hours asleep, 10 minutes awake; the last one
               began at 12:30 AM, 5 h 30 m asleep, 25 minutes awake */
            days[ymd(d)] = i === 0 ? { sleep: { start: 30, end: 385, st: [[2, 150], [3, 60], [5, 25], [4, 60], [2, 60]] } }
              : { sleep: { start: -60, end: 370, st: [[2, 200], [3, 80], [5, 10], [4, 70], [2, 70]] } };
          }
          localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: days, device: { id: 'x', name: 'COLMI Ring 2', ok: 1 } }));
        })'''
        page.evaluate(nights + '(10)'); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_selector('#sleepScore', state='visible', timeout=5000)
        sc = words(page, '#sleepScore')
        check(sc.startswith("Sleep score 63 Attention Sleep time 16 of 40 Falling asleep 10 of 20 Deep 14 of 15 REM 14 of 15 Awake 9 of 10 The ring couldn't tell how long falling asleep took"), 'Health gives last night a sleep score, its word, and what it was made of (' + sc + ')')
        bars = page.evaluate("[...document.querySelectorAll('#sleepScore .meters i')].map(i => Math.round(parseFloat(getComputedStyle(i, '::before').width) / i.getBoundingClientRect().width * 100))")
        check(bars == [40, 50, 93, 93, 90], 'with a bar for each part, as full as its points (' + str(bars) + ')')
        st = words(page, '#sleepSteady')
        check(st == 'You fell asleep 1 h 30 m later than usual. Past 7 nights: you fell asleep between 11:00 PM and 12:30 AM, 1 h 30 m apart.', 'how far from the usual time sleep began, and how far the week\'s bedtimes spread (' + st + ')')
        check('slept 5 h 30 m, score 63' in row(page, 0) and 'slept 7 h 00 m, score 78' in row(page, 1), 'This week gives each night its score (' + row(page, 0) + '; ' + row(page, 1) + ')')
        if a.shots: page.locator('#sleepBox').screenshot(path=os.path.join(a.shots, 'health-sleep-score.png'))
        page.wait_for_function("() => Object.values(JSON.parse(localStorage.getItem('tl.ring') || '{}').days || {}).some(d => d.sum && d.sum.sleepStart != null)", timeout=5000)
        kept = page.evaluate("JSON.parse(localStorage.getItem('tl.ring'))")
        last = kept['days'][max(kept['days'])]['sum']
        check(last.get('slept') == 330 and last.get('sleepStart') == 30 and last.get('sleepEnd') == 385 and last.get('awake') == 25 and last.get('deep') == 60 and last.get('rem') == 60,
              "Health keeps when each night began and ended, the minutes awake, and deep and REM sleep, for the card (" + json.dumps(last) + ')')
        # the card, from what Health kept, gives the same score
        docs, edition, _, key, _ = landing_seed()
        cctx = browser.new_context(viewport={'width': 412, 'height': 915}, timezone_id='America/New_York')
        cctx.add_init_script(seed_script(key, edition, kept))
        cpage = cctx.new_page(); cerr = []
        cpage.on('pageerror', lambda e: cerr.append(str(e)))
        cpage.goto(base + 'index.html#checkin'); cpage.wait_for_selector('#ciRg + .card .hw-k', timeout=10000)
        cv = cpage.locator('#ciRg + .card .hw-k').first.inner_text()
        cn = cpage.locator('#ciRg + .card .hw-note').first.inner_text()
        check('63 Attention, last night' in cv and cn == "Last night: sleep time 16 of 40, falling asleep 10 of 20 (the ring couldn't tell), deep 14 of 15, REM 14 of 15, awake 9 of 10.", 'and the Health card gives the same score from what Health kept (' + cv.replace('\n', ' ') + ' / ' + cn + ')')
        check(not cerr, 'no errors on the card' + ('' if not cerr else ': ' + ' | '.join(cerr[:3])))
        cctx.close()
        page.evaluate(nights + '(1)'); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_selector('#sleepScore', state='visible', timeout=5000)
        check(words(page, '#sleepScore').startswith('Sleep score 63 Attention '), 'with one night before it, Health already scores the night (' + words(page, '#sleepScore')[:40] + ')')
        check(page.is_hidden('#sleepSteady'), 'and says nothing about bedtimes yet')
        check(not errors, 'no errors scoring sleep' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        sctx.close()

        # ---------- a ring with no temperature sensor and an older firmware with no HRV ----------
        ctx, page, errors = open_page(browser, base, {'noTemp': True, 'noHrv': True})
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=25000)
        page.wait_for_timeout(500)
        page.click('#setFold > summary')
        check('no temperature sensor' in page.inner_text('#tempNote') and not page.is_enabled('#tempAuto'), 'a ring with no temperature sensor: says so under The ring')
        check("didn't answer about HRV" in page.inner_text('#hrvNote'), 'a ring with no HRV: says so too')
        st = page.evaluate('window.__ringState')
        check(st['hrvAsks'] == [] and [0xbc, 0x25] not in [x[:2] for x in st['bigAsks']], 'and asks for no HRV log or skin temperature it does not have')
        check('Skin' not in page.inner_text('#stats') and 'HRV' not in page.inner_text('#stats'), 'and shows no tiles for them')
        check(not errors, 'no errors without temperature or HRV' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a ring that sends its days of skin temperature another way ----------
        # Whichever way they come, every day is read, and nothing is asked for twice.
        for way, asks, how in (('', [255], 'an answer for each day, as the real rings do'), ('together', [255], 'all days in one answer'), ('finished', [255, 0], 'today only when asked for it'), ('one', [255, 2, 1, 0], 'one day for each request')):
            ctx, page, errors = open_page(browser, base, {'tempWay': way})
            page.evaluate("navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }")
            page.click('#bConnect')
            page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=25000)
            page.evaluate("document.getElementById('bCopy').click()"); page.wait_for_function('() => !!window.__copied', timeout=3000)
            heard = [x for x in page.evaluate('window.__copied').split('\n') if x.startswith('big in  bc 25')]
            check(heard and all(re.fullmatch(r'big in  bc 25 \w\w 00 9a bc 0\d 1e … \(\d+ bytes\)', x) for x in heard), how + ': the details for Claude list an answer by how it begins, without its readings (' + str(heard[-1:]) + ')')
            skins = page.evaluate("(() => { const h = window.LandingHealth.history(), d = Object.keys(h.days).sort(); return d.map(k => (h.days[k].temp || []).map(q => q[0])); })()")
            check(len(skins) == 4 and skins[:3] == [list(range(48))] * 3 and skins[3] == list(range(len(skins[3]))), how + ': skin temperature still comes in for every day (' + str([len(x) for x in skins]) + ' readings a day)')
            sent = [x[6] for x in page.evaluate('window.__ringState.bigAsks') if x[1] == 0x25]
            check(sent[:len(asks)] == asks and len(sent) % len(asks) == 0, how + ': it asks for what is missing and nothing else (' + str(sent) + ')')
            check(not errors, 'no errors reading ' + how + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()

        # ---------- a ring that wasn't read for a few days ----------
        # The phone last read the ring four days ago, just after noon. The ring kept logging, and keeps a week of it, day by
        # day: everything since then comes in, and once a day is in full it isn't asked for again.
        away = '''(() => {
          const pad = x => String(x).padStart(2, '0'), ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          const day = i => { const d = new Date(); d.setDate(d.getDate() - i); return ymd(d); };
          const till = (n, all, v) => Array.from({ length: all }, (_, k) => (k < n ? v : 0));
          localStorage.setItem('tl.ring', JSON.stringify({ v: 1, device: { id: 'mock-ring-1', name: 'COLMI Ring 2', ok: 1 }, prefs: { autoLive: true, hrvAuto: true, stressAuto: true, tempAuto: true },
            days: { [day(4)]: { hr: { range: 5, v: till(151, 151, 70) }, steps: till(13, 24, 100), meters: till(13, 24, 70), kcal: till(13, 24, 4), stress: till(25, 48, 30), hrv: till(25, 48, 40) } } }));
        })()'''
        HAS = '''(() => { const h = window.LandingHealth.history(), out = [];
          const pad = x => String(x).padStart(2, '0'), ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          const last = a => { const v = (a || []).map((x, i) => (x > 0 ? i : -1)).filter(i => i >= 0); return v.length ? v[v.length - 1] : -1; };
          for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const x = h.days[ymd(d)] || {};
            out.push([i, last(x.hr && x.hr.v), last(x.steps), last(x.stress), last(x.hrv)]); }
          return out; })()'''
        WHOLE = [287, 21, 47, 47]        # the last five minutes of heart rate, the last hour with steps, the last half hour of stress and HRV
        ring = {'name': 'COLMI Ring 2', 'keeps': 7, 'allOn': True, 'ringFields': ['sleep', 'hrv', 'stress', 'temp']}
        ctx, page, errors = open_page(browser, base, ring)
        page.evaluate(away); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        check(page.evaluate(HAS)[2] == [4, 150, 12, 24, 24], 'before: the day it was last read stops at half past twelve (' + str(page.evaluate(HAS)[2]) + ')')
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
        got = page.evaluate(HAS)
        check(got[2] == [4] + WHOLE, 'the rest of that day comes in: heart rate, steps, stress and HRV to the end of it (' + str(got[2]) + ')')
        check(got[:6] == [[i] + WHOLE for i in (6, 5, 4, 3, 2, 1)], 'and so does every other day the ring still keeps (' + str(got[:6]) + ')')
        st = page.evaluate('window.__ringState')
        check(st['heartAsks'] == st['stepAsks'] == [0, 1, 2, 3, 4, 5, 6] and st['stressAsks'] == [0, 1, 2, 3, 4, 5, 6] and st['hrvAsks'] == [0, 1, 2, 3, 4, 5, 6], 'the newest days first, each asked for once (' + str(st['heartAsks']) + ', stress ' + str(st['stressAsks']) + ')')
        page.wait_for_function("() => new Set(window.__sent.map(x => x.path)).size >= 7", timeout=8000)
        docs = {x['data']['day']: x['data'] for x in page.evaluate('window.__sent')}
        four = docs[sorted(docs)[2]]
        check(len(docs) == 7 and len(four['hr']) == 288 and len(four['stress']) == len(four['hrv']) == 48, 'Claude gets all seven days, that one whole (' + str(len(docs)) + ' days, ' + str(len(four['stress'])) + ' half hours of stress)')
        why = [landing_sync.check_op({'id': 'testtesttest', 'ts': int(__import__('time').time() * 1000), 'w': 'set', 'p': 'ring/' + d, 'd': docs[d]}, {}) for d in sorted(docs)]
        check(why == [None] * 7, "and the run's tool takes every one of them (" + str([w for w in why if w]) + ')')
        # the ring drops out and comes back: only the last three days are asked for again
        page.evaluate('window.__ringState.heartAsks.length = 0; window.__mockDrop()')
        page.wait_for_function("() => window.__ringState.heartAsks.length >= 3 && document.getElementById('what').textContent === 'Live'", timeout=30000)
        again = page.evaluate('window.__ringState.heartAsks')
        check(again == [0, 1, 2], "next time the days it has in full aren't asked for again (" + str(again) + ')')
        check(not errors, 'no errors reading a ring after a few days away' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()
        # the connection breaks off while the older days come in: the next one brings what was left over
        ctx, page, errors = open_page(browser, base, ring)
        page.evaluate(away); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.click('#bConnect')
        page.wait_for_function("() => window.__ringState.heartAsks.indexOf(4) >= 0", timeout=30000)
        page.evaluate('window.__mockDrop()')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
        got = page.evaluate(HAS); st = page.evaluate('window.__ringState')
        check(got[:6] == [[i] + WHOLE for i in (6, 5, 4, 3, 2, 1)], 'when the connection breaks off halfway, the next one brings the days left over (' + str(got[:6]) + ')')
        check(st['heartAsks'][:5] == [0, 1, 2, 3, 4] and st['heartAsks'][5:] == [0, 1, 2, 3, 4, 5, 6], 'a day counts as read only when the connection held to the end (' + str(st['heartAsks']) + ')')
        ctx.close()
        # a ring that knows only today's stress: its answer never lands on another day, and it isn't asked over and over
        ctx, page, errors = open_page(browser, base, dict(ring, stressToday=True))
        page.evaluate("navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }")
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
        got = page.evaluate(HAS); st = page.evaluate('window.__ringState')
        check([x[3] for x in got[:6]] == [-1] * 6 and [x[1:3] for x in got[:6]] == [WHOLE[:2]] * 6, "a ring that answers with today's stress whatever the day: none of it lands on an earlier day (" + str([x[3] for x in got]) + ')')
        page.evaluate("document.getElementById('bCopy').click()"); page.wait_for_function('() => !!window.__copied', timeout=3000)
        told = page.evaluate('window.__copied')
        check('stress on (days ago: 1 says 0, 2 says 0, 3 says 0, 4 says 0, 5 says 0, 6 says 0)' in told and 'logs yes (6 of the 6 days before today in full)' in told, 'the details for Claude say what the ring answered (' + next((x[:110] for x in told.split('\n') if x.startswith('By itself')), '') + ')')
        check(not errors, 'no errors with such a ring' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()
        # a day whose heart rate breaks off halfway: asked for again next time, but not forever
        def asks_after_a_drop(page):
            page.evaluate('window.__ringState.heartAsks.push(-1); window.__mockDrop()')      # -1 marks the drop
            page.wait_for_function("() => { const a = window.__ringState.heartAsks; return a.lastIndexOf(2) > a.lastIndexOf(-1) && document.getElementById('what').textContent === 'Live'; }", timeout=30000)
            a = page.evaluate('window.__ringState.heartAsks')
            return a[len(a) - a[::-1].index(-1):]
        for times, how in ((1, 'an answer cut short'), (9, 'a ring that always cuts a day short')):
            ctx, page, errors = open_page(browser, base, dict(ring, cutShort=[5, times]))
            page.click('#bConnect')
            page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=30000)
            first = page.evaluate(HAS)[1]
            second = asks_after_a_drop(page); then = page.evaluate(HAS)[1]; third = asks_after_a_drop(page)
            check(first[1] < 130 and first[2:] == WHOLE[1:] and second == [0, 1, 2, 5] and third == [0, 1, 2], how + ': that day is asked for once more, and then left alone (' + str(second) + ', then ' + str(third) + ')')
            check(then[1] == (WHOLE[0] if times == 1 else first[1]), 'and ' + ('the rest of it comes in' if times == 1 else 'what came of it stays') + ' (' + str(first[1]) + ', then ' + str(then[1]) + ' of 287)')
            check(not errors, 'no errors with ' + how + ('' if not errors else ': ' + ' | '.join(errors[:3])))
            ctx.close()

        # ---------- a ring that measures blood oxygen only when asked the plain way ----------
        ctx, page, errors = open_page(browser, base, {'name': 'COLMI Ring 2', 'ring2': True, 'o2Plain': True}, test={'o2Try': 9000})
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=25000)
        page.click('#bSpo2')
        page.wait_for_function("() => /Blood oxygen \\d+%/.test(document.getElementById('say').textContent)", timeout=40000)
        ox = [x for x in page.evaluate('window.__ringState.liveStarts') if x[0] == 3]
        check(ox == [[3, 0x25], [3, 1]], 'when the first way gives nothing, it asks the plain way and gets a reading (' + str(ox) + ')')
        check(page.evaluate('window.LandingHealth.history().prefs.o2How') == 1, 'and remembers the way that worked')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=25000)
        page.click('#bSpo2')
        page.wait_for_function("() => /Blood oxygen \\d+%/.test(document.getElementById('say').textContent) && window.__ringState.liveStarts.filter(x => x[0] === 3).length === 3", timeout=40000)
        ox = [x for x in page.evaluate('window.__ringState.liveStarts') if x[0] == 3]
        check(ox[-1] == [3, 1], 'next time it asks that way first')
        check(not errors, 'no errors asking for blood oxygen two ways' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- a ring with no large-data channel, and no blood oxygen reading at all ----------
        ctx, page, errors = open_page(browser, base, {'noBig': True, 'o2Never': True}, test={'o2Try': 5000})
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=25000)
        check(page.inner_text('#sleepNone') == "This ring didn't share its sleep." and page.is_hidden('#sleepBox'), 'a ring with no large-data channel says it shared no sleep, and the rest works')
        page.click('#bSpo2')
        page.wait_for_function("() => /Copy the details/.test(document.getElementById('say').textContent)", timeout=30000)
        check(True, 'no blood oxygen reading either way: it says so, and points to Copy the details')
        det = page.inner_text('#details')
        check('The last blood oxygen try' in det, 'the ring details keep the last blood oxygen try')
        det = page.text_content('#details')
        check('69 03 25' in det and '69 03 01' in det and '(×' in det, 'with what went back and forth, repeats counted')
        check(not errors, 'no errors without a large-data channel' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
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
        check('Chrome remembers your ring' in page.inner_text('#autoNote') and page.is_hidden('#flagsBox'), 'and The ring says Chrome remembers it (' + page.inner_text('#autoNote') + ')')
        check('at this opening: Chrome had the ring' in page.text_content('#details'), 'and the details say Chrome had it at this opening')
        check(not errors, 'no errors in dark mode' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()

        # ---------- what Chrome did with the ring between openings, said plainly ----------
        known = "localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: {}, device: { id: 'mock-ring-1', name: 'COLMI Ring 2', ok: 1 } }))"
        ctx, page, errors = open_page(browser, base, {'noGetDevices': True, 'name': 'COLMI Ring 2'})
        page.evaluate(known); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => /pick it up again/.test(document.getElementById('say').textContent)", timeout=5000)
        check(page.is_visible('#flagsBox') and 'each time' in page.inner_text('#autoNote'), "with Chrome's test settings off: one pick each opening, and the steps to never pick again")
        check("can't look rings up again" in page.text_content('#details'), 'and the details say Chrome can\'t look rings up')
        ctx.close()
        ctx, page, errors = open_page(browser, base, {'name': 'COLMI Ring 2'})
        page.evaluate(known); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => /that is the last time/.test(document.getElementById('say').textContent)", timeout=5000)
        check('Pick your ring once more' in page.inner_text('#autoNote') and page.is_hidden('#flagsBox'), 'with the settings on and no pick since: asks for one last pick (' + page.inner_text('#say') + ')')
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(page.evaluate('window.LandingHealth.history().keep.at') > 0 and 'Picked.' in page.inner_text('#autoNote'), 'that pick is noted as the one Chrome should keep')
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => /didn't keep your ring/.test(document.getElementById('say').textContent)", timeout=5000)
        check("isn't keeping your ring" in page.inner_text('#autoNote') and '1 time so far' in page.inner_text('#autoNote') and page.is_visible('#flagsBox'), 'when Chrome loses it anyway, it says so and shows the settings again (' + page.inner_text('#autoNote') + ')')
        check('lost since a pick: 1' in page.text_content('#details'), 'and the details count it')
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => /didn't keep your ring/.test(document.getElementById('say').textContent)", timeout=5000)
        check(page.evaluate('window.LandingHealth.history().keep.lost') == 1, 'opening again without a pick does not count it twice')
        check(page.evaluate('window.__btRequests.length') == 0, 'and none of this opens Chrome\'s list by itself')
        check(not errors, 'no errors saying what Chrome kept' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()
        # Chrome remembers the ring under a new id: the page knows it by its name
        ctx, page, errors = open_page(browser, base, {'remembered': True})
        page.evaluate("localStorage.setItem('tl.ring', JSON.stringify({ v: 1, days: {}, device: { id: 'an-older-id', name: 'R02_A1B2', ok: 1 } }))")
        page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(page.evaluate('window.__btRequests.length') == 0, 'a remembered ring with a new id from Chrome still connects by itself, known by its name')
        ctx.close()
        # Chrome remembers the ring but can't look for it (no watching): Connect then opens the list, which does
        ctx, page, errors = open_page(browser, base, {'remembered': True, 'outOfRange': True})
        page.evaluate(known); page.reload(); page.wait_for_function('() => !!window.LandingHealth')
        page.wait_for_function("() => /couldn't reach it/.test(document.getElementById('say').textContent)", timeout=8000)
        check(True, "a remembered ring Chrome can't reach: says so, and to pick it in the list")
        page.evaluate('window.__mockRange(true)')
        page.click('#bConnect')
        page.wait_for_function("() => document.getElementById('what').textContent === 'Live'", timeout=20000)
        check(page.evaluate('window.__btRequests.length') == 1, 'and Connect opens Chrome\'s list, which finds it')
        check(not errors, 'no errors reaching a remembered ring' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
        ctx.close()
        # ---------- The Landing's own Health card, and Health over the page ----------
        main_card(browser, base)
        over_the_page(browser, base)
        week_card(browser, base, a.shots)
        quiet_read(browser, base)
        browser.close()
    httpd.shutdown()
    print(('%d problems' % len(FAILS)) if FAILS else 'all Health checks passed')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
