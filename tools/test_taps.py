#!/usr/bin/env python3
"""Rehearse the taps' whole way from the phone to the private page, with pretend taps and nothing real.

The app runs in a real browser at its own addresses, under its own security policy: every name leads to this one
process, which plays the site, GitHub (its interface with the same cross-site rules, the repository, the raw files)
and the relay as it has been since December 16, 2026, when it began to refuse whatever a web page posts. A handover
starts the steps written in .github/workflows/site.yml, run as they stand in a fresh checkout, and what they publish
is what the app sees next. The morning run's real tool then collects the taps and sends the next edition.

- The go-live: the version of December 16 collects a week of taps it can't send, the new one is published, the app
  updates by itself, asks for the one step on GitHub, turns away a wrong key, and with the right one every tap arrives,
  is accepted by the tool the daily task is pinned to, and is gone from the phone's list once the next edition says so.
- Afterwards: taps leave by themselves, a run of them together, and at once when the app is put away; when GitHub
  refuses, asks to wait, gives no answer or loses a handover, they wait and go again, and after a day the app says so.
- Nothing is let go for being old, a tap only the old outbox still holds comes back, and taps older than the agent
  takes wait until it does.
- The job keeps taps on a branch without history, leaves out what isn't a sealed tap, and never writes over a branch
  it couldn't read.

Needs: pip install playwright cryptography pyyaml, git with this repository's history, and Chrome or Chromium.
Run: python3 tools/test_taps.py [--shots DIR]"""
import argparse, base64, datetime, gzip, hashlib, http.server, ipaddress, json, os, pathlib, queue, re, shutil, ssl, subprocess, sys, tempfile, threading, time, urllib.parse

import yaml
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import landing_sync  # noqa: E402
from test_health import FAILS, check, chrome  # noqa: E402

APP = 'https://hectrvictorious.github.io/the-landing/'
BEFORE = '35be380'           # the version on phones when the relay stopped taking taps
PINNED = 'cc99792'           # the commit the daily task takes its tool from
DAY, HOUR, MIN = 86400, 3600, 60
GOOD, NARROW, DEAD = ('github_pat_' + c * 60 for c in 'GND')
ALLOWED = 'Authorization, Content-Type, If-Match, If-Modified-Since, If-None-Match, If-Unmodified-Since, X-Requested-With'
EXPOSED = 'ETag, Link, Location, Retry-After, X-GitHub-OTP, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset'
KINDS = {'.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png'}


def sh(*cmd, cwd=None, data=None, env=None):
    r = subprocess.run([str(c) for c in cmd], cwd=cwd, input=data, capture_output=True, text=True, env=env, timeout=120)
    if r.returncode: raise RuntimeError(f'{cmd}: {r.stderr[-400:]}')
    return r.stdout


def until(fn, seconds=15):
    end = time.time() + seconds
    while time.time() < end:
        if fn(): return True
        time.sleep(0.05)
    return bool(fn())


class World:
    """GitHub, the site and the relay, in one place."""
    def __init__(self, tmp, raw):
        self.tmp, self.key = pathlib.Path(tmp), landing_sync.Key(raw)
        self.raw, self.origin = raw, self.tmp / 'origin.git'
        self.site, self.relay = None, {}
        self.answer, self.jobs_work, self.origin_ok = 'ok', True, True
        self.seen, self.handed, self.runs = [], [], []
        self.lock, self.line = threading.RLock(), queue.Queue()
        sh('git', 'init', '-q', '--bare', '-b', 'main', self.origin)
        self.fail = queue.Queue()
        threading.Thread(target=self.work, daemon=True).start()

    # ---- the repository
    def put(self, branch, files, message='x'):
        """One commit with these files, in place of whatever the branch had."""
        tmp = tempfile.mkdtemp(dir=self.tmp)
        for name, text in files.items(): (pathlib.Path(tmp) / name).write_text(text, encoding='utf-8')
        git = ['git', '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=x']
        for cmd in (['init', '-q'], ['add', '-A'], ['commit', '-q', '-m', message], ['push', '-q', '-f', self.origin.as_uri(), f'HEAD:refs/heads/{branch}']): sh(*git, *cmd, cwd=tmp)

    def merge(self, tree):
        """Make this version of the whole project the main branch, and let the site's workflow publish it."""
        tmp = pathlib.Path(tempfile.mkdtemp(dir=self.tmp)) / 'tree'
        if tree is None:
            shutil.copytree(ROOT, tmp, ignore=shutil.ignore_patterns('.git', '__pycache__', 'sync.json'))
        else:
            tmp.mkdir(); tar = subprocess.run(['git', 'archive', tree], cwd=ROOT, capture_output=True, check=True).stdout
            subprocess.run(['tar', '-x', '-C', str(tmp)], input=tar, check=True)
        git = ['git', '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=x']
        for cmd in (['init', '-q'], ['add', '-A'], ['commit', '-q', '-m', 'main'], ['push', '-q', '-f', self.origin.as_uri(), 'HEAD:refs/heads/main']): sh(*git, *cmd, cwd=tmp)
        return self.run('push')

    def file(self, branch, name):
        r = subprocess.run(['git', 'show', f'{branch}:{name}'], cwd=self.origin, capture_output=True, text=True)
        return r.stdout if r.returncode == 0 else None

    # ---- the site's workflow, from its own file
    def run(self, event, inputs=None):
        """Take the steps of the build job as they are written, then publish the way the deploy job does."""
        work = pathlib.Path(tempfile.mkdtemp(dir=self.tmp)); repo, temp = work / 'repo', work / 'temp'; temp.mkdir()
        sh('git', 'clone', '-q', '--depth', '1', '--branch', 'main', self.origin.as_uri(), repo)
        flow = yaml.safe_load((repo / '.github/workflows/site.yml').read_text(encoding='utf-8'))
        (work / 'event.json').write_text(json.dumps({'inputs': inputs} if event == 'workflow_dispatch' else {'ref': 'refs/heads/main'}), encoding='utf-8')
        given = bool((inputs or {}).get('taps'))
        known = {'runner.temp': str(temp), 'secrets.TAP_ADDRESS': self.key.topic2, 'github.event_name': event,
                 "github.event_name == 'schedule' || inputs.taps != ''": 'true' if event == 'schedule' or given else 'false'}
        fill = lambda text: re.sub(r'\$\{\{\s*(.*?)\s*\}\}', lambda m: known[m.group(1)], str(text))
        out, log = work / 'output', ''
        out.touch()
        for step in flow['jobs']['build']['steps']:
            if 'run' not in step: continue
            env = dict(os.environ, RUNNER_TEMP=str(temp), GITHUB_OUTPUT=str(out), GITHUB_EVENT_PATH=str(work / 'event.json'), GITHUB_EVENT_NAME=event, RELAY_URL=self.plain + 'relay/')
            env.update({k: fill(v) for k, v in step.get('env', {}).items()})
            if 'SYNC_FP' in env: env['SYNC_FP'] = self.key.fp                    # the real key's fingerprint is in the file; here the key is made up
            if 'SITE_URL' in env: env['SITE_URL'] = self.plain + 'the-landing/'
            if not self.origin_ok and 'take_taps' in step['run']: sh('git', 'remote', 'set-url', 'origin', 'file:///nowhere', cwd=repo)
            r = subprocess.run(['bash', '-e', '-c', fill(step['run'])], cwd=repo, env=env, capture_output=True, text=True, timeout=120)
            log += r.stdout + r.stderr
            if r.returncode: self.runs.append((event, 'failed', log)); return 'failed', log
        done = 'deploy=yes' in out.read_text()
        if done: self.site = repo / 'site'
        self.runs.append((event, 'published' if done else 'nothing new', log))
        return self.runs[-1][1:]

    def work(self):
        while True:                                                                 # one at a time, in line (queue: max)
            inputs = self.line.get()
            try:
                if self.jobs_work: self.run('workflow_dispatch', inputs)
            except Exception as err: self.runs.append(('workflow_dispatch', 'broke', repr(err)))
            self.line.task_done()

    def copy(self):
        p = self.site / 'data/sync.json' if self.site else None
        return json.loads(p.read_text(encoding='utf-8')) if p and p.exists() else {'events': []}

    def arrived(self):
        """The taps the published copy holds, opened with the key."""
        return {g: json.loads(raw) for g, raw in landing_sync.open_groups(self.key, self.copy()['events'], 'o')}

    def edition(self, docs, at=None, folded=(), relay=False, **more):
        """Put an edition on the editions branch, or on the relay's private address, as when GitHub can't take it."""
        now = at or time.time(); sid = 'S' + hashlib.sha256(repr(now).encode()).hexdigest()[:16]
        state = dict({'v': 1, 'sid': sid, 'asOf': iso(now), 'folded': list(folded), 'docs': docs}, **more)
        envs = landing_sync.seal_group(self.key, 's', gzip.compress(json.dumps(state).encode()), sid, int(now * 1000))
        if not relay: return self.put('editions', {'edition.json': json.dumps({'v': 1, 'events': envs})})
        with self.lock: self.relay[self.key.topic2] = [(int(now), json.dumps(e)) for e in envs]


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass

    def say(self, code, body='', kind='application/json', **headers):
        data = body if isinstance(body, bytes) else (body if isinstance(body, str) else json.dumps(body)).encode()
        self.send_response(code)
        if code != 204: self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data) if code != 204 else 0))
        for k, v in headers.items(): self.send_header(k.replace('_', '-'), v)
        self.end_headers()
        if code != 204: self.wfile.write(data)

    def where(self):
        """Which of the places is being asked, and for what. The plain door (for the scripts) names the place in the path."""
        host, url = self.headers.get('Host', '').split(':')[0], urllib.parse.urlparse(self.path)
        if host == '127.0.0.1':
            first, _, rest = url.path[1:].partition('/')
            return {'the-landing': 'hectrvictorious.github.io', 'relay': 'ntfy.sh', 'raw': 'raw.githubusercontent.com'}[first], url.path if first == 'the-landing' else '/' + rest
        return host, url.path

    def do_GET(self):
        W = self.server.world; host, path = self.where()
        if host == 'hectrvictorious.github.io':
            f = W.site / (path[len('/the-landing/'):] or 'index.html') if path.startswith('/the-landing/') and W.site else None
            if not f or not f.is_file(): return self.say(404, 'not here', 'text/plain')
            return self.say(200, f.read_bytes(), KINDS.get(f.suffix, 'application/octet-stream'), Cache_Control='max-age=600')
        if host == 'raw.githubusercontent.com':
            m = re.fullmatch(r'/Hectrvictorious/the-landing/([a-z]+)/([a-z.]+)', path); text = m and W.file(m.group(1), m.group(2))
            return self.say(200, text, 'text/plain', Access_Control_Allow_Origin='*', Cache_Control='max-age=300') if text else self.say(404, '404: Not Found', 'text/plain', Access_Control_Allow_Origin='*')
        if host == 'ntfy.sh':
            with W.lock: lines = [json.dumps({'event': 'message', 'time': t, 'message': m}) for t, m in W.relay.get(path[1:].split('/')[0], [])]
            return self.say(200, ''.join(line + '\n' for line in lines), 'application/x-ndjson', Access_Control_Allow_Origin='*')
        if host == 'github.com': return self.say(200, '<title>GitHub</title><p>A pretend form.</p>', 'text/html')
        self.say(404, 'not here', 'text/plain')

    def do_OPTIONS(self):
        W = self.server.world; host, path = self.where()
        with W.lock: W.seen.append((host, 'OPTIONS', path, dict(self.headers)))
        if host == 'api.github.com' and W.answer != 'silent':
            return self.say(204, Access_Control_Allow_Origin='*', Access_Control_Allow_Headers=ALLOWED, Access_Control_Allow_Methods='GET, POST, PATCH, PUT, DELETE', Access_Control_Max_Age='86400')
        self.say(403, {'error': 'no'})

    def do_POST(self):
        W = self.server.world; host, path = self.where()
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode()
        with W.lock: W.seen.append((host, 'POST', path, dict(self.headers)))
        if host == 'ntfy.sh':
            # Since December 16, 2026: nothing from a page on another site, and the refusal is one a page can't even read.
            if self.headers.get('Origin'): return self.say(403, {'code': 40301, 'error': 'forbidden'})
            with W.lock: W.relay.setdefault(path[1:], []).append((int(time.time()), body))
            return self.say(200, {'event': 'message'})
        if host != 'api.github.com': return self.say(404, 'not here', 'text/plain')
        cors = dict(Access_Control_Allow_Origin='*', Access_Control_Expose_Headers=EXPOSED)
        if W.answer == 'silent': return self.say(403, 'no')
        if W.answer == 'wait': return self.say(403, {'message': 'You have exceeded a secondary rate limit.'}, Retry_After='120', **cors)
        if isinstance(W.answer, int): return self.say(W.answer, {'message': 'Something went wrong'}, **cors)
        token = (self.headers.get('Authorization') or '').replace('Bearer ', '')
        if token == NARROW: return self.say(403, {'message': 'Resource not accessible by personal access token'}, **cors)
        if token != GOOD: return self.say(401, {'message': 'Bad credentials'}, **cors)
        if path != '/repos/Hectrvictorious/the-landing/actions/workflows/site.yml/dispatches': return self.say(404, {'message': 'Not Found'}, **cors)
        j = json.loads(body); takes = (yaml.safe_load(W.file('main', '.github/workflows/site.yml'))[True].get('workflow_dispatch') or {}).get('inputs') or {}
        if j.get('ref') != 'main' or not set(j.get('inputs') or {}) <= set(takes): return self.say(422, {'message': 'Unexpected inputs provided'}, **cors)
        if len(json.dumps(j.get('inputs'))) > 65535: return self.say(422, {'message': 'inputs are too large.'}, **cors)
        with W.lock: W.handed.append(json.loads(j['inputs']['taps'])); W.line.put(j['inputs'])
        self.say(204, **cors)


class Door(http.server.ThreadingHTTPServer):
    """A server for the pretend world; with a certificate it speaks TLS, each connection in its own thread."""
    daemon_threads, tls = True, None
    def finish_request(self, request, address):
        if not self.tls: return super().finish_request(request, address)
        try: request = self.tls.wrap_socket(request, server_side=True)
        except OSError: return
        try: self.RequestHandlerClass(request, address, self)
        except OSError: pass
        finally: request.close()


def certificate(folder):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    k = ec.generate_private_key(ec.SECP256R1()); who = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, 'a pretend world')])
    now = datetime.datetime.now(datetime.timezone.utc)
    c = (x509.CertificateBuilder().subject_name(who).issuer_name(who).public_key(k.public_key()).serial_number(1)
         .not_valid_before(now - datetime.timedelta(days=60)).not_valid_after(now + datetime.timedelta(days=60))
         .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]), False).sign(k, hashes.SHA256()))
    f = pathlib.Path(folder) / 'pretend.pem'
    f.write_bytes(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()) + c.public_bytes(serialization.Encoding.PEM))
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(f)
    return ctx


def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
def ymd(t): return datetime.datetime.fromtimestamp(t).strftime('%Y-%m-%d')


# ---------- the phone ----------
class Phone:
    """The app on a phone, at its real address. Its clock can be set and moved."""
    def __init__(self, browser, world, at=None, state=None):
        self.browser, self.W = browser, world
        self.ctx = browser.new_context(storage_state=state, viewport={'width': 412, 'height': 915}, device_scale_factor=2, is_mobile=True, has_touch=True, ignore_https_errors=True,
                                       user_agent='Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36')
        self.ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin='https://hectrvictorious.github.io')
        self.ctx.clock.install(time=at or time.time())
        self.errors = []; self.page = self.open()

    def open(self, address=APP):
        page = self.ctx.new_page(); page.on('pageerror', lambda e: self.errors.append(str(e)))
        page.goto(address); return page

    def closed_until(self, at):
        """The app stays closed until then. (Another way than later(), because the pretend clock stalls past 24 days.)"""
        state, errors = self.ctx.storage_state(), self.errors; self.ctx.close()
        self.__init__(self.browser, self.W, at, state); self.errors += errors; self.ready(); self.sync()

    def link(self):
        self.page.goto(APP + '#join=' + self.W.raw); self.ready()              # the app opens itself again once it has the key

    def key(self, k):
        self.js('k => localStorage.setItem("tl.gh", JSON.stringify({ key: k, ok: Date.now() }))', k); self.page.reload(); self.ready()

    def ready(self): self.page.wait_for_function('() => window.LandingApp && window.LandingApp.status().linked', timeout=15000)

    def js(self, code, arg=None): return self.page.evaluate(code, arg)
    def now(self): return self.js('() => Date.now()') / 1000
    def status(self): return self.js('() => window.LandingApp.status()')
    def ops(self): return self.js('() => JSON.parse(localStorage.getItem("tl.ops") || "[]")')
    def later(self, seconds):
        """Time passes with the app open."""
        self.ctx.clock.fast_forward(int(seconds * 1000)); self.page.wait_for_timeout(150)
    def sync(self): self.js('() => window.LandingApp.sync()')
    def write(self, how, path, data=None):
        self.js('async a => { const db = await window.claude.use("db"); await db.doc(a[1])[a[0]](a[2]); }', [how, path, data])
    def note(self, text): self.write('set', 'inbox/' + hashlib.sha256(text.encode()).hexdigest()[:12], {'kind': 'capture', 'text': text, 'ref': 'note/today/today', 'at': iso(self.now()), 'day': ymd(self.now()), 'handled': False})
    def card(self):
        el = self.page.locator('#tapCard'); return el.inner_text() if el.count() else ''
    def put_away(self, hidden=True):
        self.js('h => { Object.defineProperty(document, "hidden", { configurable: true, get: () => h }); document.dispatchEvent(new Event("visibilitychange")); }', hidden)
    def paste(self, text):
        self.js('t => navigator.clipboard.writeText(t)', text); self.page.click('#tapCard [data-tap="paste"]')


def seed_docs(day):
    """A pretend private page."""
    return {
        'areas/home': {'name': 'Home', 'order': 1}, 'areas/health': {'name': 'Health', 'order': 2}, 'stars/s1': {'title': 'A star', 'order': 1},
        'loops/l1': {'title': 'Call the bank', 'status': 'open', 'area': 'home', 'steps': [{'id': 'a', 'text': 'Find the card', 'minutes': 2}]},
        'loops/l2': {'title': 'Mail the form', 'status': 'open', 'area': 'home'},
        'asks/q1': {'q': 'Did it help?', 'status': 'open'}, 'learned/x1': {'text': 'Mornings work best', 'ok': None}, 'feeds/f1': {'title': 'Weather'},
        'habits/h1': {'title': 'Stretch', 'anchor': 'I pour my coffee', 'tiny': 'stretch for one minute', 'status': 'building', 'startedOn': day, 'days': {}},
        'days/' + day: {'date': day, 'long': 'A pretend day', 'edition': 'Morning edition', 'today': [{'id': 'walk', 'title': 'Walk'}], 'areas': {}},
        'meta/config': {'ringFields': ['sleep', 'hrv', 'stress', 'temp']}, 'meta/sync': {'folded': {}, 'collectedAt': iso(time.time() - DAY)},
    }


def ring_day(day, steps, at):
    return {'day': day, 'by': 'ring', 'at': iso(at), 'range': 30, 'hr': [60 + (i * 7) % 40 for i in range(48)], 'rest': 58, 'low': 51, 'high': 121, 'avg': 72, 'steps': steps, 'meters': steps * 0.8,
            'stepsByHour': [steps // 24] * 24, 'spot': [[i * 11, 60 + i % 30] for i in range(96)], 'sleep': {'start': -30, 'end': 400, 'asleep': 410, 'deep': 80, 'light': 250, 'rem': 80, 'awake': 20}}


# ---------- the daily run ----------
def tool(commit):
    """The run's tool as of this commit (None: as it is here)."""
    if commit is None: return str(ROOT / 'tools/landing_sync.py')
    f = pathlib.Path(tempfile.mkdtemp()) / 'landing_sync.py'; f.write_text(sh('git', 'show', f'{commit}:tools/landing_sync.py', cwd=ROOT), encoding='utf-8')
    return str(f)


def daily_run(W, docs, commit):
    """Collect the taps, save what changed, publish the edition: what the daily task does. Returns what collect said."""
    tmp = pathlib.Path(tempfile.mkdtemp(dir=W.tmp)); path = tool(commit)
    def export(name):
        for p, d in dict(docs, **{'meta/app': {'key': W.raw, 'fp': W.key.fp}}).items():
            f = tmp / name / (p + '.json'); f.parent.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps(d), encoding='utf-8')
        return tmp / name
    def go(what, name):
        x = export(name); args = [sys.executable, path, what, '--export', x, '--key-file', x / 'meta/app.json', '--out', tmp / 'out', '--relay', W.plain + 'relay/', '--site', W.plain + 'the-landing/']
        if commit is None: args += ['--taps', W.plain + 'raw/Hectrvictorious/the-landing/taps/taps.json']
        r = subprocess.run([str(a) for a in args] + (['--via', 'relay'] if what == 'publish' else []), capture_output=True, text=True, timeout=120)
        try: return json.loads(r.stdout.strip().splitlines()[-1]), r.stdout + r.stderr
        except Exception: return {'ok': False, 'said': (r.stdout + r.stderr)[-400:]}, ''
    said, log = go('collect', 'before')
    if not said.get('ok'): return said
    for m in json.loads((tmp / 'out/changed.json').read_text()):
        p = f'{m["collection"]}/{m["doc_id"]}'
        if m['mode'] == 'merge': docs[p].update(json.loads(pathlib.Path(m['patch_file']).read_text()))
        else: docs[p] = json.loads(pathlib.Path(m['file']).read_text())
    said['why'] = [x['why'] for x in json.loads((tmp / 'out/rejected.json').read_text())]
    go('publish', 'after')
    W.put('editions', {'edition.json': (tmp / 'out/edition.json').read_text()})     # the run pushes it to GitHub itself; here it is put there
    with W.lock: W.relay.clear()
    said['secret'] = W.raw in log or W.key.topic in log or W.key.topic2 in log
    return said


# ---------- the go-live ----------
def go_live(browser, W):
    start = time.time() - 7 * DAY; docs = seed_docs(ymd(start))
    W.edition(docs, start - 4 * HOUR); W.merge(BEFORE)
    phone = Phone(browser, W, at=start); phone.link()
    check(until(lambda: phone.status()['baseAt'] == iso(start - 4 * HOUR)), 'the version of December 16 opens with an edition')

    # A week of taps, on three days; each time the ring's day so far goes out more than once.
    made, at = 0, start
    for n in range(3):
        day = ymd(at)
        if n: docs['days/' + day] = dict(docs['days/' + ymd(start)], date=day); W.edition(docs, at - 4 * HOUR); phone.sync()
        phone.write('set', 'checkins/' + day, {'date': day, 'mood': 3, 'at': iso(at)}); phone.write('update', 'checkins/' + day, {'sleep': 'ok'})
        phone.write('update', 'habits/h1', {'days': {day: 'yes'}, 'updatedAt': iso(at), 'by': 'page'})
        phone.write('update', 'days/' + day, {'ticks': {'walk': iso(at)}})
        phone.note(f'a pretend thought {n}')
        for steps in (1200, 4100, 8050): phone.write('set', 'ring/' + day, ring_day(day, steps + n, at)); phone.later(60)
        made += 8
        if n == 1: phone.write('update', 'loops/l1', {'status': 'done', 'doneAt': iso(at), 'doneVia': 'page', 'updatedAt': iso(at), 'by': 'page'}); made += 1
        phone.later(2.2 * DAY); at = phone.now(); phone.page.reload(); phone.ready()
    refused = [s for s in W.seen if s[0] == 'ntfy.sh' and s[1] == 'POST']
    check(refused and not W.relay and not W.arrived(), f'its taps are refused by the relay ({len(refused)} tries) and none arrives')
    check(len(phone.ops()) == made, f'{made} taps wait on the phone')

    # Put live: the new version is published, and the app picks it up by itself.
    said = W.merge(None); check(said[0] == 'published', 'the new version is published by its own workflow' + ('' if said[0] == 'published' else ': ' + said[1][-300:]))
    build = re.search(r"BUILD = '([^']+)'", (ROOT / 'site/sw.js').read_text()).group(1)
    behind = time.time() - phone.now()
    if behind > 0: phone.later(behind)
    phone.page.reload()
    def updated():
        try: return phone.js('() => window.LandingApp && window.LandingApp.build') == build
        except Exception: return False
    check(until(updated, 30), 'the app updates by itself to the new version')
    from_here = len(W.seen)
    phone.page.wait_for_selector('#tapCard', timeout=15000)
    waiting = made - 6                              # of each day's three ring days only the newest is worth sending
    text = phone.card()
    check('Your taps need one step on GitHub' in text and f'All {waiting} taps are safe on this phone, the oldest from ' + datetime.datetime.fromtimestamp(start).strftime('%A, %B ') + str(datetime.datetime.fromtimestamp(start).day) in text, 'it says how many taps are safe, and since when: ' + text.split('\n')[2][:200] if text else 'no card')
    check(phone.status()['waiting'] == waiting and phone.js('() => localStorage.getItem("tl.out")') is None, 'the old outbox is gone and nothing is lost with it')
    foot = phone.page.text_content('#todayFoot'); phone.js('() => { location.hash = "#horizon"; }'); phone.page.wait_for_selector('#apH')
    device = phone.page.inner_text('#view-horizon'); phone.js('() => { location.hash = "#today"; }'); phone.page.wait_for_selector('#tapCard')
    said = f'{waiting} taps are waiting to go out.'
    check(said in foot and said + ' They\'re saved here.\n' in device and 'at the top of Today' in device, 'the end of Today and This device say the same, and where the step is')
    if SHOTS: phone.page.screenshot(path=f'{SHOTS}/1-one-step.png')

    # The step on GitHub: the form, a wrong paste, a key that isn't allowed, and the right one.
    with phone.ctx.expect_page() as new: phone.page.click('#tapCard [data-tap="open"]')
    form = urllib.parse.urlparse(new.value.url); q = {k: v[0] for k, v in urllib.parse.parse_qs(form.query).items()}
    check(form.netloc == 'github.com' and form.path == '/settings/personal-access-tokens/new' and q.get('actions') == 'write' and q.get('expires_in') == 'none' and q.get('target_name') == 'Hectrvictorious'
          and re.fullmatch(r'The Landing taps, \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M', q.get('name', '')) and len(q['name']) <= 40 and not set(q) & {'contents', 'administration', 'secrets', 'workflows'}, 'Open GitHub opens the form filled in, for starting jobs and nothing else')
    new.value.close()
    phone.paste('hello'); check(until(lambda: 'The right one starts with github_pat_' in phone.card()), 'something else on the clipboard is not taken, and the card says what to look for')
    phone.paste('ghp_' + 'a' * 36); check(until(lambda: 'older kind of key' in phone.card()), 'the older, wider kind of key is not taken')
    if SHOTS: phone.page.screenshot(path=f'{SHOTS}/2-wrong-key.png')
    phone.paste(NARROW); check(until(lambda: 'GitHub turned the key away' in phone.card() and 'the-landing wasn\'t picked' in phone.card()), 'a key without the repository is told apart, and the step stays')
    check(not W.handed and phone.status()['waiting'] == waiting and 'step on GitHub' in phone.status()['err'], 'the taps still wait, and This device says why')
    if SHOTS: phone.page.screenshot(path=f'{SHOTS}/3-key-turned-away.png')
    phone.page.fill('#tapKey', GOOD) if phone.page.locator('#tapKey').count() else phone.paste(GOOD)
    check(until(lambda: f'GitHub has all {waiting} taps' in phone.card()), 'with the right key GitHub takes them all: ' + phone.card().replace('\n', ' ')[:120])
    if SHOTS: phone.page.screenshot(path=f'{SHOTS}/4-github-has-them.png')
    W.line.join()
    check(len(W.handed) >= 1 and all(e['k'] == 'o' and set(e) == set(landing_sync_fields()) for h in W.handed for e in h), f'in {len(W.handed)} handover(s), sealed')
    check(len(W.arrived()) == waiting, f'the site\'s copy holds all {waiting}')
    phone.later(61); check(until(lambda: f'All {waiting} taps arrived' in phone.card()), 'and the app says they arrived')
    if SHOTS: phone.page.screenshot(path=f'{SHOTS}/5-arrived.png')
    phone.page.click('#tapCard [data-tap="done"]'); check(phone.card() == '' and phone.status()['err'] == '', 'OK puts the card away')
    seen = phone.page.content() + json.dumps([s for s in W.seen if s[0] != 'api.github.com'])
    check(GOOD not in seen and W.raw not in phone.page.content(), 'the GitHub key is not on the page and went to GitHub\'s interface only')

    # The next daily run, with the tool it is pinned to today.
    said = daily_run(W, docs, PINNED)
    check(said.get('ok') and said.get('taps') == waiting and said.get('rejected') == 0 and said.get('held') == 0, f'the daily run, unchanged, takes in all {waiting}: ' + json.dumps(said))
    check(said.get('secret') is False, 'and prints no key and no address')
    day = ymd(start)
    check(docs.get('checkins/' + day, {}).get('mood') == 3 and docs['checkins/' + day].get('sleep') == 'ok' and docs['habits/h1']['days'].get(day) == 'yes' and docs['loops/l1']['status'] == 'done'
          and docs['ring/' + day]['steps'] == 8050 and sum(1 for p in docs if p.startswith('inbox/')) == 3, 'the check-ins, the habit, the done tick, the notes and each ring day\'s last word are in the private page')
    phone.later(61); check(until(lambda: phone.ops() == []), 'the next edition says so, and the phone lets them go')
    check(phone.status()['waiting'] == 0 and phone.card() == '', 'nothing waits, and nothing is asked')
    check(not any(s[0] == 'ntfy.sh' and s[3].get('Origin') for s in W.seen[from_here:]), 'the new version never posts to the relay')

    # From now on by itself.
    before = len(W.handed); phone.note('the day after'); phone.later(16)
    check(until(lambda: len(W.handed) == before + 1), 'a new tap leaves by itself')
    W.line.join(); check(until(lambda: any(o['d'].get('text') == 'the day after' for o in W.arrived().values())), 'and arrives')
    check(not phone.errors, 'no errors in the app' + (': ' + ' | '.join(phone.errors[:3]) if phone.errors else ''))
    phone.ctx.close()


# ---------- from then on ----------
def afterwards(browser, W):
    docs = seed_docs(ymd(time.time())); W.edition(docs, time.time() - 2 * HOUR); W.merge(None)
    phone = Phone(browser, W); phone.link(); phone.key(GOOD)
    here = lambda *texts: {o['d'].get('text') for o in W.arrived().values()} >= set(texts)
    texts = lambda: [sorted(json.loads(raw)['d'].get('text', '') for g, raw in landing_sync.open_groups(W.key, h, 'o')) for h in W.handed]
    settle = lambda: (W.line.join(), phone.sync())

    phone.note('one'); phone.later(5); phone.note('two'); phone.later(5); phone.note('three'); check(W.handed == [], 'taps in a row are not sent one by one')
    phone.later(16); check(until(lambda: texts() == [['one', 'three', 'two']]), 'they go together, a moment after the last')
    phone.note('four'); phone.later(20); check(len(W.handed) == 1, 'the next one waits a little, so GitHub starts few jobs')
    phone.later(110); check(until(lambda: len(W.handed) == 2), '... and then goes')
    phone.note('five'); phone.put_away(); check(until(lambda: len(W.handed) == 3), 'putting the app away sends what waits at once')
    phone.put_away(False); settle(); check(here('one', 'two', 'three', 'four', 'five') and phone.status()['waiting'] == 0, 'all of them arrive')

    # GitHub in trouble: the taps stay, and go again.
    tries = lambda: sum(1 for s in W.seen if s[:2] == ('api.github.com', 'POST'))
    def refuse(text, answer, code):
        """A tap made while GitHub answers like this, and the app put away and opened again. True: it waits, and nothing alarms."""
        phone.later(130); phone.sync(); W.answer = answer; phone.note(text); phone.put_away()
        said = until(lambda: phone.js('() => (JSON.parse(localStorage.getItem("tl.trouble")) || {}).code') == code)
        phone.put_away(False); phone.sync(); return said and phone.status()['waiting'] == 1 and phone.card() == ''
    check(refuse('six', 500, 500), 'when GitHub answers 500 the tap stays on the phone, and nothing alarms')
    W.answer = 'ok'; phone.later(62); check(until(lambda: texts()[-1] == ['six']), 'a minute later it goes again'); settle()
    check(refuse('seven', 'wait', 403), 'nor when GitHub asks to wait two minutes, and the key is not blamed')
    W.answer = 'ok'; n = tries(); phone.later(62); phone.sync(); check(tries() == n, 'it waits those two minutes')
    phone.later(62); check(until(lambda: texts()[-1] == ['seven']), '... and then goes'); settle()
    check(refuse('eight', 'silent', 'silent'), 'nor when there is no answer at all, which is how the relay began to refuse')
    phone.later(25 * HOUR); check(until(lambda: 'can\'t leave this phone right now' in phone.card() and 'no answer' in phone.card()), 'after a day of that, the top of Today says so, with what to tell Claude')
    if SHOTS: phone.page.screenshot(path=f'{SHOTS}/6-stuck-for-a-day.png')
    check('Today says why' in phone.status()['err'], 'and This device points there')
    phone.page.click('#tapCard [data-tap="again"]'); check(until(lambda: 'still here' in phone.card()), 'Try again now says so when it is still no use')
    W.answer = 'ok'; phone.page.click('#tapCard [data-tap="again"]'); check(until(lambda: texts()[-1] == ['eight'] and 'GitHub has your tap' in phone.card()), '... and when GitHub takes it')
    W.line.join(); phone.later(61); check(until(lambda: 'Your tap arrived' in phone.card()), '... and when it arrives'); phone.page.click('#tapCard [data-tap="done"]')

    # GitHub takes it, but the job never does its part.
    W.jobs_work = False; phone.later(130); phone.sync(); phone.note('nine'); phone.put_away(); until(lambda: texts()[-1] == ['nine']); n = len(W.handed); phone.put_away(False); settle()
    phone.later(5 * MIN); phone.sync(); check(len(W.handed) == n, 'a tap GitHub took is given time to arrive')
    phone.later(16 * MIN); check(until(lambda: len(W.handed) == n + 1) and phone.card() == '', '... and goes again when it hasn\'t after twenty minutes'); phone.sync()
    phone.later(61 * MIN); until(lambda: len(W.handed) == n + 2); phone.sync(); phone.later(181 * MIN); until(lambda: len(W.handed) == n + 3); phone.sync(); phone.later(21 * MIN)
    check(until(lambda: 'never show up' in phone.card()), 'if it keeps not arriving, the app says that too'); phone.sync()
    W.jobs_work = True; phone.page.click('#tapCard [data-tap="again"]'); until(lambda: len(W.handed) == n + 4); W.line.join(); phone.later(61)
    check(until(lambda: 'Your tap arrived' in phone.card()) and here('nine'), 'once the job works again it arrives'); phone.page.click('#tapCard [data-tap="done"]')

    # The key stops working.
    check(refuse('ten', 401, 401), 'a key that worked before is doubted only after an hour')
    phone.later(61 * MIN); check(until(lambda: 'It was deleted, or it has run out' in phone.card()), 'then the step comes back, with the reason')
    phone.page.click('#tapCard [data-tap="later"]'); check(phone.card().startswith('1 tap can\'t leave this phone yet.') and phone.page.locator('#tapCard ol').count() == 0, 'Later folds it to one line')
    phone.page.click('#tapCard [data-tap="show"]'); W.answer = 'ok'; phone.paste(GOOD); check(until(lambda: 'GitHub has your tap' in phone.card()), 'a new key, and it goes')
    W.line.join(); phone.later(61); check(until(lambda: 'Your tap arrived' in phone.card()), 'and arrives'); phone.page.click('#tapCard [data-tap="done"]')

    # The app open twice, and another of the owner's apps on the relay.
    first = phone.page; other = phone.open(); other.wait_for_function('() => window.LandingApp && window.LandingApp.status().linked')
    phone.later(130); phone.note('here 1'); phone.page = other; phone.note('there 1'); phone.page = first; phone.note('here 2'); phone.page = other; phone.note('there 2')
    check({o['d'].get('text') for o in phone.ops()} >= {'here 1', 'here 2', 'there 1', 'there 2'}, 'with the app open twice, neither window loses the other\'s taps')
    other.close(); phone.page = first
    now = int(time.time() * 1000); tap = {'id': 'fromtheotherapp', 'ts': now, 'w': 'set', 'p': 'inbox/fromtheotherapp', 'd': {'kind': 'capture', 'text': 'from the other app', 'handled': False}}
    with W.lock: W.relay[W.key.topic] = [(now // 1000, json.dumps(e)) for e in landing_sync.seal_group(W.key, 'o', json.dumps(tap).encode(), tap['id'], now)]
    phone.sync(); check(phone.js('async () => { const db = await window.claude.use("db"); return (await db.doc("inbox/fromtheotherapp").get()).exists; }'), 'a tap another app left at the relay\'s first address still shows here')
    phone.later(130); until(lambda: phone.status()['waiting'] == 0); check(all('from the other app' not in t for t in texts()), '... and is not sent on by this one')
    at = phone.now() + 5; W.edition(docs, at, relay=True); phone.sync()
    check(phone.status()['baseAt'] == iso(at), 'an edition GitHub couldn\'t take still comes by the relay')
    check(not any(s[0] == 'ntfy.sh' for s in W.seen), 'and nothing is ever posted to the relay')
    check(not phone.errors, 'no errors in the app' + (': ' + ' | '.join(phone.errors[:3]) if phone.errors else '')); phone.ctx.close()


# ---------- nothing is let go for being old ----------
def kept(browser, W):
    day = lambda m, d, y=2026: datetime.datetime(y, m, d, 17, tzinfo=datetime.timezone.utc).timestamp()
    docs = seed_docs('2026-12-17'); W.edition(docs, day(12, 17) - 4 * HOUR); W.merge(BEFORE)
    phone = Phone(browser, W, at=day(12, 17)); phone.link(); until(lambda: phone.status()['baseAt'])
    phone.note('early'); phone.later(11 * DAY); phone.note('late'); phone.later(6 * DAY); W.edition(docs, day(1, 3, 2027) - 4 * HOUR)
    phone.page.reload(); phone.ready(); phone.sync(); words = lambda: [o['d'].get('text') for o in phone.ops()]
    check(words() == ['late'], 'left as it was, the app drops a tap after two weeks, sent or not')
    W.merge(None); phone.page.reload(); phone.page.wait_for_selector('#tapCard', timeout=30000)
    check(words() == ['early', 'late'] and 'the oldest from Thursday, December 17' in phone.card(), 'the new version finds it again in the old outbox')
    phone.paste(GOOD); check(until(lambda: 'GitHub has your tap' in phone.card() and 'can\'t take any that old yet: 1 tap' in phone.card()), 'what the morning run still takes goes; the older one is kept: ' + phone.card().replace('\n', ' ')[:200])
    W.line.join(); phone.closed_until(day(2, 2, 2027))
    check('early' in words(), 'a month later it is still there')
    names = lambda: {o['d'].get('text') for o in W.arrived().values()}
    check('early' not in names(), '... and not sent')
    W.edition(docs, phone.now() - HOUR, folded=[g for g, o in W.arrived().items()], tapDays=60); phone.later(61)
    check(until(lambda: phone.status()['waiting'] == 0) and (W.line.join() or 'early' in names()), 'once an edition says older taps are taken, it goes too')

    # A check-in begun just before the line and finished just after it: the second part waits for the first.
    now = phone.now(); old = dict(mine=True, p='checkins/2026-12-20'); phone.js('k => localStorage.setItem("tl.gh", k)', 'null'); W.edition(docs, now - 60, tapDays=15); phone.sync()
    phone.js('ops => localStorage.setItem("tl.ops", JSON.stringify(ops))', [dict(old, id='begun', ts=(now - 13.1 * DAY) * 1000, w='set', d={'mood': 3}), dict(old, id='finished', ts=(now - 12.9 * DAY) * 1000, w='upd', d={'sleep': 'ok'}),
                                                                             dict(old, id='another', ts=(now - 12.9 * DAY) * 1000, w='upd', p='loops/l2', d={'status': 'done'})])
    phone.page.reload(); phone.page.wait_for_selector('#tapCard', timeout=30000); n = len(W.handed); phone.paste(GOOD); until(lambda: 'Kept here for now' in phone.card())
    check([[e['g'] for e in h] for h in W.handed[n:]] == [['another']] and '2 taps' in phone.card(), 'what can only follow a tap that is kept is kept with it')

    # What may go: another device's after two weeks, and one of this phone's that a run has surely had.
    now = phone.now() * 1000; op = lambda g, **more: dict({'id': g, 'ts': now - 20 * DAY * 1000, 'w': 'upd', 'p': 'loops/l2', 'd': {'status': g}}, **more)
    phone.js('ops => localStorage.setItem("tl.ops", JSON.stringify(ops))', [op('theirs-old'), op('mine-never-seen', mine=True, sent=now - 19 * DAY * 1000, n=1), op('mine-had-by-a-run', mine=True, sent=now - 19 * DAY * 1000, n=1, here=now - 19 * DAY * 1000),
                                                                                    op('mine-seen-today', mine=True, sent=now - HOUR * 1000, n=1, here=now - HOUR * 1000)])
    phone.page.reload(); phone.ready()
    check(sorted(o['id'] for o in phone.ops()) == ['mine-never-seen', 'mine-seen-today'], 'only what a run has surely had, or came from elsewhere, goes with age')
    check(not phone.errors, 'no errors in the app' + (': ' + ' | '.join(phone.errors[:3]) if phone.errors else '')); phone.ctx.close()


# ---------- GitHub's side ----------
def job(browser, W):
    now = int(time.time() * 1000); docs = seed_docs(ymd(now / 1000)); W.edition(docs); W.merge(None)
    seal = lambda g, text, at=now, key=W.key: landing_sync.seal_group(key, 'o', json.dumps({'id': g, 'ts': at, 'w': 'set', 'p': 'inbox/' + g, 'd': {'kind': 'capture', 'text': text, 'handled': False}}).encode(), g, at)
    hand = lambda envs: W.run('workflow_dispatch', {'taps': envs if isinstance(envs, str) else json.dumps(envs)})
    branch = lambda: json.loads(W.file('taps', 'taps.json') or '{"events": []}')['events']
    other = landing_sync.Key(base64.urlsafe_b64encode(b'x' * 32).decode().rstrip('='))
    state, log = hand([dict(seal('goodtap01', 'good')[0], extra='<script>'), seal('othertap1', 'not ours', key=other)[0], dict(seal('badshape1', 'bad')[0], i=5), 'junk', 7,
                       landing_sync.seal_group(W.key, 's', b'x', 'Sfakeedition', now)[0]])
    check(state == 'published' and set(W.arrived()) == {'goodtap01'} and [e['g'] for e in branch()] == ['goodtap01'], 'only a whole sealed tap with this key\'s mark is kept')
    check('extra' not in json.dumps(branch()) + json.dumps(W.copy()) and '5 of the 6 things' in log and 'junk' not in log and 'goodtap01' not in log, 'nothing else rides along, and the log says only how many')
    for bad in ('not json $(touch hacked) `touch hacked`', '{"taps": 1}', '"; touch hacked; "'):
        state, log = hand(bad); check(state == 'nothing new' and 'hacked' not in log and [e['g'] for e in branch()] == ['goodtap01'], 'input that isn\'t a list changes nothing')
    state, _ = hand(seal('goodtap01', 'good')); check(state == 'nothing new' and len(branch()) == 1, 'the same tap again is kept once, and the site isn\'t published for it')
    check(W.run('schedule')[0] == 'nothing new' and W.run('push')[0] == 'published' and W.run('workflow_dispatch')[0] == 'published', 'the timer publishes only news; a push, or a start by hand, always does')
    hand(seal('bigtap001', 'x' * 9000)); check(len([e for e in branch() if e['g'] == 'bigtap001']) == 4 and 'bigtap001' in W.arrived(), 'a tap in several parts stays whole')
    count = sh('git', 'rev-list', '--count', 'taps', cwd=W.origin).strip(); check(count == '1' and 'keeps no history' in W.file('taps', 'README.md'), 'the branch is one commit, replaced')

    old = branch(); [e.update(rt=int(time.time() - 7 * DAY)) for e in old]; W.put('taps', {'taps.json': json.dumps({'v': 1, 'events': old})})
    hand(seal('newertap1', 'newer')); check([e['g'] for e in branch()] == ['newertap1'], 'taps leave the branch six days after they arrived')
    before = W.file('taps', 'taps.json'); W.origin_ok = False; state, log = hand(seal('noorigin1', 'no origin')); W.origin_ok = True
    check(state == 'published' and 'noorigin1' in W.arrived() and W.file('taps', 'taps.json') == before and 'could not be read' in log, 'a branch it can\'t read is left alone, and the tap still gets to the copy')
    site, W.site = W.site, None; (state, log), W.site = hand(seal('sitedown1', 'site down')), site
    check('sitedown1' in {e['g'] for e in branch()}, 'if the site can\'t be published, the tap is safe on the branch')
    W.run('schedule'); check({'sitedown1', 'newertap1', 'noorigin1'} <= set(W.arrived()), '... and the next run brings it')

    # The run's tool as it is here, for when the daily task's pin next moves.
    shutil.rmtree(W.site / 'data'); docs = seed_docs(ymd(time.time())); docs['meta/sync']['folded'] = {'newertap1': int(time.time() - 10 * DAY)}
    late = int(time.time() - 20 * DAY) * 1000; hand(seal('latetap01', 'late', at=late)); shutil.rmtree(W.site / 'data', ignore_errors=True)
    said = daily_run(W, docs, None); check(said.get('ok') and {'sitedown1', 'latetap01'} <= {p.split('/')[1] for p in docs if p.startswith('inbox/')} and said.get('rejected') == 0, 'the tool here also reads the branch itself, and takes a tap that waited twenty days: ' + json.dumps(said))
    state = json.loads(gzip.decompress(landing_sync.open_groups(W.key, json.loads(W.file('editions', 'edition.json'))['events'], 's')[0][1]))
    check(state.get('tapDays') == landing_sync.MAX_OP_DAYS > 15 and landing_sync.KEEP_FOLDED_DAYS > landing_sync.MAX_OP_DAYS, 'its editions tell the phone how old a tap it takes')
    check('newertap1' in state['folded'], 'a tap that is still being sent is named again, so its phone can stop')


SHOTS = ''


def landing_sync_fields(): return ('v', 'fp', 'id', 'k', 'ts', 'g', 'i', 'n', 'iv', 'ct')


def main():
    global SHOTS
    ap = argparse.ArgumentParser(); ap.add_argument('--shots', default=''); ap.add_argument('--only', default=''); a = ap.parse_args(); SHOTS = a.shots
    if SHOTS: os.makedirs(SHOTS, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='taps-')
    with sync_playwright() as pw:
        exe = chrome(); tls = certificate(tmp)
        def world(part):
            W = World(tempfile.mkdtemp(dir=tmp), base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('='))
            plain, front = Door(('127.0.0.1', 0), Handler), Door(('127.0.0.1', 0), Handler); front.tls = tls
            for d in (plain, front): d.world = W; threading.Thread(target=d.serve_forever, daemon=True).start()
            W.plain = f'http://127.0.0.1:{plain.server_address[1]}/'
            browser = pw.chromium.launch(args=[f'--host-resolver-rules=MAP * 127.0.0.1:{front.server_address[1]}', '--ignore-certificate-errors', '--no-proxy-server'], **({'executable_path': exe} if exe else {}))
            try: part(browser, W)
            finally: browser.close(); plain.shutdown(); front.shutdown()
        for part in (go_live, afterwards, kept, job):
            if a.only in ('', part.__name__): print(f'-- {part.__name__}'); world(part)
    shutil.rmtree(tmp, ignore_errors=True)
    print('\n' + ('all tap checks passed' if not FAILS else f'{len(FAILS)} tap check(s) failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
