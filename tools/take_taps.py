#!/usr/bin/env python3
"""Take the sealed taps the phone app hands to the site's workflow, and keep them on the repository's "taps" branch.

Until December 2026 taps left the phone through a public relay (ntfy.sh). On December 16 it stopped taking messages
from web apps, so they travel the way editions do now: through GitHub. The app starts the site's workflow with its
sealed taps in the input "taps", and this script is the first thing that job runs. It checks each envelope's shape and
key fingerprint, adds the good ones to those already on the "taps" branch (one commit, replaced every time, so no
history builds up), and leaves the whole list in a file for merge_sync.py, which puts it in the site's sealed copy.

The branch is what makes a tap safe once GitHub has it: if publishing the site fails, or the copy is ever lost, the
next run adds everything again. Taps leave it six days after they arrived. A tap that comes twice is kept once.

This script never sees the key, and it prints counts, never what it was handed.

Usage: take_taps.py FILE     (env SYNC_FP, GITHUB_EVENT_PATH; run inside a checkout that may push)
FILE gets every tap the branch and this run hold. The exit code is 0 unless that file could not be written."""
import json, os, re, subprocess, sys, time

BRANCH = 'taps'
B64 = re.compile(r'[A-Za-z0-9_-]+')
FIELDS = ('v', 'fp', 'id', 'k', 'ts', 'g', 'i', 'n', 'iv', 'ct')
DAY = 86400
KEEP_OP_DAYS = 6         # taps are folded into an edition within a day; this is slack (the app sends again if it needs to)
MAX_BYTES = 2_000_000
README = ('# Sealed taps\n\nWhat was tapped in The Landing lately, sealed (AES-GCM). Only the owner\u2019s devices can read it.\n'
          'This branch is replaced every time and keeps no history. The site\u2019s workflow copies it into data/sync.json.\n')


def valid(e, fp):
    """The shape of an envelope sealed with the owner's key. Nothing here can tell what is inside."""
    whole = lambda x: isinstance(x, int) and not isinstance(x, bool)
    return bool(isinstance(e, dict) and e.get('v') == 1 and e.get('fp') == fp and e.get('k') in ('o', 's')
                and isinstance(e.get('g'), str) and 8 <= len(e['g']) <= 40 and B64.fullmatch(e['g'])
                and whole(e.get('i')) and whole(e.get('n')) and 1 <= e['n'] <= 400 and 0 <= e['i'] < e['n']
                and e.get('id') == f"{e['g']}.{e['i']}" and whole(e.get('ts'))
                and isinstance(e.get('iv'), str) and len(e['iv']) <= 24 and B64.fullmatch(e['iv'])
                and isinstance(e.get('ct'), str) and len(e['ct']) <= 8000 and B64.fullmatch(e['ct']))


def slim(e, rt):
    """Only the fields an envelope has, and when it arrived."""
    return dict({k: e[k] for k in FIELDS}, rt=int(rt))


def handed_over(path, fp):
    """The sealed taps in the workflow's input, and how many things there were in all. The input is read from the
    event's file, so it never passes through a shell. A run started by a push or by the timer has none."""
    with open(path, encoding='utf-8') as fh: text = (json.load(fh).get('inputs') or {}).get('taps') or ''
    if not text.strip(): return [], 0
    try: listed = json.loads(text)
    except ValueError: listed = None
    if not isinstance(listed, list): return [], 1
    return [e for e in listed if valid(e, fp) and e['k'] == 'o'], len(listed)


def git(*args, data=None):
    try:
        r = subprocess.run(['git', *args], input=data, capture_output=True, text=True, timeout=90,
                           env=dict(os.environ, GIT_TERMINAL_PROMPT='0'))
        return r.returncode, r.stdout, r.stderr.strip()[-200:]
    except Exception as err:
        return 1, '', str(err)[-200:]


def retry(fn, waits=(2, 5, 10)):
    for wait in (*waits, None):
        out = fn()
        if out is not None or wait is None: return out
        time.sleep(wait)


def on_branch(fp):
    """The taps on the branch. An empty list when there is no such branch yet, None when it could not be read (so it
    is never mistaken for empty and written over)."""
    def read():
        code, out, _ = git('ls-remote', '--heads', 'origin', BRANCH)
        if code: return None
        if not out.strip(): return []
        if git('fetch', '-q', '--depth', '1', 'origin', BRANCH)[0]: return None
        code, out, _ = git('show', 'FETCH_HEAD:taps.json')
        try: return [e for e in json.loads(out).get('events', []) if valid(e, fp) and e['k'] == 'o']
        except Exception: return []          # not a list of taps: start it over
    return retry(read)


def trim(events, now):
    """Drop taps that arrived more than six days ago, then the oldest arrivals if the list is still too big."""
    groups = {}
    for e in events: groups.setdefault(e['g'], []).append(e)
    came = {g: max(e.get('rt') or e['ts'] / 1000 for e in es) for g, es in groups.items()}
    keep, size = [], 0
    for g in sorted(groups, key=came.get, reverse=True):
        size += sum(len(e['ct']) + 200 for e in groups[g])
        if now - came[g] > KEEP_OP_DAYS * DAY or size > MAX_BYTES: break
        keep += groups[g]
    return sorted(keep, key=lambda e: (e['ts'], e['g'], e['i']))


def push(text, count):
    """Replace the branch with one commit that holds this list. The site's workflow runs one at a time, so nothing
    else is writing here."""
    def attempt():
        blob, readme = git('hash-object', '-w', '--stdin', data=text), git('hash-object', '-w', '--stdin', data=README)
        tree = git('mktree', data=f'100644 blob {readme[1].strip()}\tREADME.md\n100644 blob {blob[1].strip()}\ttaps.json\n')
        commit = git('-c', 'user.name=The Landing', '-c', 'user.email=the-landing@users.noreply.github.com',
                     'commit-tree', tree[1].strip(), '-m', f'Sealed taps ({count})')
        if blob[0] or readme[0] or tree[0] or commit[0]: return None
        code, _, why = git('push', '-q', '--force', 'origin', f'{commit[1].strip()}:refs/heads/{BRANCH}')
        if code: print('the taps branch did not take the push:', why, file=sys.stderr)
        return None if code else True
    return bool(retry(attempt))


def main():
    out, fp, now = sys.argv[1], os.environ['SYNC_FP'].strip(), time.time()
    new, listed = handed_over(os.environ['GITHUB_EVENT_PATH'], fp)
    if len(new) < listed: print(f'::warning::{listed - len(new)} of the {listed} things handed over were not sealed taps, and were left out')
    old = on_branch(fp)
    if old is None: print('::warning::the taps branch could not be read, so it is left as it is')
    events = {e['id']: e for e in old or []}
    fresh = {e['g'] for e in new if e['id'] not in events}
    for e in new: events[e['id']] = slim(e, now)          # sent again: the newest one counts, and stays six days from now
    events = trim(events.values(), now)
    taps = len({e['g'] for e in events})
    text = json.dumps({'v': 1, 'note': 'Sealed taps from The Landing. Only the owner\u2019s devices can read them.', 'events': events},
                      ensure_ascii=False, separators=(',', ':'))
    with open(out, 'w', encoding='utf-8') as fh: fh.write(text)
    if new and old is not None and not push(text, taps): print('::warning::these taps go into the site\u2019s copy, but the taps branch did not take them')
    print(f'{len({e["g"] for e in new})} taps handed over ({len(fresh)} new), {taps} kept')


if __name__ == '__main__':
    main()
