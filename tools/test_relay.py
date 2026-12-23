#!/usr/bin/env python3
"""Check what is left of the public relay (ntfy.sh): the site's copy script and the run's tool, around a pretend relay
and a pretend copy of the site. The app's own side, and the taps' way through GitHub, are in test_taps.py.

There are two relay addresses, both made from the key. The first was once written in the site's public settings. The
private one is known only to the owner's devices, the run and the site's locked GitHub secret (TAP_ADDRESS). The site's
copy carries only a short check of it. Checked here:
- the copy script keeps the copy and adds editions without the secret, reads the private address with it, publishes
  the check, never the address, and counts a new check as a change worth publishing;
- the run's tool reads taps from both addresses, says whether the site's copy has the private one, and sends a fallback
  edition there if so, and to the first address if not.

Needs: pip install cryptography playwright (no browser). Run: python3 tools/test_relay.py"""
import gzip, http.server, json, os, shutil, subprocess, sys, tempfile, threading, time, urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check  # noqa: E402
from test_carry import seed  # noqa: E402
import landing_sync  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, 'landing_sync.py')
MERGE = os.path.join(HERE, 'merge_sync.py')

# ---------- a pretend relay (ntfy's two calls) and a pretend live copy of the site ----------
STATE = {'relay': {}, 'copy': None, 'posts': [], 'gets': [], 'lock': threading.RLock()}


class Handler(http.server.BaseHTTPRequestHandler):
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
        return self.send_body(404, '{}')                                # the taps branch among others: there is none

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
        common = ['--export', exp, '--key-file', os.path.join(exp, 'meta', 'app.json'), '--relay', base + 'relay/', '--site', base + 'copy/', '--taps', base + 'taps.json']

        for has, want in ((False, 'first'), (True, 'private')):
            reset(copy={'v': 1, 'relay': key.check, 'events': []} if has else {'v': 1, 'events': []})
            with STATE['lock']:
                STATE['relay'][key.topic] = [(int(time.time()), json.dumps(e)) for e in mk('oldaddr01', 'loops/l2', {'status': 'open'})]
                STATE['relay'][key.topic2] = [(int(time.time()), json.dumps(e)) for e in mk('newaddr01', 'loops/l1', {'status': 'done', 'doneAt': '2026-12-12T12:00:00Z'})]
            out = os.path.join(tmp, 'out-' + want)
            res, r = tool('collect', *common, '--out', out)
            check(res.get('ok') and res.get('taps') == 2, f'collect brings in taps from both addresses ({want})')
            check(res.get('address') == want, f'collect says which address the site has ({want})')
            check(key.topic not in r.stdout + r.stderr and key.topic2 not in r.stdout + r.stderr and raw not in r.stdout + r.stderr, 'collect prints neither address nor the key')

            with STATE['lock']: STATE['posts'].clear()
            res, r = tool('publish', *common, '--out', out, '--via', 'relay')
            with STATE['lock']: where = set(STATE['posts'])
            right, wrong = (key.topic2, key.topic) if has else (key.topic, key.topic2)
            check(res.get('ok') and res.get('via') == 'relay' and where == {right}, f'a fallback edition goes there ({want})')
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
    httpd.shutdown()
    print('\n' + ('all relay checks passed' if not FAILS else f'{len(FAILS)} relay check(s) failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
