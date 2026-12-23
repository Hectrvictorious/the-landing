#!/usr/bin/env python3
"""Keep site/data/sync.json, the sealed copy of the app's messages, current. No history is kept.

Editions and the owner's taps travel as encrypted envelopes. The site's workflow runs this whenever the phone app
hands over taps, whenever the site is published, and on a timer: it starts from the copy the live site is serving,
adds the taps on the repository's "taps" branch (see take_taps.py), the newest edition on its "editions" branch and
whatever is new on the relay (ntfy.sh, which only carries an edition when GitHub can't), and trims the result. The
file is published with the site but never committed, so the repository holds no record of past messages.

This script never sees the key. It only checks each envelope's shape and key fingerprint.

The relay address (SYNC_TOPIC) comes from the repository's locked secret TAP_ADDRESS and is never written anywhere:
not in this file, not in the workflow, not in the copy, not in the log. The copy carries only a short check of it
("relay"), so the agent can tell that the site reads the private address before it posts an edition there.
Without the secret the copy is still kept and still gets each new edition; only the relay is not read.

Usage: merge_sync.py site/data/sync.json     (env SYNC_TOPIC, SYNC_FP, SITE_URL, EDITION_FILE, TAPS_FILE; RELAY_URL for tests)
Exit 3 means the live copy could not be read; the workflow then leaves the site as it is."""
import hashlib, json, os, re, subprocess, sys, time

from take_taps import FIELDS, KEEP_OP_DAYS, valid as valid_env

OUT = sys.argv[1] if len(sys.argv) > 1 else 'site/data/sync.json'
TOPIC = os.environ.get('SYNC_TOPIC', '').strip()
FP = os.environ.get('SYNC_FP', '').strip()
SITE = os.environ.get('SITE_URL', '').strip().rstrip('/') + '/'
RELAY = os.environ.get('RELAY_URL', 'https://ntfy.sh/').strip().rstrip('/') + '/'
UA = 'the-landing archive (personal use)'
DAY = 86400
KEEP_STATES = 3          # newest complete editions kept
MAX_BYTES = 3_000_000

if not re.fullmatch(r'[0-9a-f]{8}', FP):
    print('SYNC_FP not set; nothing to do', file=sys.stderr); sys.exit(0)
TOPIC_OK = bool(re.fullmatch(r'[A-Za-z0-9_-]{8,64}', TOPIC))
if not TOPIC: print('no relay address yet (the TAP_ADDRESS secret is not set): keeping the copy and adding editions only', file=sys.stderr)
elif not TOPIC_OK: print('the TAP_ADDRESS secret is not a relay address (letters, digits, - and _ only, 8 to 64 of them): the relay is not read', file=sys.stderr)
CHECK = hashlib.sha256(('relay check:' + TOPIC).encode()).hexdigest()[:16] if TOPIC_OK else ''


def valid(e): return valid_env(e, FP)


def curl(url, timeout=40):
    r = subprocess.run(['curl', '-sS', '-L', '-m', str(timeout), '-A', UA, '-w', '\n%{http_code}', url], capture_output=True, text=True, timeout=timeout + 20)
    if r.returncode != 0: return None, r.stderr.strip()[:200]
    body, _, code = r.stdout.rpartition('\n')
    return int(code or 0), body


# 1. Start from the copy the live site is serving (nothing is kept in the repository).
events, live_check = [], ''
if SITE != '/':
    code, body = curl(SITE + 'data/sync.json?t=' + str(int(time.time())))
    if code == 200:
        try:
            j = json.loads(body); events = [e for e in (j.get('events', []) if isinstance(j, dict) else []) if valid(e)]
            live_check = str(j.get('relay') or '') if isinstance(j, dict) else ''
        except Exception as err:
            print('live copy unreadable, starting over:', err, file=sys.stderr)
    elif code == 404:
        print('no live copy yet; starting one')
    else:
        print('could not read the live copy:', code, body, file=sys.stderr); sys.exit(3)
have = {e['id'] for e in events}
live_ids = sorted(have)

# 2. Add what is new on the relay. The relay limits each address, and build machines share theirs, so a refusal
#    gets a few more tries; if it still says no, the copy simply stays as it is until the next run.
code, body = 0, ''
for attempt in range(4 if TOPIC_OK else 0):
    code, body = curl(f'{RELAY}{TOPIC}/json?poll=1&since=12h')
    if code == 200 or (code and code != 429 and code < 500): break
    time.sleep(6)
added = 0
if TOPIC_OK and code != 200:
    print('relay did not answer:', code, (body or '')[:200], file=sys.stderr)
elif TOPIC_OK:
    for line in body.splitlines():
        try:
            m = json.loads(line)
            if m.get('event') != 'message': continue
            e = json.loads(m.get('message') or '')
        except Exception:
            continue
        if not valid(e) or e['id'] in have: continue
        keep = {k: e[k] for k in FIELDS}
        keep['rt'] = int(m.get('time') or time.time())
        events.append(keep); have.add(e['id']); added += 1

# 2b. Add the newest sealed edition the agent put on the repository's "editions" branch (the workflow fetches it to
#     EDITION_FILE). This is the main way editions arrive now; the relay is the fallback.
ed = os.environ.get('EDITION_FILE', '').strip()
if ed and os.path.exists(ed):
    try:
        for e in json.load(open(ed)).get('events', []):
            if not valid(e) or e['id'] in have: continue
            keep = {k: e[k] for k in FIELDS}
            keep['rt'] = int(time.time())
            events.append(keep); have.add(e['id']); added += 1
    except Exception as err:
        print('edition file unreadable:', err, file=sys.stderr)

# 2c. Add the taps the phone app handed to this workflow, now and in the last days (take_taps.py keeps them on the
#     "taps" branch and leaves them in TAPS_FILE, each with the time it arrived).
tf = os.environ.get('TAPS_FILE', '').strip()
if tf and os.path.exists(tf):
    try:
        for e in json.load(open(tf)).get('events', []):
            if not valid(e) or e['k'] != 'o' or e['id'] in have: continue
            keep = {k: e[k] for k in FIELDS}
            keep['rt'] = int(e.get('rt') or time.time())
            events.append(keep); have.add(e['id']); added += 1
    except Exception as err:
        print('taps file unreadable:', err, file=sys.stderr)

# 3. Trim: the newest complete editions, editions still arriving, and recent taps.
now = time.time()
age = lambda e: now - (e.get('rt') or e['ts'] / 1000)
groups = {}
for e in events: groups.setdefault(e['g'], []).append(e)
complete = lambda g: len({e['i'] for e in groups[g]}) == groups[g][0]['n']
states = sorted([g for g in groups if groups[g][0]['k'] == 's'], key=lambda g: groups[g][0]['ts'])
keep_g = set([g for g in states if complete(g)][-KEEP_STATES:])
keep_g |= {g for g in states if not complete(g) and min(age(e) for e in groups[g]) < 6 * 3600}
keep_g |= {g for g in groups if groups[g][0]['k'] == 'o' and min(age(e) for e in groups[g]) < KEEP_OP_DAYS * DAY}
events = sorted([e for e in events if e['g'] in keep_g], key=lambda e: (e['ts'], e['g'], e['i']))
while events and sum(len(e['ct']) for e in events) > MAX_BYTES:
    first_op = next((e['g'] for e in events if e['k'] == 'o'), None)
    if first_op is None: break
    events = [e for e in events if e['g'] != first_op]

os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
with open(OUT, 'w') as fh:
    copy = {'v': 1, 'note': 'Sealed messages for The Landing. Only the owner’s devices can read them.'}
    if CHECK: copy['relay'] = CHECK     # a check of the relay address, never the address
    copy['events'] = events
    json.dump(copy, fh, separators=(',', ':'))
same = sorted(e['id'] for e in events) == live_ids and CHECK == live_check
print(('unchanged' if same else 'changed') + f': +{added} new, {len(events)} kept ({sum(1 for g in keep_g if groups[g][0]["k"] == "s")} editions)')
