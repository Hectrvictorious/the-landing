#!/usr/bin/env python3
"""Check the missing-edition alert (tools/edition_watch.py) through pretend mornings: a clock that can be moved, GitHub
as the phone sees it (old copies for five minutes included), the private page, and the daily task's state. A pretend run
follows the answers just as the scheduled task's instructions say.
- it never speaks when an edition went out, however late or by which road, and speaks once when none did;
- it tells apart: the computer out of reach, the daily run on hold or switched off, a run that never started, one that
  didn't get there, an edition written but not sent, and not being able to look;
- it isn't fooled by yesterday's edition, half an edition, or an old one sent again;
- a computer that stays off is told three mornings in a row, then it stays quiet until an edition goes out;
- played back over the real mornings of December 5 to 22, 2026, it speaks on the two that had no edition;
- the words are short, general and fixed.

Needs: git, and pip install cryptography (for the daily run's own sealing). Run: python3 tools/test_edition_watch.py"""
import contextlib, datetime, functools, http.server, io, json, os, subprocess, sys, tempfile, threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import edition_watch as W  # noqa: E402
import landing_sync as L   # noqa: E402

FAILS = []
COUNT = [0]
KEY = L.Key(L.b64e(bytes(range(32))))   # a pretend key
NY, UTC, sec, minutes = W.NY, datetime.timezone.utc, lambda s: datetime.timedelta(seconds=s), lambda m: datetime.timedelta(minutes=m)
W.newest = functools.lru_cache(None)(W.newest)      # the same pretend files are read many thousand times


def check(name, ok, detail=''):
    COUNT[0] += 1
    if not ok: FAILS.append(name)
    print(('ok   ' if ok else 'BAD  ') + name + (f'  [{detail}]' if detail and not ok else ''))


def at(text):
    """'22 8:15' or '22 8:15:12' is December 22, 2026, New York time; a longer text is a whole date."""
    if '-' in text: return datetime.datetime.fromisoformat(text).replace(tzinfo=NY)
    d, t = text.split(); p = [int(x) for x in t.split(':')]
    return datetime.datetime(2026, 12, int(d), *p, tzinfo=NY)


@functools.lru_cache(None)
def sealed(t, drop=(), parts=2, kind='s'):
    """An edition.json just as the daily run's tool writes it, sealed at time t. drop leaves parts out."""
    sid = 'S' + t.astimezone(UTC).strftime('%Y%m%d%H%M%S') + 'abcdef'
    envs = L.seal_group(KEY, kind, b'x' * (L.CHUNK * parts - 9), sid, int(t.timestamp() * 1000))
    return json.dumps({'v': 1, 'note': 'pretend', 'events': [e for e in envs if e['i'] not in drop]})


iso = lambda t: t.astimezone(UTC).strftime('%Y-%m-%dT%H:%M:%SZ')
ymd = lambda t: t.strftime('%Y-%m-%d')
ROWS = ('pushes', 'days', 'status', 'task')


class Morning:
    """Each row is true from its time on. pushes: (time, edition.json). days: (time, date), a page written for that date.
    status: (time, lastRunAt, phone.sent, phone.at). task: (time, enabled, suspension_reason, last_fired_at).
    down: what can't be read: 'file' (GitHub's files), 'git' (its newest commit), 'day', 'status', 'task', or 'page' (all
    of the private page, which then says of everything that it doesn't exist).
    old: how many seconds before the start GitHub last handed out the file (its copy is good for 300)."""
    def __init__(self, start, pushes=(), days=(), status=(), task=(), down=(), old=0):
        self.t, self.down = start, down
        self.pushes, self.days, self.status, self.task = sorted(pushes), sorted(days), sorted(status), sorted(task)
        self.copies = {'editions': (start - sec(old) + sec(300), self.now(self.pushes, start - sec(old)))}
        self.reads = 0; self.looks = 0

    def now(self, rows, t=None):
        rows = [r for r in rows if r[0] <= (t or self.t)]
        return rows[-1] if rows else None

    def clock(self): return self.t
    def wait(self, s): self.t += sec(max(0, s))

    def newest_commit(self):
        self.t += sec(1); row = self.now(self.pushes)
        return f'{self.pushes.index(row):040x}' if row and 'git' not in self.down else None

    def get(self, url, tries=2):
        self.t += sec(1); self.looks += 1
        name = url[len(W.RAW):-len('/edition.json')]
        if 'file' in self.down: self.t += sec(12); return None
        if len(name) == 40: return self.pushes[int(name, 16)][1]
        if self.t >= self.copies.get(name, (self.t,))[0]: self.copies[name] = (self.t + sec(300), self.now(self.pushes))
        return self.copies[name][1] and self.copies[name][1][1]

    def facts(self, day):
        """Read the page and the schedule. What they say is half a minute old by the time it is used."""
        self.t += sec(5); self.reads += 1; out = ['--read']
        s, k = self.now(self.status), self.now(self.task)
        if 'page' in self.down: out += ['--day', 'no']
        else:
            if 'day' not in self.down: out += ['--day', 'yes' if any('days/' + d[1] == day for d in self.days if d[0] <= self.t) else 'no']
            if s and 'status' not in self.down: out += ['--last', s[1]] + (['--sent', s[3]] if s[2] else [])
        if k and 'task' not in self.down: out += ['--enabled', str(k[1]).lower(), '--hold', k[2], '--started', k[3]]
        self.t += sec(25); return out

    def run(self):
        """What the scheduled run does. Returns the last answer, with the time it came."""
        W.clock, W.wait, W.get, W.newest_commit = self.clock, self.wait, self.get, self.newest_commit
        args = []
        for _ in range(12):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf): W.main(args)
            out = json.loads(buf.getvalue())
            if out['do'] != 'read': return dict(out, when=self.t)
            args = self.facts(out['day'])
        return {'do': 'never came to an end', 'why': '', 'when': self.t}


def usual(day, sent='8:15:12', ahead=100):
    """A day's rows when all is well: the run starts at 8:10, writes the edition, and sends it at `sent`. It notes a
    time for the writing that is some minutes late, as the real one does."""
    t = at(f'{day} {sent}'); w = t - sec(ahead); noted = iso(t + sec(170))
    return {'pushes': [(t, sealed(t - sec(3)))], 'days': [(w, ymd(t))],
            'status': [(w, noted, True, iso(at('1 8:15'))), (t + sec(5), noted, True, iso(t))],
            'task': [(at(f'{day} 8:10:20'), True, '', iso(at(f'{day} 8:10:20')))]}


def both(*all_): return {k: [r for a in all_ for r in a.get(k, [])] for k in ROWS}


YESTERDAY = both(usual(21), usual(21, '13:12:59'))
FIRED = {'task': [(at('22 8:10:20'), True, '', iso(at('22 8:10:20')))]}
COMPUTER_OFF = {'task': [(at('22 8:10:20'), False, 'device_absent', iso(at('21 13:10:20')))]}
again = lambda t: {'pushes': [(at(t), sealed(at(t)))]}                          # what the page holds, sent once more
noted = iso(at('22 8:30'))
WRITTEN = {'days': [(at('22 8:29'), '2026-12-22')], 'status': [(at('22 8:29'), noted, True, iso(at('21 13:12:59')))]}
FAILED = {'status': [(at('22 8:31'), noted, False, iso(at('22 8:31')))]}
BY_RELAY = {'status': [(at('22 8:31'), noted, True, iso(at('22 8:31')))]}
START = '22 8:45:10'


def say(name, m, do, when=None, words=None, why=None):
    out = m.run()
    ok = out['do'] == do and (not when or at(when[0]) <= out['when'] <= at(when[1])) and (not words or out.get('text') == words) and (not why or why in out['why'])
    check(name, ok, f"{out['do']} at {out['when']:%d %H:%M:%S}: {out['why']} {out.get('text', '')}")
    return out


print('--- when the edition is there, nobody hears anything')
m = Morning(at(START), **both(YESTERDAY, usual(22)))
say('the usual morning: in by 8:15, and it is over within a minute', m, 'stop', (START, '22 8:46:00'))
check('after two looks at GitHub and one at the page', m.reads == 1 and m.looks == 2, f'{m.reads} {m.looks}')
say('a slow morning: in at 8:52', Morning(at(START), **both(YESTERDAY, usual(22, '8:52:00'))), 'stop')
say('in at 8:59:30, while GitHub still hands out the old copy', Morning(at(START), **both(YESTERDAY, usual(22, '8:59:30'))), 'stop')
say("GitHub failed, and the edition went by the relay before the check", Morning(at(START), **both(YESTERDAY, FIRED, WRITTEN, BY_RELAY)), 'stop', why='the daily run says')
late = {'days': [(at('22 8:54'), '2026-12-22')], 'status': [(at('22 8:56'), iso(at('22 8:55')), True, iso(at('22 8:56')))]}
say("... or while the check was waiting", Morning(at(START), **both(YESTERDAY, FIRED, late)), 'stop', why='the daily run says')
say("GitHub can't be read, but the page says it went out", Morning(at(START), **both(YESTERDAY, usual(22)), down=('file', 'git')), 'stop', why='the daily run says')
say("the run forgot to note on the page's status that it wrote one", Morning(at(START), **dict(both(YESTERDAY, usual(22)), status=YESTERDAY['status'])), 'stop')
say("... or that it sent one", Morning(at(START), **dict(both(YESTERDAY, usual(22)), status=YESTERDAY['status'] + usual(22)['status'][:1])), 'stop')
fresh = {'days': [(at('22 8:56'), '2026-12-22')], 'status': [(at('22 8:56'), iso(at('22 8:57')), True, iso(at('22 8:15:12')))]}
say('sent at 8:15, and at nine a refresh he asked for is written but not sent yet', Morning(at('22 8:59:20'), **both(YESTERDAY, usual(22), fresh)), 'stop')
for what in ('page', 'day', 'status', 'task'):
    say(f"the edition is there, and the {what} can't be read", Morning(at(START), **both(YESTERDAY, usual(22)), down=(what,)), 'stop', (START, '22 8:46:00'))
say('a check that starts late, after the after-lunch run made up for the morning', Morning(at('22 13:40'), **both(YESTERDAY, usual(22, '13:13:00'))), 'stop')
say('a check started by hand at 7 AM: not due yet', Morning(at('22 7:00'), **YESTERDAY), 'stop', why='before 8:30')

print('--- when there is none, one message with the reason')
nine, soon = ('22 9:00', '22 9:01:30'), (START, '22 8:46:30')
say("the computer is off: said at once, so it can still make it by nine", Morning(at(START), **both(YESTERDAY, COMPUTER_OFF)), 'send', soon, W.WORDS['computer'])
say("Claude on the computer doesn't let the run in: the same", Morning(at(START), **both(YESTERDAY, {'task': [(at('22 8:10'), False, 'remote_control_disabled', iso(at('21 13:10')))]})), 'send', soon, W.WORDS['computer'])
say('the run started and never got there', Morning(at(START), **both(YESTERDAY, FIRED)), 'send', nine, W.WORDS['not finished'])
say("the run never started, and nothing says why", Morning(at(START), **YESTERDAY), 'send', nine, W.WORDS['not started'])
say('written, but it never left (December 9)', Morning(at(START), **both(YESTERDAY, FIRED, WRITTEN, FAILED)), 'send', nine, W.WORDS['not sent'])
say('on hold for another reason', Morning(at(START), **both(YESTERDAY, {'task': [(at('22 1:00'), False, 'subscription_paused', iso(at('21 13:10')))]})), 'send', soon, W.WORDS['on hold'])
say('in at 9:03, just too late', Morning(at(START), **both(YESTERDAY, usual(22, '9:03:00'))), 'send', nine, W.WORDS['not finished'])
say("yesterday's afternoon edition is not today's", Morning(at('22 9:10'), **both(YESTERDAY, FIRED)), 'send', ('22 9:10', '22 9:11'))
say("the run couldn't write one, and sent the old one again at 8:50", Morning(at(START), **both(YESTERDAY, FIRED, again('22 8:50'))), 'send', nine, W.WORDS['not finished'])
say('the old one was sent again by hand at 7 AM, and then the computer was off', Morning(at(START), **both(YESTERDAY, COMPUTER_OFF, again('22 7:00'))), 'send', soon, W.WORDS['computer'])
say("... or before a run that wrote today's and couldn't send it", Morning(at(START), **both(YESTERDAY, FIRED, WRITTEN, FAILED, again('22 7:00'))), 'send', nine, W.WORDS['not sent'])
say("... or in the night, on a morning when the page can't be read", Morning(at(START), **both(YESTERDAY, COMPUTER_OFF, again('22 0:40')), down=('page',)), 'send', soon, W.WORDS['computer'])
say('half an edition is none', Morning(at(START), **both(YESTERDAY, FIRED, WRITTEN, FAILED, {'pushes': [(at('22 8:31'), sealed(at('22 8:31'), drop=(1,)))]})), 'send', nine, W.WORDS['not sent'])
say('a check that starts late says so at once', Morning(at('22 10:20'), **both(YESTERDAY, FIRED)), 'send', ('22 10:20', '22 10:21'), W.WORDS['not finished'])

print("--- when something can't be read")
say('the page and the schedule both silent: still said, without a reason', Morning(at(START), **both(YESTERDAY, FIRED), down=('page', 'task')), 'send', nine, W.WORDS['no reason'])
say('only the page is silent', Morning(at(START), **both(YESTERDAY, FIRED), down=('page',)), 'send', nine, W.WORDS['not finished'])
say("GitHub can't be read, and the page has none for today", Morning(at(START), **both(YESTERDAY, FIRED), down=('file', 'git')), 'send', nine, W.WORDS['not finished'])
say("GitHub can't be read, and the page says it didn't go out", Morning(at(START), **both(YESTERDAY, FIRED, WRITTEN, FAILED), down=('file', 'git')), 'send', nine, W.WORDS['not sent'])
say("neither can be read: it couldn't tell, which is not the same as missing", Morning(at(START), **both(YESTERDAY, usual(22)), down=('file', 'git', 'page')), 'send', nine, W.WORDS['no answer'])
say("GitHub and the page's status can't be read, and today's is written: the same", Morning(at(START), **both(YESTERDAY, usual(22)), down=('file', 'git', 'status')), 'send', nine, W.WORDS['no answer'])
say("neither can be read, but the schedule knows that nothing ran today", Morning(at(START), **both(YESTERDAY, COMPUTER_OFF), down=('file', 'git', 'page')), 'send', soon, W.WORDS['computer'])
say("GitHub won't name its newest commit, and the edition came at 8:59:30", Morning(at(START), **both(YESTERDAY, usual(22, '8:59:30')), down=('git',)), 'stop')
say("GitHub won't name its newest commit, and there is none: said at nine all the same", Morning(at(START), **both(YESTERDAY, FIRED), down=('git',)), 'send', nine, W.WORDS['not finished'])

print('--- what goes with the message in the thread')
asks = {k: Morning(at(START), **rows).run().get('ask') for k, rows in (('computer', both(YESTERDAY, COMPUTER_OFF)), ('not finished', both(YESTERDAY, FIRED)), ('not sent', both(YESTERDAY, FIRED, WRITTEN, FAILED)))}
check('an offer to look into it, except where the message already says what to do', asks == {'computer': None, 'not finished': W.ASK, 'not sent': W.ASK}, str(asks))

print('--- mornings in a row')
told = []
for d in range(22, 29):
    m = Morning(at(f'{d} 8:45:10'), **both(YESTERDAY, COMPUTER_OFF)); told.append(m.run())
check('a computer off for a week is told three mornings', [o['do'] for o in told] == ['send'] * 3 + ['stop'] * 4, str([o['do'] for o in told]))
check('the third one says it goes quiet, the first two do not', [o['text'].endswith(W.LAST_TIME) for o in told[:3]] == [False, False, True])
back = both(YESTERDAY, usual(27, '12:29:53'), {'task': [(at('28 8:10:20'), False, 'device_absent', iso(at('27 12:22')))]})
say('after an edition went out again, the next miss is told again', Morning(at('28 8:45:10'), **back), 'send', words=W.WORDS['computer'])
told = [Morning(at(f'{d} 8:45:10'), **both(YESTERDAY, *({'pushes': again(f'{x} 8:50')['pushes'], 'task': [(at(f'{x} 8:10:20'), True, '', iso(at(f'{x} 8:10:20')))]} for x in range(22, 29)))).run()['do'] for d in range(22, 29)]
check('a run that only sends the old one again, a week long: three mornings too', told == ['send'] * 3 + ['stop'] * 4, str(told))
off = both(YESTERDAY, {'task': [(at('21 20:00'), False, '', iso(at('21 13:10:20')))]})
say('switched off by the owner: said the first morning', Morning(at(START), **off), 'send', soon, W.WORDS['switched off'] + W.LAST_TIME)
say('... and not again', Morning(at('23 8:45:10'), **off), 'stop')

print('--- every moment an edition could come, from 8:10 to 9:10')
STARTS, OLD = ('22 8:41:10', START, '22 8:52:05', '22 8:59:45', '22 9:03:00'), (0, 150, 299)
for name, extra, downs in (
        ('', {}, ((), ('git',), ('page',), ('day',), ('status',), ('task',), ('git', 'page', 'task'))),
        (', with an old one sent again at 7 AM', again('22 7:00'), ((), ('git',), ('task',)))):
    wrong, silent, n = [], [], 0
    for down in downs:
        for start in STARTS:
            for old in OLD:
                for s in range(0, 3600, 30):
                    t = at('22 8:10') + sec(s + (n % 3) * 7); n += 1
                    rows = usual(22, t.strftime('%H:%M:%S'), ahead=10 if n % 2 else 100)
                    out = Morning(at(start), **both(YESTERDAY, extra, rows), down=down, old=old).run()
                    if out['do'] == 'send' and t < out['when'] - sec(3): wrong.append((start, old, str(t.time()), down))
                    if out['do'] != 'send' and t > out['when']: silent.append((start, old, str(t.time()), down, out['do']))
    check(f'{n} mornings{name}: never a word once it has gone out, not even at one second past nine', not wrong, str(wrong[:5]))
    check(f'{n} mornings{name}: never silent when it had not come', not silent, str(silent[:5]))

print('--- the real mornings of December 5 to 22, 2026 (when each edition reached GitHub)')
REAL = """4 10:30:28|4 13:51:03|4 13:51:27|5 8:16:42|5 13:14:07|6 8:16:05|6 13:13:08|7 8:17:42|7 13:13:40|8 12:29:53|8 13:12:39
|9 18:39:07|10 8:16:03|10 8:17:26|10 13:13:15|11 8:16:25|11 13:13:20|12 8:16:31|12 13:13:22|13 8:15:32|13 13:13:52|14 8:18:12|14 13:13:15
|15 8:19:13|15 13:13:54|16 8:16:32|16 13:13:25|17 8:16:07|17 13:13:13|18 8:16:09|18 13:13:17|19 8:16:14|19 13:13:56|20 8:15:11|20 13:12:22
|21 8:15:46|21 13:12:59|22 8:15:12|22 13:12:52""".replace('\n', '').split('|')
real = both(*(usual(*x.split()) for x in REAL))
real['task'] = [(at(f'{d} {h}:10:20'), True, '', iso(at(f'{d} {h}:10:20'))) for d in range(4, 23) for h in (8, 13) if (d, h) != (8, 8)]
real['task'] += [(at('8 8:10:20'), False, 'device_absent', iso(at('7 13:10:20'))), (at('8 12:22:00'), True, '', iso(at('8 12:22:00')))]
real['days'].append((at('9 8:30'), '2026-12-09')); real['status'].append((at('9 8:35'), iso(at('9 8:31')), False, iso(at('9 8:35'))))
spoke = {}
for d in range(5, 23):
    out = Morning(at(f'{d} 8:45:10'), **real).run()
    if out['do'] != 'stop': spoke[d] = out
check('it speaks on December 8 and 9, and on no other', sorted(spoke) == [8, 9], str(sorted(spoke)))
check('December 8: before 8:47, the computer', spoke.get(8, {}).get('text') == W.WORDS['computer'] and spoke[8]['when'] < at('8 8:47'))
check('December 9: at nine, written but not sent', spoke.get(9, {}).get('text') == W.WORDS['not sent'] and at('9 9:00') <= spoke[9]['when'] < at('9 9:02'))

print('--- the clock changes, and the turn of the year')
for d, name in (('2027-03-14', 'spring forward'), ('2027-11-07', 'fall back'), ('2027-01-01', "New Year's Day")):
    t = at(d + 'T08:15:12'); y = at(ymd(t - datetime.timedelta(days=1)) + 'T08:15:12')
    before = {'pushes': [(y, sealed(y))], 'days': [(y, ymd(y))], 'status': [(y, iso(y), True, iso(y))]}
    there = {'pushes': [(t, sealed(t))], 'days': [(t, d)], 'status': [(t, iso(t), True, iso(t))]}
    say(f'{name}: the morning edition counts', Morning(at(d + 'T08:45:10'), **both(before, there)), 'stop')
    out = Morning(at(d + 'T08:45:10'), **before).run()
    check(f"{name}: yesterday's doesn't, and it is told by nine", out['do'] == 'send' and out['when'].hour == 9 and out['when'].minute < 2, str(out))

print('--- reading the file')
t = at('22 8:15:12'); one = json.loads(sealed(t)); later = json.loads(sealed(t + minutes(5), drop=(0,)))
check('a whole edition: when it was sealed', W.newest(sealed(t)) == t, str(W.newest(sealed(t))))
check('the newest whole one, not a newer half', W.newest(json.dumps({'events': one['events'] + later['events']})) == t)
check('taps are not editions', W.newest(sealed(t, kind='o')) is False)
check('an empty file holds none', W.newest('{"events": []}') is False)
check('an error page, half a file, nothing: not readable', [W.newest(x) for x in ('<html>', sealed(t)[:900], '', None, '[]', '{"events": 5}')] == [None] * 6)

print('--- the words')
texts = list(W.WORDS.values()) + [W.TEST] + [w + W.LAST_TIME for k, w in W.WORDS.items() if k != 'no answer']
check('each fits a phone notification (under 200 letters, one line)', all(len(x) < 200 and '\n' not in x for x in texts), str(max(map(len, texts))))
check('each says who is speaking', all(x.startswith('The Landing: ') for x in texts))
check('plain characters only, no markdown', all(x.isascii() and not set(x) & set('*_#`[]<>') for x in texts))
odd = 'Meet Pat at 4 about the $300'
m = Morning(at('22 9:05'), pushes=YESTERDAY['pushes'], days=YESTERDAY['days'], status=[(at('22 8:30'), odd, True, odd)], task=[(at('22 8:10'), odd, odd, odd)])
out = m.run()
check('nothing it is told ever gets into the message', out['do'] == 'send' and out['text'] in texts and 'Pat' not in json.dumps(out, default=str), str(out))

print('--- the real command, with curl and git, against a pretend GitHub')
FILES = {}


class Web(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = FILES.get(self.path); self.send_response(200 if body else 404); self.end_headers()
        if body: self.wfile.write(body.encode())


web = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Web); threading.Thread(target=web.serve_forever, daemon=True).start()
repo = tempfile.TemporaryDirectory()
env = dict(os.environ, EDITION_RAW=f'http://127.0.0.1:{web.server_port}/raw/', EDITION_GIT=repo.name, NO_PROXY='127.0.0.1', no_proxy='127.0.0.1')
git = lambda *args: subprocess.run(['git', '-C', repo.name, '-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', *args], capture_output=True, text=True, check=True).stdout.strip()
git('init', '-q', '-b', 'editions'); git('commit', '-q', '--allow-empty', '-m', 'a sealed edition'); sha = git('rev-parse', 'HEAD')


def command(*args):
    r = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(W.__file__)), 'edition_watch.py'), *args], capture_output=True, text=True, env=env, timeout=60)
    try: return json.loads(r.stdout)
    except ValueError: return {'do': 'broken', 'why': r.stdout + r.stderr}


FILES['/raw/editions/edition.json'] = sealed(t, parts=25)
out = command('--at', '2026-12-22T08:45:00'); check('there: read the page, to be sure', out['do'] == 'read' and '8:15 AM' in out['why'] and out['day'] == 'days/2026-12-22', str(out))
out = command('--at', '2026-12-22T08:45:00', '--read', '--day', 'yes', '--last', '2026-12-22T13:16:00Z'); check('... and it is today\'s: stop', out['do'] == 'stop' and '8:15 AM' in out['why'], str(out))
out = command('--at', '2026-12-23T08:45:00'); check('not there yet: read', out['do'] == 'read' and out['day'] == 'days/2026-12-23', str(out))
FILES[f'/raw/{sha}/edition.json'] = sealed(t, parts=25)
facts = ['--read', '--last', '2026-12-22T13:16:00Z', '--sent', '2026-12-22T18:13:18.787881Z', '--enabled', 'false', '--hold', 'device_absent', '--started', '2026-12-22T18:10:22.788322Z']
out = command('--at', '2026-12-23T08:45:00', *facts, '--day', 'no'); check('the computer is off: send', out['do'] == 'send' and out['text'] == W.WORDS['computer'], str(out))
FILES[f'/raw/{sha}/edition.json'] = sealed(at('23 8:44:50'), parts=25)
out = command('--at', '2026-12-23T08:45:00', *facts, '--day', 'yes'); check('it came a moment ago, and only the newest commit has it: stop', out['do'] == 'stop' and '8:44 AM' in out['why'], str(out))
git('checkout', '-q', '-b', 'other'); git('branch', '-q', '-D', 'editions'); FILES['/raw/refs/heads/editions/edition.json'] = sealed(at('23 8:44:50'), parts=25)
out = command('--at', '2026-12-23T08:45:00', *facts, '--day', 'yes'); check('git has no answer: the branch by its full name has it: stop', out['do'] == 'stop' and '8:44 AM' in out['why'], str(out))
out = command('--test'); check('a test alert says that it is one', out['do'] == 'send' and 'this is a test' in out['text'], str(out))

print(f'\n{len(FAILS)} of {COUNT[0]} checks failed: {FAILS}' if FAILS else f'\nall {COUNT[0]} checks passed')
sys.exit(1 if FAILS else 0)
