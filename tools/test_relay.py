#!/usr/bin/env python3
"""Check the move of the phone's taps to a private relay address (December 2026), end to end, with the app's real
code in a real browser, the site's real copy script and the run's real tool, around a pretend relay and a pretend
copy of the site.

The first address was also written in the site's public settings. The private one is made from the key, so only the
owner's devices, the run and the site's locked GitHub secret (TAP_ADDRESS) know it. The site's copy carries only a
short check of it. Checked here:
- the app, the run's tool and the page all make the same private address and check from the same key;
- until the site's copy shows that check, taps go to the first address (nothing would keep them past 12 hours on the
  private one yet), and the app shows the one GitHub step; a wrong check changes nothing;
- once the copy shows the check, taps go to the private address, every tap of ours the copy doesn't hold yet goes
  out again there at once, the step goes away, and that survives a reload; both addresses are read for two weeks,
  then only the private one; linking a different key starts over;
- the copy script keeps the copy and adds editions without the secret, reads the private address with it, publishes
  the check, never the address, and counts a new check as a change worth publishing;
- the run's tool reads taps from both addresses, says which one the phone is on, and sends a fallback edition to it.

Needs: pip install playwright cryptography, and Chrome or Chromium. Run: python3 tools/test_relay.py"""
import base64, datetime, gzip, http.server, json, os, shutil, subprocess, sys, tempfile, threading, time, urllib.parse

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check, chrome  # noqa: E402
from test_carry import seed  # noqa: E402
import landing_sync  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
SITE_DIR = os.path.join(HERE, '..', 'site')
TOOL = os.path.join(HERE, 'landing_sync.py')
MERGE = os.path.join(HERE, 'merge_sync.py')

# ---------- a pretend relay (ntfy's two calls) and a pretend live copy of the site, on the app's own origin ----------
STATE = {'relay': {}, 'copy': None, 'posts': [], 'gets': [], 'lock': threading.RLock()}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=SITE_DIR, **k)
    def log_message(self, *a): pass

    def send_body(self, code, body, kind='application/json'):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(data)

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith('/relay/') and path.endswith('/json'):
            topic = path[len('/relay/'):-len('/json')]
            with STATE['lock']:
                STATE['gets'].append(topic)
                lines = [json.dumps({'event': 'message', 'time': t, 'message': m}) for t, m in STATE['relay'].get(topic, [])]
            return self.send_body(200, '\n'.join(lines) + ('\n' if lines else ''), 'application/x-ndjson')
        if path == '/copy/data/sync.json':
            with STATE['lock']: copy = STATE['copy']
            return self.send_body(404, '{}') if copy is None else self.send_body(200, json.dumps(copy))
        if path == '/edition.json': return self.send_body(404, '{}')
        return super().do_GET()

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode()
        if not path.startswith('/relay/'): return self.send_body(404, '{}')
        topic = path[len('/relay/'):]
        with STATE['lock']:
            STATE['relay'].setdefault(topic, []).append((int(time.time()), body)); STATE['posts'].append(topic)
        return self.send_body(200, json.dumps({'id': 'x', 'event': 'message'}))


def reset(copy=None):
    with STATE['lock']: STATE['relay'].clear(); STATE['posts'].clear(); STATE['gets'].clear(); STATE['copy'] = copy


def posted(topic):
    with STATE['lock']: return [json.loads(m) for t, m in STATE['relay'].get(topic, [])]


def wait_until(fn, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if fn(): return True
        time.sleep(0.1)
    return fn()


def opened(key, envs):
    """The op groups these envelopes hold, opened with the key: {group id: op}."""
    out = {}
    for g, raw in landing_sync.open_groups(key, envs, 'o'):
        try: out[g] = json.loads(raw.decode())
        except Exception: pass
    return out


# ---------- the app ----------
def open_app(browser, base, raw, moved=None, clipboard=True):
    today = datetime.date.today().isoformat()
    edition = {'sid': 'S1', 'asOf': datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'), 'folded': [],
               'docs': {'days/' + today: {'date': today, 'long': 'Today', 'edition': 'Morning edition', 'today': [], 'areas': {}}, 'meta/config': {}}}
    test = {'noSW': True, 'relay': base + 'relay/', 'archive': base + 'copy/data/sync.json', 'edition': base + 'edition.json'}
    init = ('window.__LANDING_TEST__ = ' + json.dumps(test) + ';'
            'if (!localStorage.getItem("tl.key")) {'
            ' localStorage.setItem("tl.key", ' + json.dumps(json.dumps(raw)) + ');'
            ' localStorage.setItem("tl.base", ' + json.dumps(json.dumps(edition)) + ');'
            + (' localStorage.setItem("tl.moved", ' + json.dumps(json.dumps(moved)) + ');' if moved else '') + '}')
    ctx = browser.new_context(viewport={'width': 412, 'height': 915})
    if clipboard: ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base.rstrip('/'))
    ctx.add_init_script(init)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base + 'index.html#horizon')
    page.wait_for_function('() => window.LandingApp && window.LandingApp.status().linked', timeout=15000)
    return ctx, page, errors


def tap(page, n):
    page.evaluate('async n => { const db = await window.claude.use("db"); await db.doc("inbox/t" + n).set({ text: "note " + n, handled: false, at: new Date().toISOString() }); }', n)


def sync(page):
    page.evaluate('() => window.LandingApp.sync()')


def card_text(page):
    try: page.wait_for_selector('#apH', timeout=8000)
    except Exception: return ''
    return page.inner_text('#view-horizon')


def app_checks(browser, base):
    raw = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    key = landing_sync.Key(raw)
    reset(copy={'v': 1, 'events': []})
    ctx, page, errors = open_app(browser, base, raw)

    check(page.evaluate('() => window.LandingApp.tapAddress()') == key.topic2, 'the app and the run make the same private address from the key')
    check(key.topic2 != key.topic and len(key.topic2) == 32 and key.topic2.startswith('tl'), 'the private address is a new one, 32 characters')
    check(wait_until(lambda: key.topic in STATE['gets'] and key.topic2 in STATE['gets']), 'before the move the app reads both addresses')
    check(page.evaluate('() => window.LandingApp.status().address') == 'first', 'before the site has the private address, the app stays on the first')

    tap(page, 1)
    check(wait_until(lambda: len(posted(key.topic)) == 1), 'a tap before the move goes to the first address')
    check(posted(key.topic2) == [], '... and nothing goes to the private one yet')
    first_tap = posted(key.topic)[0]['g'] if posted(key.topic) else ''
    check(first_tap and first_tap in opened(key, posted(key.topic)), 'that tap opens with the key')

    text = card_text(page)
    check('One step on GitHub makes your taps' in text and 'TAP_ADDRESS' in text, 'This device shows the one GitHub step, naming the secret TAP_ADDRESS')
    check(page.locator('a[href="https://github.com/Hectrvictorious/the-landing/settings/secrets/actions/new"]').count() == 1, 'Open GitHub goes straight to the new-secret form')
    page.locator('button[data-act="tapcopy"]').first.click()
    clip = ''
    try: clip = page.evaluate('() => navigator.clipboard.readText()')
    except Exception: pass
    field = page.locator('input.link-out')
    shown = field.first.input_value() if field.count() else ''
    check(clip == key.topic2 or shown == key.topic2, 'Copy the address gives exactly the private address (clipboard, or the box when copying is refused)')
    check(raw not in page.inner_text('body') and key.topic not in page.inner_text('body'), 'the page never shows the key or the first address')

    # A copy that says it has some other address changes nothing.
    with STATE['lock']: STATE['copy'] = {'v': 1, 'relay': '0123456789abcdef', 'events': []}
    sync(page); time.sleep(0.5)
    check(page.evaluate('() => window.LandingApp.status().address') == 'first', 'a copy with a different check does not move the taps')

    # The copy shows the right check: the app moves, and the tap the copy doesn't hold goes out again on the private address.
    with STATE['lock']: STATE['copy'] = {'v': 1, 'relay': key.check, 'events': []}
    sync(page)
    check(wait_until(lambda: page.evaluate('() => window.LandingApp.status().address') == 'private'), 'once the copy shows the check, the app moves to the private address')
    check(wait_until(lambda: first_tap in opened(key, posted(key.topic2))), 'the tap the copy did not hold yet goes out again at once, on the private address')
    page.evaluate('() => new Promise(r => setTimeout(r, 300))')
    text = card_text(page)
    check('One step on GitHub' not in text and 'to a private address' in text, 'the GitHub step goes away and the card says taps go to a private address')

    before = len(posted(key.topic))
    tap(page, 2)
    check(wait_until(lambda: len(opened(key, posted(key.topic2))) == 2), 'a tap after the move goes to the private address')
    check(len(posted(key.topic)) == before, '... and not to the first one')

    # A tap the copy already holds is not sent again.
    with STATE['lock']:
        held = [e for e in posted(key.topic2)]
        STATE['copy'] = {'v': 1, 'relay': key.check, 'events': held}
    n = len(posted(key.topic2)); sync(page); time.sleep(0.8)
    check(len(posted(key.topic2)) == n, 'taps the copy holds are not sent again')

    with STATE['lock']: STATE['gets'].clear()
    page.reload(); page.wait_for_function('() => window.LandingApp && window.LandingApp.status().linked', timeout=15000)
    check(page.evaluate('() => window.LandingApp.status().address') == 'private', 'the move is remembered after a reload')
    check(wait_until(lambda: key.topic in STATE['gets'] and key.topic2 in STATE['gets']), 'for two weeks after the move both addresses are still read')
    check(not errors, 'no errors in the app' + (': ' + '; '.join(errors[:3]) if errors else ''))
    ctx.close()

    # Two weeks on, only the private address is read.
    reset(copy={'v': 1, 'relay': key.check, 'events': []})
    long_ago = int((time.time() - 15 * 86400) * 1000)
    ctx, page, errors = open_app(browser, base, raw, moved=long_ago)
    check(wait_until(lambda: key.topic2 in STATE['gets']), 'two weeks after the move the private address is read')
    time.sleep(0.5)
    check(key.topic not in STATE['gets'], '... and the first one no longer is')

    # Linking a different key starts over: its own private address, not moved until the copy shows its check.
    raw2 = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    key2 = landing_sync.Key(raw2)
    page.evaluate('link => window.LandingApp.link(link)', base + 'index.html#join=' + raw2)
    page.wait_for_function('k => window.LandingApp && window.LandingApp.tapAddress() === k', arg=key2.topic2, timeout=15000)
    check(page.evaluate('() => window.LandingApp.status().address') == 'first', 'a newly linked key starts on its first address again')
    check(not errors, 'no errors after relinking' + (': ' + '; '.join(errors[:3]) if errors else ''))
    ctx.close()


# ---------- the site's copy script ----------
def merge(base, out, topic=None, edition=None):
    env = dict(os.environ, SYNC_FP=FP_HOLDER['fp'], SITE_URL=base + 'copy/', RELAY_URL=base + 'relay/', EDITION_FILE=edition or '')
    env.pop('SYNC_TOPIC', None)
    if topic is not None: env['SYNC_TOPIC'] = topic
    r = subprocess.run([sys.executable, MERGE, out], capture_output=True, text=True, env=env, timeout=120)
    return r


FP_HOLDER = {}


def merge_checks(base):
    raw, docs = seed(); key = landing_sync.Key(raw); FP_HOLDER['fp'] = key.fp
    now = int(time.time() * 1000)
    op = lambda g: landing_sync.seal_group(key, 'o', json.dumps({'id': g, 'ts': now, 'w': 'upd', 'p': 'loops/l2', 'd': {'status': 'open'}}).encode(), g, now)
    ed = landing_sync.seal_group(key, 's', gzip.compress(json.dumps({'v': 1, 'sid': 'Sabc12345', 'asOf': 'x', 'folded': [], 'docs': {}}).encode()), 'Sabc12345', now)
    tmp = tempfile.mkdtemp(prefix='relay-merge-')
    try:
        edition = os.path.join(tmp, 'edition.json'); json.dump({'v': 1, 'events': ed}, open(edition, 'w'))
        out = os.path.join(tmp, 'data', 'sync.json')

        live = op('livegroup1')
        reset(copy={'v': 1, 'events': live})
        with STATE['lock']: STATE['relay'][key.topic2] = [(int(time.time()), json.dumps(e)) for e in op('newgroup22')]
        r = merge(base, out, topic=None, edition=edition)
        j = json.load(open(out)) if os.path.exists(out) else {}
        ids = sorted(e['id'] for e in j.get('events', []))
        check(r.returncode == 0 and r.stdout.startswith('changed'), 'without the secret the copy script still runs and publishes')
        check(ids == sorted(['livegroup1.0', 'Sabc12345.0']), 'without the secret the copy keeps what it had and adds the new edition')
        check('relay' not in j and 'TAP_ADDRESS secret is not set' in r.stderr, 'without the secret there is no check, and the log says why')
        check(STATE['gets'] == [], 'without the secret the relay is not read at all')

        with STATE['lock']: STATE['copy'] = j
        r = merge(base, out, topic=None, edition=edition)
        check(r.stdout.startswith('unchanged'), 'run again with nothing new: unchanged (so a scheduled run does not publish)')

        r = merge(base, out, topic=key.topic2, edition=edition)
        j2 = json.load(open(out))
        check(r.returncode == 0 and j2.get('relay') == key.check, 'with the secret the copy publishes the check of the private address')
        check('newgroup22.0' in {e['id'] for e in j2['events']}, 'with the secret the copy picks up taps from the private address')
        text = open(out).read() + r.stdout + r.stderr
        check(key.topic2 not in text and raw not in text, 'the address is not in the copy or the log')
        check(r.stdout.startswith('changed'), 'a new check counts as a change worth publishing')

        with STATE['lock']: STATE['copy'] = j2; STATE['relay'].clear()
        r = merge(base, out, topic=key.topic2, edition=edition)
        check(r.stdout.startswith('unchanged') and json.load(open(out)).get('relay') == key.check, 'the same check again, nothing new: unchanged, check kept')

        r = merge(base, out, topic='not a relay address!', edition=edition)
        j3 = json.load(open(out))
        check(r.returncode == 0 and 'relay' not in j3 and 'not a relay address' in r.stderr, 'a mistyped secret: the relay is not read and no check is published')
        check(r.stdout.startswith('changed'), '... and dropping the check counts as a change')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ---------- the run's tool ----------
def tool(*args):
    r = subprocess.run([sys.executable, TOOL] + list(args), capture_output=True, text=True, timeout=300)
    try: return json.loads(r.stdout.strip().splitlines()[-1]), r
    except Exception: return {'ok': False, 'stdout': r.stdout[-300:], 'stderr': r.stderr[-300:]}, r


def tool_checks(base):
    raw, docs = seed(); key = landing_sync.Key(raw)
    docs['meta/app']['fp'] = key.fp
    tmp = tempfile.mkdtemp(prefix='relay-tool-')
    try:
        exp = os.path.join(tmp, 'export')
        for p, d in docs.items():
            col, did = p.split('/'); os.makedirs(os.path.join(exp, col), exist_ok=True)
            json.dump(d, open(os.path.join(exp, col, did + '.json'), 'w'))
        now = int(time.time() * 1000)
        mk = (lambda g, p, d: landing_sync.seal_group(key, 'o', json.dumps({'id': g, 'ts': now, 'w': 'upd', 'p': p, 'd': d}).encode(), g, now))
        common = ['--export', exp, '--key-file', os.path.join(exp, 'meta', 'app.json'), '--relay', base + 'relay/', '--site', base + 'copy/']

        for has, want in ((False, 'first'), (True, 'private')):
            reset(copy={'v': 1, 'relay': key.check, 'events': []} if has else {'v': 1, 'events': []})
            with STATE['lock']:
                STATE['relay'][key.topic] = [(int(time.time()), json.dumps(e)) for e in mk('oldaddr01', 'loops/l2', {'status': 'open'})]
                STATE['relay'][key.topic2] = [(int(time.time()), json.dumps(e)) for e in mk('newaddr01', 'loops/l1', {'status': 'done', 'doneAt': '2026-12-12T12:00:00Z'})]
            out = os.path.join(tmp, 'out-' + want)
            res, r = tool('collect', *common, '--out', out)
            check(res.get('ok') and res.get('taps') == 2, f'collect brings in taps from both addresses ({want})')
            check(res.get('address') == want, f'collect says the phone is on the {want} address')
            check(key.topic not in r.stdout + r.stderr and key.topic2 not in r.stdout + r.stderr and raw not in r.stdout + r.stderr, 'collect prints neither address nor the key')

            with STATE['lock']: STATE['posts'].clear()
            res, r = tool('publish', *common, '--out', out, '--via', 'relay')
            with STATE['lock']: where = set(STATE['posts'])
            right, wrong = (key.topic2, key.topic) if has else (key.topic, key.topic2)
            check(res.get('ok') and res.get('via') == 'relay' and where == {right}, f'a fallback edition goes to the address the phone is on ({want})')
            check(wrong not in where, '... and not to the other one')
            check(key.topic2 not in r.stdout + r.stderr and raw not in r.stdout + r.stderr, 'publish prints neither address nor the key')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{httpd.server_address[1]}/'
    merge_checks(base)
    tool_checks(base)
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(**({'executable_path': exe} if exe else {}))
        try: app_checks(browser, base)
        finally: browser.close()
    httpd.shutdown()
    print('\n' + ('all relay checks passed' if not FAILS else f'{len(FAILS)} relay check(s) failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
