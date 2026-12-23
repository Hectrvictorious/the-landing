#!/usr/bin/env python3
"""Build the phone app's shell (site/index.html and site/page.js) from the Landing page's source, and stamp the build
on site/sw.js and site/health.html.

The page is written once and runs in two places: inside Claude (where it talks to a private database) and here,
as an installable app (where site/app.js gives it the same kind of database on the device). This script takes the
page's HTML, moves its script into its own file so the app can run under a strict content security policy, adds the
app's manifest and icons, and stamps a new build so phones pick the update up by themselves.

Health (site/health.html) is written by hand in site/, but it wears the page's look: the colours, the harbor at the top
and the style of the titles and buttons are copied from the page into the marked places in health.html. So a new look
is made once, in the page, and Health follows with the next build.

Usage: tools/build_app.py path/to/page.html
       tools/build_app.py --stamp     after a change made by hand in site/: only Health's copy of the look, and a new
                                      build on all three files, so phones pick the change up
The page's source carries no personal data; everything personal arrives sealed, at run time."""
import datetime, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
build = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S')
STAMP = r'<meta name="landing-build" content="[^"]*">'

# What Health takes from the page: a name, how the piece starts, and what comes right after it. health.html keeps each
# piece between a line with "[look: name]" and a line with "[end look]".
LOOK = [('colours and harbor', ':root {', '\n/* Buoy strip'), ('titles and buttons', '/* Section titles', '\n/* Edition line'),
        ('harbor picture', '<svg class="scene"', '\n  <div class="mast-in">')]


def share_look(page, health):
    for name, start, after in LOOK:
        a = page.find(start); b = page.find(after, a)
        if a < 0 or b < 0: sys.exit("could not find the page's " + name + '; update LOOK in this script')
        piece = page[a:b].rstrip('\n')
        health, n = re.subn(r'(\[look: ' + name + r'\][^\n]*\n).*?(\n[^\n]*\[end look\])', lambda m: m.group(1) + piece + m.group(2), health, flags=re.S)
        if n != 1: sys.exit("health.html should have one place for the page's " + name + ', and has ' + str(n))
    return health


def finish(html):
    """Write the page, and give the service worker and Health the same new build. Nothing is written unless all three fit."""
    site, meta = root / 'site', '<meta name="landing-build" content="' + build + '">'
    done = []
    for name, text, was, now in (
            ('index.html', html, STAMP, meta),
            ('sw.js', (site / 'sw.js').read_text(encoding='utf-8'), r"const BUILD = '[^']*';", "const BUILD = '" + build + "';"),
            ('health.html', share_look(html, (site / 'health.html').read_text(encoding='utf-8')), STAMP, meta)):
        text, n = re.subn(was, now, text, count=1)
        if n != 1: sys.exit('could not stamp ' + name)
        done.append((name, text))
    for name, text in done: (site / name).write_text(text, encoding='utf-8')


if sys.argv[1:] == ['--stamp']:
    finish((root / 'site' / 'index.html').read_text(encoding='utf-8'))
    print('stamped', build)
    sys.exit()

src = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')
# A copy of the page read back from Claude can come wrapped in a second, outer document (its own doctype, head and
# body around the page). Inside that wrapper the page's head lands in the body, where browsers ignore its security
# policy and its manifest. So keep only the page itself.
starts = [w.start() for w in re.finditer(r'<!doctype html', src, re.I)]
if len(starts) == 2:
    inner = src[starts[1]:]
    end = re.search(r'</html>\s*</body>\s*</html>\s*$', inner, re.I)
    if not end: sys.exit('the page is wrapped in a second document, but the wrapper does not end where expected')
    src = inner[:end.start()] + '</html>\n'
    print('unwrapped the page from an outer document')

m = re.search(r'<script>\n(.*?)</script>\s*</body>', src, re.S)
if not m: sys.exit('could not find the page script')
script = m.group(1)
html = src[:m.start()] + '<script src="app.js"></script>\n<script src="page.js"></script>\n</body>' + src[m.end():]
if '<script>' in html: sys.exit('an inline script is left in the page; the app does not allow those')
if len(re.findall(r'<!doctype html', html, re.I)) != 1 or len(re.findall(r'<head[\s>]', html, re.I)) != 1 or len(re.findall(r'<body[\s>]', html, re.I)) != 1:
    sys.exit('the page should be one document with one head and one body')

csp = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
       "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://ntfy.sh; "
       "manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'")
head = '\n'.join([
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">',
    '<meta name="robots" content="noindex, nofollow">',
    '<meta name="landing-build" content="' + build + '">',
    '<meta name="theme-color" content="#1f433a">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-title" content="Landing">',
    '<link rel="manifest" href="manifest.json">',
    '<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">',
    '<link rel="apple-touch-icon" href="apple-touch-icon.png">',
])
if '<meta name="color-scheme"' not in html: sys.exit('page head changed; update this script')
html = html.replace('<meta name="color-scheme"', head + '\n<meta name="color-scheme"', 1)

finish(html)
(root / 'site' / 'page.js').write_text(script, encoding='utf-8')
print('built', build, '| index.html', len(html), '| page.js', len(script))
