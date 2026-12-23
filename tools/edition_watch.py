#!/usr/bin/env python3
"""The missing-edition alert: has today's edition gone out, and if not, what should the owner's phone say?

One small scheduled task runs this each morning, a little before nine. It runs in the cloud, apart from the daily run
and from the owner's computer, because those are what has failed on a morning without an edition. Nearly always the
edition is there. Then the answer is "stop" and nobody hears anything.

Today's edition has gone out when both of these are true:
- the private page holds an edition for today;
- since then a whole sealed edition has reached this repository's `editions` branch, where the phone looks. Its parts
  carry the time of sealing in the clear, so this needs no key and opens nothing. When GitHub failed and the daily run
  sent the edition by the relay instead, the private page's status says so, and that counts too.
Every run sends whatever the page holds, so a fresh time on GitHub is not enough: it can be an older edition sent again.

Each call prints one line of JSON, {"do": ..., "why": ...}:
  "stop"   end without a word: the edition went out, or there is nothing new to say
  "read"   read the private page and the daily task's state, then call again with what they say
  "send"   tell the owner, once, in the words of "text" ("ask", when it is there, goes with it in the thread)

Usage:
  edition_watch.py                a first look
  edition_watch.py --read [...]   once they were read. While the edition can still come, this waits and keeps looking,
                                  until nine or for eight and a half minutes (give the command ten), and then says
                                  "read" again, because what was read is old by then. From nine on it decides.
     --day yes|no                 the private page: whether the document that "read" names under "day" exists
     --last TIME                  its meta/status: lastRunAt, when the last edition was written
     --sent TIME                  its meta/status: phone.at, only when phone.sent is true
     --enabled true|false         the daily task: enabled
     --hold REASON                the daily task: suspension_reason
     --started TIME               the daily task: last_fired_at
                                  Leave out whatever couldn't be read.
  edition_watch.py --test         the words of a test alert
  --at TIME                       pretend it is this time in New York (for a dry run; it doesn't wait)

The words are fixed here and general, because they show on a lock screen: nothing from the page ever goes into them."""
import argparse, datetime, json, os, re, subprocess, sys, time, zoneinfo

NY = zoneinfo.ZoneInfo('America/New_York')
REPO = 'Hectrvictorious/the-landing'
RAW = os.environ.get('EDITION_RAW', f'https://raw.githubusercontent.com/{REPO}/')     # (both for tests)
GIT = os.environ.get('EDITION_GIT', f'https://github.com/{REPO}')
UA = 'the-landing edition check (personal use)'
EARLY, NINE = datetime.time(8, 30), datetime.time(9, 0)
NIGHT = datetime.timedelta(hours=4)       # what goes out between midnight and four belongs to the evening before
JUST_NOW = datetime.timedelta(minutes=2)
ROUGHLY = datetime.timedelta(minutes=15)  # the daily run notes when it wrote an edition only roughly, sometimes a minute ahead
LOOK_EVERY, LONGEST_WAIT = 60, 510        # seconds
TELL_MORNINGS = 3                         # in a row; after that the owner knows, and it stays quiet until one goes out

LEAD = "The Landing: today's edition hasn't gone out. "
WORDS = {
    'computer': LEAD + "The daily run can't reach your computer. Wake it, open Claude there, and the edition starts by itself.",
    'switched off': LEAD + 'The daily run is switched off. You can turn it back on in Claude, under Scheduled.',
    'on hold': LEAD + 'The daily run is on hold. You can turn it back on in Claude, under Scheduled.',
    'not sent': "The Landing: today's edition is written, but it hasn't gone out to your phone. The next run sends it again.",
    'not finished': LEAD + "This morning's run started, so it is running late or hit trouble.",
    'not started': LEAD + "This morning's run never started.",
    'no reason': LEAD + "I can't see why from here.",
    'no answer': "The Landing: I couldn't tell whether today's edition went out. A look at the app will show you.",
}
YOURS = ('computer', 'switched off', 'on hold')        # the message already says what to do; the rest Claude can look into
ASK = 'Want me to find out why and fix it? Just say yes here.'
LAST_TIME = " I'll stay quiet now until one goes out."
TEST = 'The Landing: this is a test. On a morning when no edition has gone out by nine, a message like this tells you.'


# ---------- what the tests replace: the clock, the wait and the network ----------
def clock(): return datetime.datetime.now(NY)
def wait(seconds): time.sleep(max(0, seconds))


def get(url, tries=2):
    """A file's text, or None. curl, because it is what the sandboxes this runs in are set up for."""
    for n in range(tries):
        if n: wait(4)
        r = subprocess.run(['curl', '-fsSL', '-m', '20', '-A', UA, url], capture_output=True, text=True)
        if not r.returncode: return r.stdout


def newest_commit():
    """The id of the newest commit on the editions branch, or None. Asked with git, because a scheduled run's sandbox
    is refused GitHub's own pages and its API, but not this."""
    try: r = subprocess.run(['git', 'ls-remote', GIT, 'refs/heads/editions'], capture_output=True, text=True, timeout=30,
                            env=dict(os.environ, GIT_TERMINAL_PROMPT='0'))
    except (OSError, subprocess.TimeoutExpired): return None
    m = re.match(r'[0-9a-f]{40}\b', r.stdout)
    return m and m[0]


# ---------- the edition on GitHub ----------
def newest(text):
    """When the newest whole edition in an edition.json was sealed: a time, False if it holds none, None if it can't be read."""
    groups = {}
    try:
        for e in json.loads(text)['events']:
            if e['k'] == 's' and e['ct'] and 0 <= e['i'] < e['n']: groups.setdefault((e['g'], e['n']), {})[e['i']] = e['ts']
        whole = [max(parts.values()) for (_, n), parts in groups.items() if len(parts) == n]
        return datetime.datetime.fromtimestamp(max(whole) / 1000, NY) if whole else False
    except Exception: return None


def look():
    """What the phone would find now. For up to five minutes after a change, GitHub may hand out the old copy."""
    return newest(get(RAW + 'editions/edition.json'))


def look_again_to_be_sure():
    """Before anyone is told that an edition is missing: the file at the branch's newest commit, which is never an old
    copy. If GitHub won't say which commit that is, the branch by its full name. Nothing else asks for it that way, so
    GitHub holds no old copy under it."""
    for name in (newest_commit(), 'refs/heads/editions'):
        seen = newest(get(f'{RAW}{name}/edition.json')) if name else None
        if seen is not None: return seen


# ---------- deciding ----------
def day(t): return (t - NIGHT).date()


def moment(text):
    """A time from the page or the schedule, in New York; None if it isn't one."""
    try: t = datetime.datetime.fromisoformat(str(text).strip().replace('Z', '+00:00'))
    except ValueError: return None
    return t.replace(tzinfo=NY) if t.tzinfo is None else t.astimezone(NY)


def reason(written, hold, enabled, ran):
    """Why there is none, as far as the page and the schedule tell. The first that fits."""
    if hold in ('device_absent', 'remote_control_disabled'): return 'computer'
    if hold: return 'on hold'
    if enabled is False: return 'switched off'
    if written: return 'not sent'
    return {True: 'not finished', False: 'not started', None: 'no reason'}[ran]


def answer(do, why, **more): print(json.dumps({'do': do, 'why': why, **more})); return do


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--read', action='store_true'); ap.add_argument('--test', action='store_true')
    for f in ('--day', '--last', '--sent', '--enabled', '--hold', '--started', '--at'): ap.add_argument(f, default='')
    a = ap.parse_args(argv)
    if a.test: return answer('send', 'a test, asked for by hand', text=TEST)

    pretend = moment(a.at)
    now = lambda: pretend or clock()
    began = now(); date = began.date()
    today = lambda t: bool(t) and day(t) == date
    went_out = lambda t, how='': answer('stop', f"today's edition went out at {t:%-I:%M %p}{how}")
    read = lambda why: answer('read', why, day=f'days/{date}')
    if began.time() < EARLY: return answer('stop', "it is before 8:30, and the morning's edition isn't due yet")

    seen = look()
    if not a.read:
        return read(f"an edition went out at {seen:%-I:%M %p}; make sure that it is today's" if today(seen) else
                    "today's edition isn't on GitHub yet" if seen is not None else "GitHub didn't answer")

    last, sent, started = (moment(x) for x in (a.last, a.sent, a.started))
    hold, enabled = a.hold.strip(), {'true': True, 'false': False}.get(a.enabled.strip().lower())
    # Does the page hold an edition for today? "No" counts only when its status agrees that the last one was an earlier
    # day's, because a page that can't be read at all says no to everything. None: not known.
    there = {'yes': True, 'no': False}.get(a.day.strip().lower())
    if there is False and not (last and last.date() < date): there = None

    def todays(t):
        """Was the edition that was sealed at t today's? When the page can't tell, GitHub's word is enough."""
        if not today(t) or there is False: return False
        return not (there and last and t < last - ROUGHLY)       # sealed before today's was written: an older one

    if todays(seen): return went_out(seen)
    if today(sent) and there is not False: return went_out(sent, ', the daily run says')

    # While it can still come, wait for it, and look every minute.
    nine = datetime.datetime.combine(date, NINE, NY)
    if not hold and enabled is not False and now() < nine and not pretend:
        until = min(nine, now() + datetime.timedelta(seconds=LONGEST_WAIT))
        while now() < until:
            wait(min(LOOK_EVERY, (until - now()).total_seconds()))
            new = look()
            if today(new) and new != seen:
                return went_out(new) if there else read(f"an edition went out at {new:%-I:%M %p}; read them again, to make sure that it is today's")
        return read('no edition yet; read them again, because they may have changed while this waited')

    out = look_again_to_be_sure()
    if todays(out): return went_out(out)
    if today(out) and out > began - JUST_NOW and not pretend:
        return read("an edition went out a moment ago; read them again, to make sure that it is today's")

    written = there if there is not None else last.date() == date if last else None       # None: not known, here and below
    ran = day(started) == date if started else None
    if out is None and (written and not last or written is None and ran is not False):
        return answer('send', "neither GitHub nor the page could tell", text=WORDS['no answer'])
    why = reason(written, hold, enabled, ran)
    before = [d for d in (out and day(out), last and last.date()) if d]
    missed = max(1, (date - min(before)).days) if before else 1   # mornings in a row, this one included
    tell = 1 if why == 'switched off' else TELL_MORNINGS          # switching it off is the owner's own choice: say it once
    if missed > tell: return answer('stop', f'{why}, morning {missed} in a row; the owner was told on the first {tell}')
    return answer('send', f'{why}, morning {missed} in a row', text=WORDS[why] + (LAST_TIME if missed == tell else ''), **({} if why in YOURS else {'ask': ASK}))


if __name__ == '__main__': main(sys.argv[1:])
