#!/usr/bin/env python3
"""The agent's side of the phone app: bring the phone's taps in, and send the new edition out.

The page's notes live in a private database. The phone app can't reach it, so each morning the agent:

  collect   reads the sealed taps the phone handed to GitHub (the repository's "taps" branch and the site's sealed
            copy) and any on the relay, opens them with the key, checks each one against a short list of things a tap
            is allowed to change, and applies them to an export of the database. It writes the documents that changed,
            for the agent to save back.
  publish   takes a fresh export, packs it into one edition and seals it. It puts the sealed edition on GitHub (the
            repository's "editions" branch, then asks the site to publish it), the way the ferry app works, and
            falls back to the relay only if GitHub can't be reached. --via relay|both changes that.

Since December 9, 2026 Claude's scheduled runs have no tool that saves the private database as files, and a run must
never read the keys into its own log. So the private page carries the export itself (see "carrying the page" in
page.js), and three small commands do the run's side of it:
  ask       makes a one-time key pair for this run and prints the job to write into the page's database (jobs/<id>).
  unpack    opens the sealed picture the page saved for that job (read back with read_asset) into an export folder.
  pack      seals the documents that collect changed, with the phone key, into a picture for the page to write back.

The key never leaves the agent's sandbox, the private database and the owner's devices. Neither does the private relay
address, which is made from the key. The relay takes nothing from web apps since December 16, 2026, so the phone's taps
come through GitHub (see take_taps.py). The relay still carries an edition when GitHub can't, and the taps of another
of the owner's apps, which uses the first address. collect reads both addresses, and "address" in what it prints says
whether the site's copy has the private one (as a locked GitHub secret).

Usage:
  landing_sync.py ask     --job-dir DIR
  landing_sync.py unpack  --png FILE --job-dir DIR --export DIR
  landing_sync.py pack    --out DIR --export DIR
  landing_sync.py check   --export DIR --key-file FILE
  landing_sync.py collect --export DIR --key-file FILE --out DIR
  landing_sync.py publish --export DIR --key-file FILE --out DIR
An export is one folder per collection (areas, loops, days, meta, ...) holding one JSON file per document, named
<document id>.json, either the document's fields or {id, data, version}. The key file is the key itself, or the
private page's meta/app document as exported (the key is read from its "key" field and never printed).
Needs: pip install cryptography."""
import argparse, base64, copy, datetime, gzip, hashlib, json, os, re, secrets, struct, subprocess, sys, tempfile, time, zlib

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

RELAY = 'https://ntfy.sh/'
SITE = 'https://hectrvictorious.github.io/the-landing/'
REPO = 'Hectrvictorious/the-landing'
TAPS = f'https://raw.githubusercontent.com/{REPO}/taps/taps.json'     # the phone's taps as the site's workflow took them (take_taps.py)
CHUNK = 2700
UA = 'the-landing agent (personal use)'
YMD = re.compile(r'^\d{4}-\d{2}-\d{2}$')
B64 = re.compile(r'^[A-Za-z0-9_-]+$')
COLLECTIONS = ['areas', 'stars', 'loops', 'days', 'feeds', 'inbox', 'asks', 'learned', 'checkins', 'readings', 'weeks', 'habits', 'meta']
NEVER_PUBLISH = {'meta/app', 'meta/sync', 'meta/github'}
DAY = 86400
HOLD_DAYS = 3        # a tap whose document is missing from the export waits this long before it is given up on
MAX_OP_DAYS = 40     # taps older than this are not applied. Each edition tells the app ("tapDays"), which keeps older ones and doesn't send them
KEEP_FOLDED_DAYS = 50  # how long the private page remembers which taps it has brought in (longer than MAX_OP_DAYS, so none is applied twice)
TELL_FOLDED_DAYS = 8   # how far back an edition tells devices "these are in" (the site keeps taps for 6 days)

b64e = lambda b: base64.urlsafe_b64encode(b).decode().rstrip('=')
b64d = lambda s: base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


class Key:
    def __init__(self, raw):
        raw = raw.strip()
        try: b = b64d(raw) if B64.match(raw) else b''
        except Exception: b = b''
        if len(b) != 32: sys.exit('the key file does not hold a 32-byte key')
        self.aes = AESGCM(b)
        self.fp = hashlib.sha256(b).hexdigest()[:8]
        self.topic = 'tl' + hashlib.sha256(('topic:' + raw).encode()).hexdigest()[:22]
        # The private address (December 2026). The first one, above, was once written in the site's public settings; this
        # one exists only where the key does and in the site's locked GitHub secret. The site shows it has it with this
        # short check, never the address.
        self.topic2 = 'tl' + hashlib.sha256(('relay2:' + raw).encode()).hexdigest()[:30]
        self.check = hashlib.sha256(('relay check:' + self.topic2).encode()).hexdigest()[:16]


def read_key(path):
    """The key file may be the bare key, or the page's meta/app document as it was exported."""
    try: text = open(path, encoding='utf-8').read().strip()
    except Exception: sys.exit('the key file could not be read')
    if text.startswith('{'):
        try:
            j = json.loads(text)
            if isinstance(j.get('data'), dict): j = j['data']
            text = str(j.get('key', ''))
        except Exception: sys.exit('the key file could not be read')
    return Key(text)


def aad(e): return '|'.join(['L1', e['fp'], e['id'], e['k'], str(e['ts']), e['g'], str(e['i']), str(e['n'])]).encode()


def seal_group(key, k, data, g, ts):
    n = max(1, -(-len(data) // CHUNK)); out = []
    for i in range(n):
        e = {'v': 1, 'fp': key.fp, 'id': f'{g}.{i}', 'k': k, 'ts': ts, 'g': g, 'i': i, 'n': n}
        iv = secrets.token_bytes(12)
        e['iv'] = b64e(iv); e['ct'] = b64e(key.aes.encrypt(iv, data[i * CHUNK:(i + 1) * CHUNK], aad(e)))
        out.append(e)
    return out


def valid_env(e, fp):
    return (isinstance(e, dict) and e.get('v') == 1 and e.get('fp') == fp and e.get('k') in ('o', 's')
            and isinstance(e.get('g'), str) and 8 <= len(e['g']) <= 40 and B64.match(e['g'])
            and isinstance(e.get('i'), int) and isinstance(e.get('n'), int) and 1 <= e['n'] <= 400 and 0 <= e['i'] < e['n']
            and e.get('id') == f"{e['g']}.{e['i']}" and isinstance(e.get('ts'), int)
            and isinstance(e.get('iv'), str) and isinstance(e.get('ct'), str) and len(e['ct']) <= 8000)


def curl(args, timeout=40):
    try: r = subprocess.run(['curl', '-sS', '-L', '-m', str(timeout), '-A', UA, '-w', '\n%{http_code}'] + args, capture_output=True, text=True, timeout=timeout + 20)
    except Exception as err: return 0, str(err)[:200]
    if r.returncode != 0: return 0, r.stderr.strip()[:200]
    body, _, code = r.stdout.rpartition('\n')
    return int(code or 0), body


# The relay allows each internet address so many requests and messages a day. An agent's sandbox shares its
# addresses with many others, and every new connection can leave through a different one: some are already over
# the limit (the relay answers 429) while others are fine. So a refusal is tried again on a new connection.
def get_retry(url, tries=6):
    code, body = 0, ''
    for attempt in range(tries):
        code, body = curl([url])
        if code not in (0, 429) and code < 500: break
        time.sleep(1.5 + attempt)
    return code, body


def post_all(url, envs, attempts=90):
    """Post every envelope. Each round sends all that are still waiting over ONE connection (one curl run), and
    stops at the first refusal, so an address that is over its limit costs a single request. Whatever a connection
    accepts is done; the rest wait for the next connection.
    Returns (indexes never accepted, last answer, rounds used)."""
    waiting, last, rounds, dead = list(range(len(envs))), 0, 0, 0
    with tempfile.TemporaryDirectory() as tmp:
        for i, e in enumerate(envs):
            with open(os.path.join(tmp, f'{i}.json'), 'w') as fh: fh.write(json.dumps(e, separators=(',', ':')))
        for attempt in range(attempts):
            rounds += 1; args = ['--fail-early']
            for n, i in enumerate(waiting):
                if n: args.append('--next')
                args += ['-sS', '-f', '-m', '40', '-A', UA, '-o', os.devnull, '-w', '%{http_code}\n', '-X', 'POST', '-H', 'Content-Type: text/plain',
                         '--data-binary', '@' + os.path.join(tmp, f'{i}.json'), url]
            try: codes = [int(c) for c in subprocess.run(['curl'] + args, capture_output=True, text=True, timeout=60 * len(waiting) + 30).stdout.split() if c.isdigit()]
            except Exception: codes = []
            # codes holds one answer per envelope tried, in order; curl stopped after the first one that wasn't accepted
            waiting = [i for n, i in enumerate(waiting) if not (n < len(codes) and codes[n] == 200)]
            answered = any(c > 0 for c in codes)
            if answered: last = next((c for c in codes if c != 200), 200)
            if not waiting: return [], 200, rounds
            if answered and last not in (200, 429) and last < 500: break   # refused for a reason another connection won't fix
            dead = 0 if answered else dead + 1
            if dead >= 6: last = 0; break                                    # nothing is answering at all: no network, or the relay is down
            time.sleep(1.5 if attempt < 30 else 3)
    return waiting, last, rounds


# ---------- the export ----------
def load_export(root):
    """path -> {'data': fields, 'version': n or None}. Accepts raw documents or {id, data, version} wrappers."""
    docs = {}
    def take(col, fallback_id, obj):
        if isinstance(obj, dict) and isinstance(obj.get('data'), dict) and ('id' in obj or 'version' in obj or 'updatedAt' in obj):
            did = str(obj.get('id') or fallback_id); docs[f'{col}/{did}'] = {'data': obj['data'], 'version': obj.get('version')}
        elif isinstance(obj, dict):
            docs[f'{col}/{fallback_id}'] = {'data': obj, 'version': None}
    for col in sorted(os.listdir(root)):
        cdir = os.path.join(root, col)
        if not os.path.isdir(cdir): continue
        for dirpath, _, files in os.walk(cdir):
            for name in sorted(files):
                p = os.path.join(dirpath, name); stem = os.path.splitext(name)[0]
                try:
                    text = open(p, encoding='utf-8').read()
                    if name.endswith(('.jsonl', '.ndjson')):
                        for line in text.splitlines():
                            if line.strip(): take(col, stem, json.loads(line))
                        continue
                    if not name.endswith('.json'): continue
                    obj = json.loads(text)
                except Exception as err:
                    print('skipped unreadable file', p, err, file=sys.stderr); continue
                if isinstance(obj, list):
                    for item in obj: take(col, stem, item)
                elif isinstance(obj, dict) and isinstance(obj.get('documents'), list):
                    for item in obj['documents']: take(col, stem, item)
                else:
                    take(col, stem, obj)
    return docs


# ---------- what a tap may change ----------
STATUS = {'open', 'unsure', 'waiting', 'done', 'dropped'}
LOOP_UPD = {'status', 'snoozeUntil', 'passes', 'passedOn', 'doneAt', 'doneVia', 'droppedAt', 'blocker', 'blockerOn', 'stepTicks', 'steps', 'stepsBy', 'handoff', 'updatedAt', 'by'}
# Handing a loop to Claude: a tap may ask, add a note, ask for changes, take it back, or say "looks good".
# It may never write the result; only the run does that.
HAND_KEYS = {'status', 'askedAt', 'note', 'changes', 'seenAt', 'cancelledAt'}
HAND_STATUS = {'asked', 'seen', 'cancelled'}
LOOP_NEW = {'title', 'area', 'status', 'why', 'firstStep', 'minutes', 'due', 'kind', 'weight', 'source', 'since', 'offered', 'lastOffered', 'snoozeUntil', 'doneAt', 'updatedAt', 'by'}
ASK_UPD = {'status', 'answer', 'answeredAt', 'skippedOn', 'showOn', 'updatedAt', 'by'}
LEARN_UPD = {'ok', 'okOn', 'correction', 'updatedAt', 'by'}
# The one habit: a tap may answer a day, say what got in the way, say how automatic it feels, change the words,
# and start, pause, keep or let go of a habit. It may never write the run's note or suggestion, or delete a habit.
HABIT_STATUS = {'idea', 'building', 'paused', 'kept', 'dropped'}
HABIT_WORDS = {'title': 120, 'anchor': 160, 'tiny': 200, 'after': 120, 'when': 12}
HABIT_DATES = {'startedOn', 'pausedOn', 'keptOn', 'droppedOn', 'adjustOn', 'keepAskedOn', 'suggestAnswered'}
HABIT_MAPS = {'days': {'yes', 'no', ''}, 'miss': {'forgot', 'time', 'energy', 'skip', ''}, 'feel': {'effort', 'easier', 'auto', ''}}
HABIT_UPD = set(HABIT_WORDS) | HABIT_DATES | set(HABIT_MAPS) | {'status', 'updatedAt', 'by'}
HABIT_NEW = HABIT_UPD | {'area', 'why', 'order'}
ID_OK = re.compile(r'^[A-Za-z0-9_.~:@+-]{1,80}$')
# A day of numbers from the smart ring, sent by the phone's Health page as one whole document (ring/<date>). It replaces
# the day each time it is sent. It is kept in the private page only: editions don't carry it back to the phone,
# which keeps its own copy. Since Dec 10, 2026 a day may also carry the night that ended that morning (sleep, in
# minutes from that day's midnight; an evening start is negative) and the ring's own half-hourly HRV (ms), stress
# (1 to 100) and skin temperature (degrees Celsius), each as [minute, value] pairs. The phone sends those only once
# meta/config.ringFields names them, so an older copy of this tool never sees them.
RING_KEYS = {'day', 'by', 'at', 'range', 'hr', 'rest', 'low', 'high', 'avg', 'steps', 'meters', 'kcal', 'stepsByHour', 'spot', 'spo2', 'battery', 'fw',
             'sleep', 'hrv', 'stress', 'temp'}
# Since Dec 19, 2026 the night is the corrected one (health.js nightOf): fall is the minutes it took to fall asleep,
# and ringStart is when the ring itself said sleep began.
SLEEP_KEYS = {'start', 'end', 'asleep', 'deep', 'light', 'rem', 'awake', 'fall', 'ringStart'}

scalar = lambda v, n=400: v is None or isinstance(v, (bool, int, float)) or (isinstance(v, str) and len(v) <= n)
ticks_ok = lambda t: isinstance(t, dict) and len(t) <= 60 and all(isinstance(k, str) and len(k) <= 60 and (v is False or (isinstance(v, str) and len(v) <= 40)) for k, v in t.items())


def ring_values(did, d):
    """Return None when a day of ring numbers is well-formed, or which part isn't."""
    isnum = lambda v, lo, hi: isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi
    nums = lambda v, n, lo, hi: isinstance(v, list) and len(v) <= n and all(isnum(x, lo, hi) for x in v)
    pairs = lambda v, n, lo, hi: isinstance(v, list) and len(v) <= n and all(isinstance(q, list) and len(q) == 2 and isnum(q[0], 0, 1439) and isnum(q[1], lo, hi) for q in v)
    if not set(d) <= RING_KEYS: return 'ring fields'
    if d.get('day') != did or d.get('by') != 'ring': return 'ring day'
    rules = {
        'range': lambda v: isnum(v, 1, 60), 'hr': lambda v: nums(v, 1440, 0, 255),
        'rest': lambda v: isnum(v, 20, 250), 'low': lambda v: isnum(v, 20, 250), 'high': lambda v: isnum(v, 20, 250), 'avg': lambda v: isnum(v, 20, 250),
        'steps': lambda v: isnum(v, 0, 200000), 'meters': lambda v: isnum(v, 0, 400000), 'kcal': lambda v: isnum(v, 0, 20000),
        'stepsByHour': lambda v: nums(v, 24, 0, 60000), 'spot': lambda v: pairs(v, 600, 20, 250), 'spo2': lambda v: pairs(v, 48, 50, 100),
        'battery': lambda v: isnum(v, 0, 100), 'at': lambda v: scalar(v, 40), 'fw': lambda v: scalar(v, 40), 'day': lambda v: True, 'by': lambda v: True,
        'sleep': lambda v: isinstance(v, dict) and set(v) <= SLEEP_KEYS and isnum(v.get('start'), -720, 1439) and isnum(v.get('end'), 0, 1439)
                           and all(isnum(v.get(k, 0), 0, 1440) for k in ('asleep', 'deep', 'light', 'rem', 'awake', 'fall'))
                           and isnum(v.get('ringStart', 0), -720, 1439),
        'hrv': lambda v: pairs(v, 48, 5, 250), 'stress': lambda v: pairs(v, 48, 1, 100), 'temp': lambda v: pairs(v, 48, 25, 42),
    }
    bad = sorted(k for k, v in d.items() if not rules[k](v))
    return 'ring ' + bad[0] if bad else None


def habit_values(d):
    """Return None when a habit's fields are well-formed, or which part isn't."""
    if 'status' in d and d['status'] not in HABIT_STATUS: return 'habit status'
    for k, n in HABIT_WORDS.items():
        if k in d and not (isinstance(d[k], str) and len(d[k]) <= n): return 'habit words'
    for k in HABIT_DATES:
        if k in d and not (isinstance(d[k], str) and (d[k] == '' or YMD.match(d[k]))): return 'habit dates'
    for k, allowed in HABIT_MAPS.items():
        if k in d and not (isinstance(d[k], dict) and len(d[k]) <= 400 and all(isinstance(day, str) and YMD.match(day) and isinstance(v, str) and v in allowed for day, v in d[k].items())): return 'habit ' + k
    return None if all(scalar(d.get(k)) for k in ('updatedAt', 'by', 'area', 'why', 'order')) else 'habit values'


def check_op(o, docs):
    """Return None when the tap is allowed, or the reason it isn't."""
    if not (isinstance(o, dict) and isinstance(o.get('id'), str) and isinstance(o.get('ts'), (int, float)) and o.get('w') in ('set', 'upd', 'del') and isinstance(o.get('p'), str)): return 'shape'
    parts = o['p'].split('/')
    if len(parts) != 2 or not ID_OK.match(parts[1]): return 'path'
    col, did = parts; w = o['w']; d = o.get('d'); exists = o['p'] in docs
    if o['ts'] < (time.time() - MAX_OP_DAYS * DAY) * 1000: return 'too old'
    if w != 'del' and not isinstance(d, dict): return 'no data'
    if w != 'del' and len(json.dumps(d)) > 9000: return 'too big'
    if w == 'upd' and not exists and col in ('loops', 'asks', 'learned', 'days', 'weeks', 'checkins', 'habits'): return 'missing'
    if col == 'loops':
        if w == 'upd':
            if not set(d) <= LOOP_UPD: return 'loop fields'
            if 'status' in d and d['status'] not in STATUS: return 'loop status'
            if 'stepTicks' in d and not ticks_ok(d['stepTicks']): return 'step ticks'
            if 'steps' in d and not (isinstance(d['steps'], list) and len(d['steps']) <= 8 and all(isinstance(s, dict) and set(s) <= {'id', 'text', 'minutes'} and scalar(s.get('id'), 40) and scalar(s.get('text'), 200) for s in d['steps'])): return 'steps'
            if 'handoff' in d:
                h = d['handoff']
                if not (isinstance(h, dict) and set(h) <= HAND_KEYS and h.get('status', 'asked') in HAND_STATUS and all(scalar(v, 700) for v in h.values())): return 'hand-off'
            return None if all(scalar(v) for k, v in d.items() if k not in ('stepTicks', 'steps', 'handoff')) else 'loop values'
        if w == 'set':
            if exists or not set(d) <= LOOP_NEW or d.get('by') != 'page' or d.get('status') != 'open': return 'new loop'
            return None if isinstance(d.get('title'), str) and 0 < len(d['title']) <= 200 and all(scalar(v) for v in d.values()) else 'new loop values'
        return 'loops cannot be deleted from the phone'
    if col == 'asks':
        if w != 'upd' or not set(d) <= ASK_UPD: return 'ask fields'
        if 'status' in d and d['status'] not in ('open', 'answered', 'skipped'): return 'ask status'
        a = d.get('answer', '')
        if not (scalar(a) or (isinstance(a, list) and len(a) <= 12 and all(isinstance(x, str) and len(x) <= 300 for x in a))): return 'answer'
        return None if all(scalar(v) for k, v in d.items() if k != 'answer') else 'ask values'
    if col == 'learned':
        return None if w == 'upd' and set(d) <= LEARN_UPD and all(scalar(v) for v in d.values()) else 'learned fields'
    if col == 'checkins':
        if w == 'del' or not YMD.match(did): return 'check-in'
        return None if len(d) <= 40 and all(isinstance(k, str) and len(k) <= 40 and scalar(v) for k, v in d.items()) else 'check-in values'
    if col == 'readings':
        if w == 'del': return None
        if w != 'set' or exists or not set(d) <= {'sys', 'dia', 'pulse', 'weight', 'at', 'day', 'by', 'note'}: return 'reading'
        num = lambda k, lo, hi: k not in d or (isinstance(d[k], (int, float)) and not isinstance(d[k], bool) and lo <= d[k] <= hi)
        return None if num('sys', 50, 280) and num('dia', 30, 200) and num('pulse', 25, 250) and num('weight', 50, 800) and scalar(d.get('at'), 40) and scalar(d.get('day'), 12) and scalar(d.get('note')) else 'reading values'
    if col == 'weeks':
        if not YMD.match(did): return 'week'
        if w == 'upd': return None if set(d) <= {'ticks', 'updatedAt'} and ticks_ok(d.get('ticks', {})) and scalar(d.get('updatedAt')) else 'week ticks'
        if w == 'set' and not exists:
            items = d.get('items')
            ok = (set(d) <= {'week', 'items', 'ticks', 'madeBy', 'updatedAt'} and isinstance(items, list) and len(items) <= 20
                  and all(isinstance(x, dict) and set(x) <= {'id', 'label', 'when', 'area', 'note'} and all(scalar(v, 200) for v in x.values()) for x in items) and ticks_ok(d.get('ticks', {})))
            return None if ok else 'new week'
        return 'week'
    if col == 'inbox':
        if w == 'del': return None
        if w != 'set' or exists or not set(d) <= {'kind', 'text', 'value', 'ref', 'at', 'day', 'handled'}: return 'note'
        return None if d.get('kind') in ('capture', 'answer') and d.get('handled') is False and scalar(d.get('text', ''), 4000) and all(scalar(d.get(k)) for k in ('value', 'ref', 'at', 'day')) else 'note values'
    if col == 'days':
        if w != 'upd' or not YMD.match(did) or not set(d) <= {'ticks', 'question'}: return 'day'
        q = d.get('question', {})
        return None if ticks_ok(d.get('ticks', {})) and isinstance(q, dict) and set(q) <= {'answered', 'answeredAt'} and all(scalar(v, 100) for v in q.values()) else 'day values'
    if col == 'habits':
        if w == 'upd': return habit_values(d) if set(d) <= HABIT_UPD else 'habit fields'
        if w == 'set':
            if exists or not set(d) <= HABIT_NEW or d.get('by') != 'page' or d.get('status') not in ('building', 'paused'): return 'new habit'
            return habit_values(d) if isinstance(d.get('title'), str) and d['title'].strip() else 'new habit values'
        return 'habits cannot be deleted from the phone'
    if col == 'ring':
        if not YMD.match(did): return 'ring day'
        if w != 'set': return 'ring days are only ever sent whole from the phone'
        return ring_values(did, d)
    if col == 'meta' and did == 'next':
        return None if w == 'set' and set(d) <= {'loopId', 'title', 'forDate', 'pickedAt', 'by'} and all(scalar(v) for v in d.values()) else 'pick'
    return 'that part of the page cannot be changed from the phone'


def export_problems(docs):
    """A half-empty or misnamed export would make good taps look like bad ones, so look before touching anything."""
    cols = {}
    for p in docs: cols[p.split('/')[0]] = cols.get(p.split('/')[0], 0) + 1
    problems = []
    if not docs: problems.append('the export folder holds no documents')
    for need in ('loops', 'days', 'areas', 'meta'):
        if docs and not cols.get(need): problems.append(f'no documents under {need}/')
    if docs and 'meta/config' not in docs: problems.append('meta/config is missing (expected the file meta/config.json)')
    if any(not YMD.match(p.split('/')[1]) for p in docs if p.startswith('days/')): problems.append('files under days/ should be named by date, like 2026-11-10.json')
    return cols, problems


def cmd_check(a):
    docs = load_export(a.export); cols, problems = export_problems(docs)
    if 'meta/app' not in docs: problems.append('meta/app is missing: the phone app has not been set up')
    try: key = read_key(a.key_file); fp = key.fp
    except SystemExit as err: problems.append(str(err)); fp = ''
    app = docs.get('meta/app', {}).get('data', {})
    if fp and app.get('fp') and app['fp'] != fp: problems.append('the key does not match the fingerprint in meta/app')
    print(json.dumps({'ok': not problems, 'collections': cols, 'problems': problems}))
    sys.exit(0 if not problems else 3)


def merge(a, b):
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(a.get(k), dict): merge(a[k], v)
        else: a[k] = copy.deepcopy(v)
    return a


def fetch_envelopes(key, relay, site, taps):
    """Everything sealed with this key on the repository's "taps" branch, in the site's copy or still on the relay
    (both addresses). Also says whether the site's copy has the private address."""
    envs, notes, private = {}, [], False
    code, body = get_retry(taps, tries=3)
    if code == 200:
        try: envs.update({e['id']: e for e in json.loads(body).get('events', []) if valid_env(e, key.fp)})
        except Exception: notes.append('the taps branch was unreadable')
    elif code != 404: notes.append(f'the taps branch did not answer ({code})')
    for topic in (key.topic2, key.topic):
        code, body = get_retry(f'{relay}{topic}/json?poll=1&since=12h')
        if code == 200:
            for line in body.splitlines():
                try:
                    m = json.loads(line)
                    if m.get('event') == 'message':
                        e = json.loads(m.get('message') or '')
                        if valid_env(e, key.fp): envs.setdefault(e['id'], e)
                except Exception: pass
        elif f'the relay did not answer ({code})' not in notes: notes.append(f'the relay did not answer ({code})')
    code, body = get_retry(f'{site}data/sync.json?t={int(time.time())}', tries=3)
    if code == 200:
        try:
            newest = 0
            j = json.loads(body); private = isinstance(j, dict) and j.get('relay') == key.check
            for e in j.get('events', []):
                if valid_env(e, key.fp):
                    envs.setdefault(e['id'], e)
                    if e['k'] == 's': newest = max(newest, e['ts'])
            days = (time.time() - newest / 1000) / 86400 if newest else 0
            if days > 2.2: notes.append(f"the site's sealed copy last received an edition {days:.0f} days ago")
        except Exception: notes.append('the site\'s sealed copy was unreadable')
    elif code != 404: notes.append(f'the site\'s sealed copy did not answer ({code})')
    return list(envs.values()), notes, private


def site_has_private(key, site):
    """True when the site's copy shows it has the private address, so the phone has moved its taps there."""
    code, body = get_retry(f'{site}data/sync.json?t={int(time.time())}', tries=3)
    try: return code == 200 and json.loads(body).get('relay') == key.check
    except Exception: return False


def open_groups(key, envs, kind):
    groups = {}
    for e in envs:
        if e['k'] == kind: groups.setdefault(e['g'], {})[e['i']] = e
    out = []
    for g, parts in groups.items():
        n = next(iter(parts.values()))['n']
        if len(parts) != n: continue
        try: out.append((g, b''.join(key.aes.decrypt(b64d(parts[i]['iv']), b64d(parts[i]['ct']), aad(parts[i])) for i in range(n))))
        except Exception: pass   # not sealed with this key, or damaged
    return out


def cmd_collect(a):
    key = read_key(a.key_file); docs = load_export(a.export)
    cols, problems = export_problems(docs)
    if problems: print(json.dumps({'ok': False, 'problems': problems, 'collections': cols})); sys.exit(3)
    sync = copy.deepcopy(docs.get('meta/sync', {}).get('data', {})); folded = sync.get('folded', {}) if isinstance(sync.get('folded'), dict) else {}
    envs, notes, private = fetch_envelopes(key, a.relay, a.site, a.taps)
    ops = []; now = time.time()
    for g, raw in open_groups(key, envs, 'o'):
        try: o = json.loads(raw.decode())
        except Exception: continue
        if not (isinstance(o, dict) and o.get('id') == g): continue
        if g in folded: folded[g] = int(now)      # still being sent, so its device missed the word: the next edition names it again
        else: ops.append(o)
    ops.sort(key=lambda o: (o.get('ts', 0), o.get('id', '')))
    work = {p: copy.deepcopy(v['data']) for p, v in docs.items()}
    changed, deleted, applied, rejected, held, touched, replaced = set(), set(), [], [], [], {}, set()
    for o in ops:
        # A check-in or a week's list first made on the phone may already exist here (made on the page the same day).
        # Then the phone's whole-document write becomes an addition, so neither side's taps are lost.
        if isinstance(o, dict) and o.get('w') == 'set' and isinstance(o.get('d'), dict) and o.get('p') in work:
            if str(o['p']).startswith('checkins/'): o = dict(o, w='upd')
            elif str(o['p']).startswith('weeks/'): o = dict(o, w='upd', d={k: v for k, v in o['d'].items() if k in ('ticks', 'updatedAt')})
        why = check_op(o, work)
        if why == 'missing' and o['ts'] > (now - HOLD_DAYS * DAY) * 1000:
            held.append({'id': o.get('id'), 'p': o.get('p')}); continue      # its document isn't in this export: leave it for the next run
        if why: rejected.append({'id': o.get('id'), 'p': o.get('p'), 'why': why}); folded[o['id']] = int(now); continue
        p = o['p']
        if o['w'] == 'set': work[p] = copy.deepcopy(o['d']); deleted.discard(p); changed.add(p); replaced.add(p)
        elif o['w'] == 'upd': merge(work[p], o['d']); changed.add(p); touched.setdefault(p, set()).update(o['d'].keys())
        elif p in work: del work[p]; changed.discard(p); deleted.add(p)
        applied.append(o); folded[o['id']] = int(now)
    cut = now - KEEP_FOLDED_DAYS * DAY
    sync['folded'] = {k: v for k, v in folded.items() if isinstance(v, (int, float)) and v > cut}
    sync['collectedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
    os.makedirs(a.out, exist_ok=True); manifest = []
    def put(path, data, mode, **extra):
        # mode says how to save it: "set" = write the whole document from "file"; "merge" = only the fields the taps
        # changed, whole, from "patch_file" (same result as "file" if nothing else changed meanwhile); "delete".
        col, did = path.split('/'); f = os.path.join(a.out, 'changed', col, did + '.json'); os.makedirs(os.path.dirname(f), exist_ok=True)
        json.dump(data, open(f, 'w'), ensure_ascii=False)
        entry = {'collection': col, 'doc_id': did, 'mode': mode, 'file': os.path.abspath(f), 'version': docs.get(path, {}).get('version'), 'existed': path in docs}
        if mode == 'merge':
            pf = os.path.join(a.out, 'patch', col, did + '.json'); os.makedirs(os.path.dirname(pf), exist_ok=True)
            json.dump({k: data[k] for k in sorted(touched.get(path, ())) if k in data}, open(pf, 'w'), ensure_ascii=False)
            entry['patch_file'] = os.path.abspath(pf)
        manifest.append(dict(entry, **extra))
    for p in sorted(changed): put(p, work[p], 'merge' if (p in docs and p not in replaced) else 'set')
    for p in sorted(deleted):
        if p in docs: put(p, dict(docs[p]['data'], deleted=True, handled=True), 'delete', deleted=True)
    put('meta/sync', sync, 'set')
    json.dump(manifest, open(os.path.join(a.out, 'changed.json'), 'w'), indent=1)
    json.dump(applied, open(os.path.join(a.out, 'ops.json'), 'w'), ensure_ascii=False, indent=1)
    json.dump(rejected, open(os.path.join(a.out, 'rejected.json'), 'w'), indent=1)
    kinds = {}
    for o in applied: kinds[o['p'].split('/')[0]] = kinds.get(o['p'].split('/')[0], 0) + 1
    json.dump(held, open(os.path.join(a.out, 'held.json'), 'w'), indent=1)
    print(json.dumps({'ok': True, 'taps': len(applied), 'byPart': kinds, 'rejected': len(rejected), 'held': len(held), 'documentsToSave': len(manifest), 'notes': notes,
                      'address': 'private' if private else 'first'}))


def cmd_publish(a):
    key = read_key(a.key_file); docs = load_export(a.export)
    cols, problems = export_problems(docs)
    if problems: print(json.dumps({'ok': False, 'problems': problems, 'collections': cols})); sys.exit(3)
    now = datetime.datetime.now(datetime.timezone.utc)
    keep = {}
    for p, v in docs.items():
        col = p.split('/')[0]; d = v['data']
        if col not in COLLECTIONS or p in NEVER_PUBLISH or d.get('deleted') is True: continue
        if col == 'inbox' and d.get('handled') is not False: continue
        if col == 'loops' and d.get('status') in ('done', 'dropped'):
            when = d.get('doneAt') or d.get('droppedAt') or d.get('updatedAt') or ''
            try:
                if (now - datetime.datetime.fromisoformat(str(when).replace('Z', '+00:00'))).days > 14: continue
            except Exception: pass
        keep[p] = d
    newest = lambda col, n: set(sorted([p for p in keep if p.startswith(col + '/')], reverse=True)[n:])
    drop = newest('days', 7) | newest('checkins', 14) | newest('weeks', 2)
    readings = sorted([p for p in keep if p.startswith('readings/')], key=lambda p: str(keep[p].get('at', '')), reverse=True)
    drop |= set(readings[60:])
    for p in drop: keep.pop(p, None)
    folded = docs.get('meta/sync', {}).get('data', {}).get('folded', {})
    folded = dict(folded) if isinstance(folded, dict) else {}
    # What this run's collect brought in must be in the page's meta/sync by now. If the save was missed or garbled,
    # still tell the devices (so nothing shows twice) and say so, so it can be saved again.
    not_saved = 0
    try:
        mine = json.load(open(os.path.join(a.out, 'changed', 'meta', 'sync.json'))).get('folded', {})
        not_saved = len(set(mine) - set(folded)); folded.update(mine)
    except Exception: pass
    cutf = now.timestamp() - TELL_FOLDED_DAYS * DAY
    tell = sorted(k for k, v in folded.items() if isinstance(v, (int, float)) and v > cutf)
    sid = 'S' + now.strftime('%Y%m%d%H%M%S') + secrets.token_hex(3)
    base = {'v': 1, 'sid': sid, 'asOf': now.isoformat(timespec='milliseconds').replace('+00:00', 'Z'), 'folded': tell, 'tapDays': MAX_OP_DAYS, 'docs': keep}
    packed = gzip.compress(json.dumps(base, ensure_ascii=False, separators=(',', ':')).encode(), 9)
    envs = seal_group(key, 's', packed, sid, int(now.timestamp() * 1000))
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, 'edition.json'), 'w') as fh:
        json.dump({'v': 1, 'note': 'One sealed edition of The Landing. Only the owner’s devices can read it.', 'events': envs}, fh, separators=(',', ':'))
    summary = {'edition': sid, 'asOf': base['asOf'], 'documents': len(keep), 'bytes': len(packed), 'parts': len(envs)}
    if not_saved: summary['syncNotSaved'] = not_saved      # meta/sync in the page is missing this many of the taps collected this run
    # First way: GitHub, the way the ferry app works. The sealed edition goes onto the repository's "editions" branch
    # (one commit, replaced each time, so no history builds up), and the site's workflow is asked to refresh its backup copy.
    # The phone app reads edition.json from that branch itself (raw.githubusercontent.com), so it has the edition within minutes.
    gh = push_github(a.repo, os.path.join(a.out, 'edition.json'), sid, github_token(docs)) if a.via in ('github', 'both') else {'ok': False, 'why': 'not tried'}
    summary['github'] = gh
    # Second way, only when the first one failed (or when asked): the relay, as before.
    if a.via == 'relay' or (a.via == 'both') or not gh['ok']:
        # To the address the phone listens on first: the private one once the site's copy has it, the first one before.
        left, code, rounds = post_all(f'{a.relay}{key.topic2 if site_has_private(key, a.site) else key.topic}', envs)
        summary['relay'] = ({'ok': True, 'connections': rounds} if not left else
                            {'ok': False, 'sent': len(envs) - len(left), 'of': len(envs), 'connections': rounds,
                             'why': ('the relay turned every connection away: its daily limit for shared addresses was used up' if code == 429
                                     else 'the relay could not be reached' if code == 0 else f'the relay answered {code}')})
    summary['ok'] = bool(gh['ok'] or summary.get('relay', {}).get('ok'))
    summary['via'] = 'github' if gh['ok'] else ('relay' if summary['ok'] else 'nothing')
    json.dump(summary, open(os.path.join(a.out, 'published.json'), 'w'))
    print(json.dumps(summary))
    if not summary['ok']: sys.exit(2)


# ---------- the page carries the export (since December 9, 2026) ----------
EXPORT_INFO = b'the-landing export v1'
APPLY_ORDER_LAST = 'meta/sync'


def job_paths(d):
    return os.path.join(d, 'job.json'), os.path.join(d, 'job.key')


def cmd_ask(a):
    """A one-time P-256 key pair: the private half stays in the job folder (never printed), the public half goes into
    the job the run writes to jobs/<id>. The page seals its export to that key, so only this run can open it."""
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives import serialization
    os.makedirs(a.job_dir, exist_ok=True)
    jf, kf = job_paths(a.job_dir)
    priv = ec.generate_private_key(ec.SECP256R1())
    pub = priv.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    now = datetime.datetime.now(datetime.timezone.utc)
    jid = 'J' + now.strftime('%Y%m%d%H%M%S') + secrets.token_hex(3)
    fd = os.open(kf, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'wb') as fh:
        fh.write(priv.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    doc = {'want': 'export', 'to': b64e(pub), 'at': now.isoformat(timespec='seconds').replace('+00:00', 'Z'), 'state': 'asked'}
    json.dump({'job': jid, 'doc': doc}, open(jf, 'w'))
    print(json.dumps({'job': jid, 'path': 'jobs/' + jid, 'doc': doc}))


def png_write(path, payload):
    """Bytes packed three to a pixel into a plain 8-bit RGB PNG, 512 pixels a row: "LXP1", their length, the bytes."""
    body = b'LXP1' + struct.pack('>I', len(payload)) + payload
    w = 512; stride = w * 3; h = max(1, -(-len(body) // stride)); body += bytes(h * stride - len(body))
    raw = b''.join(b'\0' + body[y * stride:(y + 1) * stride] for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    with open(path, 'wb') as fh:
        fh.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def png_bytes(path):
    """The bytes a page packed three to a pixel into a plain 8-bit RGB PNG (see png() in page.js)."""
    b = open(path, 'rb').read()
    if b[:8] != b'\x89PNG\r\n\x1a\n': raise ValueError('not a PNG file')
    i, idat, w, h = 8, b'', 0, 0
    while i + 8 <= len(b):
        n = struct.unpack('>I', b[i:i + 4])[0]; t = b[i + 4:i + 8]; d = b[i + 8:i + 8 + n]; i += 12 + n
        if t == b'IHDR':
            w, h, depth, ctype, _, _, inter = struct.unpack('>IIBBBBB', d)
            if (depth, ctype, inter) != (8, 2, 0): raise ValueError('not the picture the page makes')
        elif t == b'IDAT': idat += d
        elif t == b'IEND': break
    raw = zlib.decompress(idat); stride = w * 3; out = bytearray(); prev = bytearray(stride)
    for y in range(h):
        f = raw[y * (stride + 1)]; line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        if f == 1:
            for x in range(3, stride): line[x] = (line[x] + line[x - 3]) & 255
        elif f == 2:
            for x in range(stride): line[x] = (line[x] + prev[x]) & 255
        elif f == 3:
            for x in range(stride): line[x] = (line[x] + (((line[x - 3] if x >= 3 else 0) + prev[x]) >> 1)) & 255
        elif f == 4:
            for x in range(stride):
                aa = line[x - 3] if x >= 3 else 0; bb = prev[x]; cc = prev[x - 3] if x >= 3 else 0
                pp = aa + bb - cc; pa, pb, pc = abs(pp - aa), abs(pp - bb), abs(pp - cc)
                line[x] = (line[x] + (aa if pa <= pb and pa <= pc else bb if pb <= pc else cc)) & 255
        elif f != 0: raise ValueError('unknown PNG filter')
        out += line; prev = line
    if out[:4] != b'LXP1': raise ValueError('this picture holds no export')
    n = struct.unpack('>I', bytes(out[4:8]))[0]
    return bytes(out[8:8 + n])


def cmd_unpack(a):
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives import serialization, hashes
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    jf, kf = job_paths(a.job_dir)
    try:
        job = json.load(open(jf)); priv = serialization.load_pem_private_key(open(kf, 'rb').read(), None)
    except Exception: print(json.dumps({'ok': False, 'why': 'the job folder is missing or unreadable: run ask first'})); sys.exit(3)
    try:
        sealed = png_bytes(a.png)
        if sealed[:4] != b'LXE1': raise ValueError('not a sealed export')
        eph = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), sealed[4:69])
        salt, iv, ct = sealed[69:85], sealed[85:97], sealed[97:]
        shared = priv.exchange(ec.ECDH(), eph)
        key = HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=EXPORT_INFO).derive(shared)
        plain = gzip.decompress(AESGCM(key).decrypt(iv, ct, job['job'].encode()))
        bundle = json.loads(plain.decode('utf-8'))
        if bundle.get('job') != job['job']: raise ValueError('the export answers a different job')
    except Exception as err:
        print(json.dumps({'ok': False, 'why': 'the sealed export could not be opened: ' + type(err).__name__ + (': ' + str(err) if isinstance(err, ValueError) else '')})); sys.exit(2)
    if os.path.isdir(a.export) and any(os.scandir(a.export)):
        print(json.dumps({'ok': False, 'why': 'the export folder already holds files: unpack into a new folder'})); sys.exit(3)
    counts = {}
    for d in bundle.get('docs', []):
        path = str(d.get('path', '')); parts = path.split('/')
        if len(parts) != 2 or not all(re.fullmatch(r'[A-Za-z0-9_.~:@+-]{1,200}', x) and x not in ('.', '..') for x in parts): continue
        if not isinstance(d.get('data'), dict): continue
        col, did = parts; os.makedirs(os.path.join(a.export, col), exist_ok=True)
        f = os.path.join(a.export, col, did + '.json')
        fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as fh: json.dump({'id': did, 'data': d['data']}, fh, ensure_ascii=False)
        counts[col] = counts.get(col, 0) + 1
    out = {'ok': True, 'documents': sum(counts.values()), 'collections': counts, 'asOf': bundle.get('at')}
    if bundle.get('cut'): out['cut'] = bundle['cut']      # a collection that reached 1000 documents came only in part
    print(json.dumps(out))


def cmd_pack(a):
    """The documents collect changed (out/changed.json), sealed with the phone key into a picture (out/changes.png) that
    the run uploads to the page, then names in a job (ASSET_ID: the id the upload gives) for the page to write back.
    meta/sync goes last, so the taps are marked as brought in only after everything they changed is saved."""
    key = read_key(os.path.join(a.export, 'meta', 'app.json'))
    try: manifest = json.load(open(os.path.join(a.out, 'changed.json')))
    except Exception: print(json.dumps({'ok': False, 'why': 'nothing to pack: run collect first'})); sys.exit(3)
    ops = []
    for e in manifest:
        path = e['collection'] + '/' + e['doc_id']
        try: data = json.load(open(e['file'], encoding='utf-8'))
        except Exception: continue
        op = {'path': path, 'mode': e['mode'], 'data': data}
        if e['mode'] == 'merge' and e.get('patch_file'):
            try: op['patch'] = json.load(open(e['patch_file'], encoding='utf-8'))
            except Exception: pass
        ops.append(op)
    ops.sort(key=lambda o: o['path'] == APPLY_ORDER_LAST)
    now = datetime.datetime.now(datetime.timezone.utc)
    jid = 'J' + now.strftime('%Y%m%d%H%M%S') + secrets.token_hex(3)
    plain = gzip.compress(json.dumps({'v': 1, 'job': jid, 'ops': ops}, ensure_ascii=False, separators=(',', ':')).encode(), 9)
    iv = secrets.token_bytes(12)
    f = os.path.abspath(os.path.join(a.out, 'changes.png'))
    png_write(f, b'LXA1' + iv + key.aes.encrypt(iv, plain, jid.encode()))
    doc = {'want': 'apply', 'asset': 'ASSET_ID', 'at': now.isoformat(timespec='seconds').replace('+00:00', 'Z'), 'state': 'asked'}
    print(json.dumps({'ok': True, 'ops': len(ops), 'file': f, 'job': jid, 'path': 'jobs/' + jid, 'doc': doc}))


def run(cmd, cwd=None, timeout=120, env=None):
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, env=env)
        return r.returncode, (r.stdout + r.stderr).strip()
    except Exception as err:
        return 1, str(err)


def github_token(docs):
    """The GitHub key for this one repository, kept in the private page's meta/github document ({token}).
    Like the sealing key, it is never printed, logged or published."""
    t = str(docs.get('meta/github', {}).get('data', {}).get('token', '') or '').strip()
    return t if re.fullmatch(r'(github_pat_|ghp_|gho_|ghs_)[A-Za-z0-9_]{20,255}', t) else ''


def push_github(repo, edition_file, sid, token=''):
    """Put the sealed edition on the repository's "editions" branch and start the site's workflow.
    With a token (meta/github) it needs only git and curl. Without one it relies on git and gh already having access
    (an agent session with the repository attached).
    Returns {'ok': bool, 'why'?: plain words when ok is false, 'site': 'refreshing now' or 'refreshes on its own timer',
    'info'?: plain words, 'auth': 'key' or 'session'}. ok true means the phone app can read the edition: it reads the
    editions branch itself. The site's copy is only a backup, so a refused workflow start is not a problem."""
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo or ''): return {'ok': False, 'why': 'no repository given'}
    auth = 'key' if token else 'session'
    clean = lambda text: (text.replace(token, '[key]') if token else text)
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0')
    if token:
        basic = base64.b64encode(('x-access-token:' + token).encode()).decode()
        env.update(GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0='AUTHORIZATION: basic ' + basic)
    with tempfile.TemporaryDirectory() as tmp:
        with open(os.path.join(tmp, 'edition.json'), 'w') as fh: fh.write(open(edition_file).read())
        with open(os.path.join(tmp, 'README.md'), 'w') as fh:
            fh.write('# Sealed edition\n\nThe newest edition of The Landing, sealed (AES-GCM). Only the owner\u2019s devices can read it.\n'
                     'This branch is replaced on every run and keeps no history. The site\u2019s workflow copies it into data/sync.json.\n')
        git = ['git', '-c', 'user.name=The Landing', '-c', 'user.email=the-landing@users.noreply.github.com', '-c', 'init.defaultBranch=editions']
        for cmd in (git + ['init', '-q'], git + ['add', 'edition.json', 'README.md'], git + ['commit', '-q', '-m', f'Sealed edition {sid}']):
            code, out = run(cmd, cwd=tmp)
            if code: return {'ok': False, 'auth': auth, 'why': 'git could not prepare the edition: ' + clean(out)[-160:]}
        url = f'https://github.com/{repo}.git'
        for attempt in range(4):
            code, out = run(git + ['push', '-q', '-f', url, 'HEAD:refs/heads/editions'], cwd=tmp, env=env)
            if not code: break
            time.sleep(4 * (attempt + 1))
        if code:
            why = ('no GitHub key in meta/github, and this session has no GitHub access of its own' if not token
                   else 'GitHub turned the key away (it may have expired)' if re.search(r'40[13]|denied|Authentication', out)
                   else 'GitHub refused the edition')
            return {'ok': False, 'auth': auth, 'why': why + ': ' + clean(out)[-160:]}
        # The push is in. Now ask the site's workflow to publish it (a scheduled run would also pick it up, later).
        api = f'https://api.github.com/repos/{repo}/actions/workflows/site.yml/dispatches'
        if token:
            hdr = os.path.join(tmp, 'h')
            with open(hdr, 'w') as fh: fh.write(f'Authorization: Bearer {token}\nAccept: application/vnd.github+json\nContent-Type: application/json\n')
            cmd = ['curl', '-sS', '-m', '30', '-o', os.devnull, '-w', '%{http_code}', '-X', 'POST', '-H', '@' + hdr, '-d', '{"ref":"main"}', api]
        else:
            cmd = ['gh', 'api', '-X', 'POST', f'repos/{repo}/actions/workflows/site.yml/dispatches', '-f', 'ref=main']
        for attempt in range(3):
            code, out = run(cmd)
            if not code and (not token or out.strip() == '204'): return {'ok': True, 'auth': auth, 'site': 'refreshing now'}
            time.sleep(5)
    # From a scheduled run GitHub refuses this start (403) every time; that is expected and harmless (see above).
    return {'ok': True, 'auth': auth, 'site': 'refreshes on its own timer',
            'info': 'fine: the phone app reads the edition straight from GitHub. Only the site\'s backup copy waits for its own '
                    'timer, which is nothing for the edition to mention.'}


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name, fn in (('check', cmd_check), ('collect', cmd_collect), ('publish', cmd_publish)):
        sp = sub.add_parser(name); sp.set_defaults(fn=fn)
        sp.add_argument('--export', required=True); sp.add_argument('--key-file', required=True); sp.add_argument('--out', required=(name != 'check'))
        sp.add_argument('--relay', default=RELAY); sp.add_argument('--site', default=SITE); sp.add_argument('--taps', default=TAPS)
        sp.add_argument('--repo', default=REPO); sp.add_argument('--via', choices=('github', 'relay', 'both'), default='github')
    sp = sub.add_parser('ask'); sp.set_defaults(fn=cmd_ask); sp.add_argument('--job-dir', required=True)
    sp = sub.add_parser('unpack'); sp.set_defaults(fn=cmd_unpack)
    sp.add_argument('--png', required=True); sp.add_argument('--job-dir', required=True); sp.add_argument('--export', required=True)
    sp = sub.add_parser('pack'); sp.set_defaults(fn=cmd_pack); sp.add_argument('--out', required=True); sp.add_argument('--export', required=True)
    a = ap.parse_args()
    if hasattr(a, 'relay'): a.relay = a.relay.rstrip('/') + '/'; a.site = a.site.rstrip('/') + '/'
    a.fn(a)
