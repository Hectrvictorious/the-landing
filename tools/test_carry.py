#!/usr/bin/env python3
"""Check the page's carrying for the morning run, end to end, with the page's real code in a real browser and the
run's real tool, around a pretend database:
- export: the run asks (landing_sync.py ask), the page seals every collection into a picture, and the tool opens it
  (unpack) into exactly the documents the database holds, the keys included, without anything printed;
- apply: the tool seals what the taps changed (pack), the page writes it back, meta/sync last, never meta/app or
  meta/github, and it still works where the page's frame may not fetch (it reads the picture's pixels instead);
- an old job, a job with a broken key, and an export opened with the wrong job are refused plainly.

Needs: pip install playwright cryptography, and Chrome or Chromium. Run: python3 tools/test_carry.py"""
import base64, datetime, json, os, random, shutil, subprocess, sys, tempfile, time

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_health import FAILS, check, chrome, serve  # noqa: E402
import landing_sync  # noqa: E402

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'landing_sync.py')

# A pretend window.claude with the parts of db and assets the page uses (see the db capability's type definitions).
MOCK = r'''
(() => {
  const docs = new Map(), order = [], leases = new Map(), listeners = new Set(), blobs = new Map();
  const clone = o => JSON.parse(JSON.stringify(o));
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
  const meta = { fromCache: false, hasPendingWrites: false };
  const snapDoc = path => { const d = docs.get(path); return { id: path.split('/').pop(), exists: d !== undefined, data: () => (d === undefined ? undefined : freeze(clone(d))), metadata: meta }; };
  const inCol = (col, p) => p.slice(0, p.lastIndexOf('/')) === col;
  const cmp = (a, op, b) => ({ '==': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b, in: Array.isArray(b) && b.includes(a), 'not-in': Array.isArray(b) && !b.includes(a), 'array-contains': Array.isArray(a) && a.includes(b) })[op];
  function run(q) {
    let rows = [...docs.keys()].filter(p => inCol(q.col, p)).sort();
    rows = rows.filter(p => q.wh.every(([f, op, v]) => { const d = docs.get(p); return d && f in d && cmp(d[f], op, v); }));
    if (q.ob) { const [f, dir] = q.ob; rows.sort((a, b) => { const x = docs.get(a)[f], y = docs.get(b)[f]; if (x === undefined) return y === undefined ? 0 : 1; if (y === undefined) return -1; return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'desc' ? -1 : 1); }); }
    if (q.lim) rows = rows.slice(0, q.lim);
    const ds = rows.map(snapDoc);
    return { docs: ds, size: ds.length, empty: !ds.length, docChanges: () => ds.map((doc, i) => ({ type: 'added', doc, oldIndex: -1, newIndex: i })), metadata: meta };
  }
  const notify = () => setTimeout(() => listeners.forEach(l => { try { l(); } catch (e) { console.error(e); } }), 0);
  const SEG = /^[A-Za-z0-9_.~:@+-]{1,200}$/;
  const checkPath = (p, even) => { const s = p.split('/'); if (!s.every(x => SEG.test(x) && x !== '.' && x !== '..') || (s.length % 2 === 0) !== even) throw new TypeError('bad path ' + p); };
  const merge = (a, b) => { for (const k of Object.keys(b)) { const v = b[k]; if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], v); else a[k] = clone(v); } return a; };
  function query(col, wh, ob, lim) {
    return {
      path: col,
      where: (f, op, v) => query(col, wh.concat([[f, op, v]]), ob, lim),
      orderBy: (f, dir) => query(col, wh, [f, dir || 'asc'], lim),
      limit: n => { if (!(n >= 1 && n <= 1000)) throw new TypeError('limit ' + n); return query(col, wh, ob, n); },
      get: async () => run({ col, wh, ob, lim }),
      onSnapshot(next) { const l = () => next(run({ col, wh, ob, lim })); listeners.add(l); setTimeout(l, 0); return () => listeners.delete(l); },
      doc: id => ref(col + '/' + (id || Math.random().toString(36).slice(2, 12))),
      add: async data => { const r = ref(col + '/' + Math.random().toString(36).slice(2, 12)); await r.set(data); return r; },
    };
  }
  function ref(path) {
    checkPath(path, true);
    return {
      id: path.split('/').pop(), path,
      get: async () => snapDoc(path),
      set: async data => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw { code: 'invalid_argument', message: 'not an object' };
        if (JSON.stringify(data).length > 262144) throw { code: 'invalid_argument', message: 'over 256 KiB' };
        docs.set(path, clone(data)); order.push('set ' + path); notify();
      },
      update: async data => { if (!docs.has(path)) throw { code: 'invalid_argument', message: 'no such document' }; merge(docs.get(path), data); order.push('update ' + path); notify(); },
      delete: async () => { docs.delete(path); order.push('delete ' + path); notify(); },
      acquire: async ({ holder, ttlMs }) => {
        const now = Date.now(), l = leases.get(path);
        if (l && l.until > now && l.holder !== holder) return { acquired: false, expiresAt: new Date(l.until).toISOString() };
        const until = now + Math.min(600000, Math.max(1000, ttlMs || 30000)); leases.set(path, { holder, until });
        return { acquired: true, version: 1, expiresAt: new Date(until).toISOString(), holder };
      },
      onSnapshot(next) { const l = () => next(snapDoc(path)); listeners.add(l); setTimeout(l, 0); return () => listeners.delete(l); },
      collection: sub => query(path + '/' + sub, [], null, 0),
    };
  }
  const db = { doc: p => ref(p), collection: p => { checkPath(p, false); return query(p, [], null, 0); } };
  const assets = {
    upload: async blob => { const id = 'a' + Math.random().toString(16).slice(2, 14), bytes = new Uint8Array(await blob.arrayBuffer()); blobs.set(id, { bytes, type: blob.type }); return { id, url: '/_blob/' + id, sizeBytes: bytes.length, contentType: blob.type }; },
    delete: async id => { blobs.delete(id); order.push('asset-delete ' + id); },
    list: async () => ({ assets: [...blobs.keys()].map(id => ({ id })), usage: {} }),
  };
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); };
  window.__mock = {
    put: (path, data) => { docs.set(path, clone(data)); notify(); },
    get: path => (docs.has(path) ? clone(docs.get(path)) : null),
    order: () => order.slice(),
    blob: id => (blobs.has(id) ? { type: blobs.get(id).type, b64: b64(blobs.get(id).bytes) } : null),
    addBlob: id => { blobs.set(id, { bytes: new Uint8Array(1), type: 'image/png' }); },
  };
  window.claude = { use: async name => (name === 'db' ? db : name === 'assets' ? assets : null) };
})();
'''


def tool(*args):
    r = subprocess.run([sys.executable, TOOL] + list(args), capture_output=True, text=True, timeout=120)
    try: return json.loads(r.stdout.strip().splitlines()[-1]), r
    except Exception: return {'ok': False, 'why': 'no JSON', 'stdout': r.stdout[-300:], 'stderr': r.stderr[-300:]}, r


def iso(dt): return dt.astimezone(datetime.timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def seed(big=False):
    key = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')
    words = 'Café naïve — “quoted” ✓ 🙂 a loop, a day, a check-in & <b>not markup</b> \\ slash'.split()
    rnd = random.Random(7)
    text = lambda n: ' '.join(rnd.choice(words) + str(rnd.randint(0, 999)) for _ in range(n))
    docs = {
        'areas/home': {'title': 'Home', 'order': 1, 'status': 'ok'},
        'stars/s1': {'title': 'North star', 'order': 1},
        'loops/l1': {'title': 'Call the bank', 'status': 'open', 'steps': ['find card', 'call'], 'stepTicks': {'0': True}, 'handoff': {'status': 'asked', 'note': text(5)}},
        'loops/l2': {'title': 'Mail the form', 'status': 'waiting', 'snoozeUntil': '2026-12-12'},
        'days/2026-12-08': {'date': '2026-12-08', 'ticks': {'a': True}, 'today': [{'id': 'a', 'title': 'Walk'}]},
        'days/2026-12-09': {'date': '2026-12-09', 'ticks': {'a': True}, 'question': {'text': 'How was it?'}, 'nested': {'deep': {'deeper': [1, 2, {'x': None}]}}},
        'feeds/f1': {'title': 'Weather', 'n': 3.5},
        'inbox/i1': {'text': text(8), 'handled': False, 'at': '2026-12-09T12:00:00Z'},
        'inbox/i9': {'text': 'remove me', 'handled': False},
        'asks/q1': {'q': 'Did it help?', 'status': 'open'},
        'learned/x1': {'text': text(6), 'ok': True},
        'checkins/2026-12-09': {'date': '2026-12-09', 'mood': 4},
        'readings/r1': {'at': '2026-12-09T08:00:00Z', 'kind': 'bp', 'sys': 120, 'dia': 80},
        'weeks/2026-12-07': {'ticks': {}, 'items': []},
        'habits/h1': {'title': 'Stretch', 'status': 'building', 'days': {'2026-12-09': 'yes'}},
        'ring/2026-12-09': {'day': '2026-12-09', 'by': 'ring', 'steps': 4012, 'hr': {'min': 52, 'max': 120}},
        'meta/app': {'key': key, 'fp': 'abcd1234', 'url': 'https://example.github.io/the-landing/'},
        'meta/sync': {'folded': {'g1': 1765000000}, 'collectedAt': '2026-12-09T13:10:00Z'},
        'meta/github': {'token': 'github_pat_' + 'X' * 70},
        'meta/config': {'noteToClaude': {'on': True}},
        'meta/status': {'lastRunAt': '2026-12-09T13:10:00Z'},
    }
    if big:   # about the size of the real database (around 600 KB), most of it words
        for i in range(260): docs[f'loops/b{i:03d}'] = {'title': text(6), 'why': text(60), 'status': 'open', 'n': i}
    return key, docs


def open_page(browser, base, docs, blobs, no_fetch=False):
    ctx = browser.new_context(viewport={'width': 412, 'height': 915})
    ctx.add_init_script('window.__LANDING_TEST__ = { noSW: true };')
    ctx.route('**/app.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=MOCK))

    def blob(route):
        bid = route.request.url.rsplit('/', 1)[1]
        if no_fetch and route.request.resource_type == 'fetch': return route.fulfill(status=403, body='')
        if bid not in blobs: return route.fulfill(status=404, body='')
        route.fulfill(status=200, content_type='image/png', body=blobs[bid])
    ctx.route('**/_blob/*', blob)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(base + 'index.html')
    page.wait_for_function('() => !!window.__mock')
    for p, d in docs.items(): page.evaluate('([p, d]) => window.__mock.put(p, d)', [p, d])
    return ctx, page, errors


def wait_job(page, path, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        j = page.evaluate('p => window.__mock.get(p)', path)
        if j and j.get('state') in ('done', 'failed'): return j
        time.sleep(0.2)
    return page.evaluate('p => window.__mock.get(p)', path)


def ask(page, tmp, name):
    jd = os.path.join(tmp, name)
    out, _ = tool('ask', '--job-dir', jd)
    page.evaluate('([p, d]) => window.__mock.put(p, d)', [out['path'], out['doc']])
    return out, jd


def export_roundtrip(browser, base, tmp, docs, label):
    ctx, page, errors = open_page(browser, base, docs, {})
    t0 = time.time()
    out, jd = ask(page, tmp, 'job-' + label)
    j = wait_job(page, out['path'])
    took = time.time() - t0
    check(j and j.get('state') == 'done', f'{label}: the page carried the export ({j and (j.get("why") or j.get("state"))}, {took:.1f} s)')
    if not j or j.get('state') != 'done': ctx.close(); return None
    r = j['result']
    b = page.evaluate('id => window.__mock.blob(id)', r['asset'])
    check(b and b['type'] == 'image/png', f'{label}: it saved one picture ({r["bytes"]} sealed bytes)')
    png = os.path.join(tmp, f'{label}.png'); open(png, 'wb').write(base64.b64decode(b['b64']))
    exp = os.path.join(tmp, 'export-' + label)
    res, proc = tool('unpack', '--png', png, '--job-dir', jd, '--export', exp)
    check(res.get('ok') and res['documents'] == len(docs) and r['docs'] == len(docs), f'{label}: unpack opened all {len(docs)} documents ({res})' if not res.get('ok') else f'{label}: unpack opened all {len(docs)} documents')
    same = all(json.load(open(os.path.join(exp, *p.split('/')) + '.json', encoding='utf-8')) == {'id': p.split('/')[1], 'data': d} for p, d in docs.items())
    check(same, f'{label}: every document came through exactly, the keys included')
    key = os.path.join(tmp, 'k'); shutil.copy(os.path.join(exp, 'meta', 'app.json'), key)
    check(landing_sync.read_key(key).fp == landing_sync.Key(docs['meta/app']['key']).fp, f'{label}: the tool reads the phone key from the export')
    printed = proc.stdout + proc.stderr
    check(docs['meta/app']['key'] not in printed and docs['meta/github']['token'] not in printed, f'{label}: no key or token printed')
    check(not os.path.exists(os.path.join(exp, 'jobs')), f'{label}: the jobs themselves are not exported')
    check(not errors, f'{label}: no page errors' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
    ctx.close()
    return exp, jd, png, out


def main():
    httpd, base = serve()
    tmp = tempfile.mkdtemp(prefix='carry-')
    with sync_playwright() as pw:
        exe = chrome()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)

        # 1. Export, small and about the real size.
        key, docs = seed()
        got = export_roundtrip(browser, base, tmp, docs, 'small')
        _, bigdocs = seed(big=True)
        export_roundtrip(browser, base, tmp, bigdocs, 'big')

        # 2. Refusals: an export opened with another job's key, a folder already used, an old job, a broken key.
        if got:
            exp, jd, png, out = got
            other, _ = tool('ask', '--job-dir', os.path.join(tmp, 'other'))
            res, _ = tool('unpack', '--png', png, '--job-dir', os.path.join(tmp, 'other'), '--export', os.path.join(tmp, 'x1'))
            check(res.get('ok') is False and 'could not be opened' in res.get('why', ''), 'an export sealed for another job is refused (' + res.get('why', '')[:60] + ')')
            res, _ = tool('unpack', '--png', png, '--job-dir', jd, '--export', exp)
            check(res.get('ok') is False and 'already holds files' in res.get('why', ''), 'unpack never mixes into an old export')
        ctx, page, errors = open_page(browser, base, docs, {})
        out, _ = tool('ask', '--job-dir', os.path.join(tmp, 'old'))
        out['doc']['at'] = iso(datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=30))
        page.evaluate('([p, d]) => window.__mock.put(p, d)', [out['path'], out['doc']])
        time.sleep(2.5)
        check(page.evaluate('p => window.__mock.get(p).state', out['path']) == 'asked', 'a job asked half an hour ago is left alone')
        out, _ = tool('ask', '--job-dir', os.path.join(tmp, 'broken'))
        out['doc']['to'] = out['doc']['to'][:40] + ('A' if out['doc']['to'][40] != 'A' else 'B') + out['doc']['to'][41:]
        page.evaluate('([p, d]) => window.__mock.put(p, d)', [out['path'], out['doc']])
        j = wait_job(page, out['path'])
        check(j and j.get('state') == 'failed' and 'key' in (j.get('why') or ''), 'a job whose key was copied wrong fails plainly (' + str(j and j.get('why')) + ')')
        ctx.close()

        # 3. Apply: what the taps changed goes back, meta/sync last, never meta/app or meta/github.
        if got:
            exp = got[0]
            outd = os.path.join(tmp, 'out'); man = []
            def put(col, did, mode, data, patch=None):
                f = os.path.join(outd, 'changed', col, did + '.json'); os.makedirs(os.path.dirname(f), exist_ok=True)
                json.dump(data, open(f, 'w'), ensure_ascii=False)
                e = {'collection': col, 'doc_id': did, 'mode': mode, 'file': f, 'version': None, 'existed': True}
                if patch is not None:
                    pf = os.path.join(outd, 'patch', col, did + '.json'); os.makedirs(os.path.dirname(pf), exist_ok=True)
                    json.dump(patch, open(pf, 'w'), ensure_ascii=False); e['patch_file'] = pf
                man.append(e)
            put('meta', 'sync', 'set', {'folded': {'g1': 1765000000, 'g2': 1765100000}, 'collectedAt': '2026-12-10T13:10:00Z'})
            put('loops', 'l1', 'set', dict(docs['loops/l1'], status='done', doneAt='2026-12-10T12:00:00Z'))
            day = dict(docs['days/2026-12-09'], ticks={'a': True, 'b': True})
            put('days', '2026-12-09', 'merge', day, {'ticks': {'a': True, 'b': True}})
            put('inbox', 'i9', 'delete', dict(docs['inbox/i9'], deleted=True, handled=True))
            put('ring', '2026-12-10', 'set', {'day': '2026-12-10', 'by': 'ring', 'steps': 10})
            put('meta', 'app', 'set', {'key': 'NOT-A-KEY'})
            put('meta', 'github', 'set', {'token': 'nope'})
            put('jobs', 'x', 'set', {'want': 'export'})
            json.dump(man, open(os.path.join(outd, 'changed.json'), 'w'))
            res, proc = tool('pack', '--out', outd, '--export', exp)
            check(res.get('ok') and res['ops'] == 8 and res['file'].endswith('changes.png'), 'pack sealed the changes into a picture')
            check(docs['meta/app']['key'] not in proc.stdout + proc.stderr, 'pack prints no key')
            sealed = landing_sync.png_bytes(res['file'])
            check(sealed[:4] == b'LXA1', 'the picture holds sealed changes')
            for no_fetch in (False, True):
                label = 'apply, reading the picture ' + ('by its pixels (the frame may not fetch)' if no_fetch else 'by fetching it')
                blobs = {'chg1': open(res['file'], 'rb').read(), 'old1': b'x'}
                ctx, page, errors = open_page(browser, base, docs, blobs, no_fetch=no_fetch)
                page.evaluate('() => window.__mock.addBlob("chg1")')
                # Meanwhile the day changed on the page: that change must stay, and the tapped field goes in whole.
                page.evaluate('([p, d]) => window.__mock.put(p, d)', ['days/2026-12-09', dict(docs['days/2026-12-09'], ticks={'a': True, 'c': True}, note='written meanwhile')])
                old = {'want': 'export', 'to': 'x', 'at': iso(datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=2)), 'state': 'done', 'result': {'asset': 'old1'}}
                page.evaluate('([p, d]) => window.__mock.put(p, d)', ['jobs/Jold', old])
                page.evaluate('() => window.__mock.addBlob("old1")')
                doc = dict(res['doc'], asset='chg1', at=iso(datetime.datetime.now(datetime.timezone.utc)))
                page.evaluate('([p, d]) => window.__mock.put(p, d)', [res['path'], doc])
                j = wait_job(page, res['path'])
                check(j and j.get('state') == 'done' and j['result']['saved'] == 5, f'{label}: done, 5 documents saved ({j and (j.get("why") or j.get("result"))})')
                check(j and sorted(j['result']['skipped']) == ['jobs/x', 'meta/app', 'meta/github'], f'{label}: meta/app, meta/github and anything outside the page are never written')
                g = lambda p: page.evaluate('p => window.__mock.get(p)', p)
                check(g('loops/l1')['status'] == 'done' and g('loops/l1')['handoff'] == docs['loops/l1']['handoff'], f'{label}: a whole document is saved as sent')
                d = g('days/2026-12-09')
                check(d['ticks'] == {'a': True, 'b': True} and d.get('note') == 'written meanwhile', f'{label}: a merge keeps what changed meanwhile and puts the tapped field in whole')
                check(g('inbox/i9').get('deleted') is True, f'{label}: a delete only marks the document deleted')
                check(g('meta/app') == docs['meta/app'] and g('meta/github') == docs['meta/github'], f'{label}: the keys are untouched')
                order = [o for o in page.evaluate('() => window.__mock.order()') if o.startswith('set ') and not o.startswith('set jobs/')]
                check(order and order[-1] == 'set meta/sync', f'{label}: meta/sync is written last')
                time.sleep(0.5)
                after = page.evaluate('() => window.__mock.order()')
                check('asset-delete chg1' in after, f'{label}: the used picture is cleared')
                check(g('jobs/Jold') is None and 'asset-delete old1' in after, f'{label}: a two-day-old job and its picture are cleared')
                check(not errors, f'{label}: no page errors' + ('' if not errors else ': ' + ' | '.join(errors[:3])))
                ctx.close()
        browser.close()
    httpd.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
    print('\n' + ('all good' if not FAILS else f'{len(FAILS)} failed'))
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
