# The Landing

A one-page daily app. It lives at **https://hectrvictorious.github.io/the-landing/** and installs on a phone as
its own app: its own icon, no address bar, and it opens with no signal.

Nothing personal is in this repository. The page's words and numbers arrive at run time, sealed.

## Since December 9, 2026: the page carries its own copy out

That morning Claude's scheduled runs lost the tool that saved the private database as files, so they could no longer
seal an edition, and the app stayed on Tuesday's. Claude's pages can't send anything to other sites, but they can save
a picture, and the run's tools hand pictures over as files. So now the page does the carrying when the run asks:

1. The run makes a one-time key pair (`landing_sync.py ask`) and writes a job into the private database
   (`jobs/<id>`, want "export", holding the public half).
2. It opens the page in the Claude app's own browser on the owner's PC. The page sees the job, reads every
   collection, gzips them, seals them to the run's public key (ECDH P-256, HKDF-SHA256, AES-GCM), packs that into a
   plain PNG (three bytes to a pixel) and saves it as one of the page's assets. The job then names the picture.
3. The run reads the picture back as a file (`read_asset`) and `landing_sync.py unpack` opens it into an export
   folder laid out as before. Only the run's sandbox holds the private half and nothing is printed, so no key ever
   shows in the run's log.
4. `collect` and `publish` work as before. What the phone's taps changed goes back the other way: `pack` seals it
   with the phone key into a picture, the run uploads it, and a job with want "apply" has the page write it,
   `meta/sync` last and never `meta/app` or `meta/github`.

The page answers only a job asked in the last 20 minutes, one page at a time (a lease), and never in the app. Jobs
and their pictures are cleared after a day. This needs the PC on at 8:10 AM, which the run already counts on for the
office log. The app is the main way in: when its newest edition isn't today's it says so (before 9, yesterday's is
simply early; after 9, plainly, in red) and offers Check now. Check in has a Health card in both places.

## How it works

- The page itself is written once and runs in two places: inside Claude, where it reads a private database, and
  here as an app, where `site/app.js` gives it the same kind of database kept on the device.
- Each morning an agent writes the day's edition into the private database, then seals a copy and puts it on this
  repository's `editions` branch (one commit, replaced every time, so no history builds up). The app reads it
  straight from there (GitHub serves the file within about five minutes of the push), so nothing else has to happen
  for the phone to get it. This is how the ferry app stays reliable: its data travels with its own repository, not
  through a relay's limits. If GitHub can't be reached, the agent falls back to posting the edition to the relay
  (ntfy.sh) as before.
- The agent also asks the site's workflow to add the edition to the site's sealed copy, but the phone doesn't wait
  for that. From the daily scheduled task GitHub refuses the request (403), and GitHub runs the workflow's own timer
  only every few hours, so the site's copy can be hours behind with an edition. For editions it is a fallback; for taps
  it is where the agent collects them.
  The agent pushes with a GitHub key limited to this repository (Contents and Actions, read and write). The key is
  kept in the private page's `meta/github` document, never in this repository, and the tool never prints it. When it
  expires, make a new one the same way and replace it there.
- Every tap in the app is saved on the device first, then handed to GitHub, sealed (see Taps go through GitHub). At
  the next pass the agent opens those, checks each one against a short list of things a tap may change, and applies them.
- Every section ends with **Note to Claude**. A note is an ordinary tap: it goes into the inbox (ref `note/<view>/<section>`)
  and the next pass answers it in `meta/notes`, which comes back with the edition. **Got it** clears an answer.
- "Sealed" means AES-GCM with a 256-bit key. The key exists only on the owner's devices and in the owner's private Claude
  page. It reaches a device in the link that sets it up, after the `#`, and that part of a link never reaches a server.
  The relay, GitHub and anyone reading this repository see only ciphertext.
- The workflow keeps a sealed copy of the newest editions and the recent taps in `data/sync.json`. That file is
  published with the site but never committed, so there is no history of it here.
- The relay (ntfy.sh) has two jobs left: it carries an edition when the agent can't reach GitHub, and the taps of
  another of the owner's apps, which isn't a web page. It forgets a message after about 12 hours. The app and the agent
  read two addresses there, both made from the key. The private one is also in the repository's locked secret
  `TAP_ADDRESS`, for the workflow (it is never written in this repository, and `data/sync.json` carries only a short
  check of it). The first was written in the workflow until December 2026, but the other app still uses it.
- The relay allows each internet address a set number of messages a day. An agent's sandbox shares its addresses
  with many others, and by December 2026 they were over that limit most mornings, which is why editions now go
  through GitHub. When the relay fallback is used, `landing_sync.py` posts over a fresh connection until one is
  accepted.

## Taps go through GitHub

On December 16, 2026 the relay stopped taking messages from web pages, to end abuse of it. Reading still works, and so
does posting from programs that aren't web pages, but from that day every tap made in the app was refused, in a way a
page isn't even told about. So taps now travel the way editions do:

1. Fifteen seconds after the last tap, or at once when the app is put away, the app starts this repository's workflow
   through GitHub's interface, with the sealed taps as its input. While the app is in use that is once every two
   minutes at most.
2. The workflow first runs `tools/take_taps.py`, which checks each one's shape and key fingerprint and keeps it for six
   days on the `taps` branch (one commit, replaced every time, so no history builds up). Then the taps go into
   `data/sync.json`, where the agent collects them. The site is published again only if there is something new. Starts
   wait in line (`queue: max`), so a new one never pushes out one that still holds taps.
3. The app looks for its taps in that copy. One that isn't there after twenty minutes is handed over again, then after
   an hour, then every three hours. The same tap twice does no harm.

A tap stays on the device until an edition says it is in, however long that takes. (Until December 2026 the app let
go of its own taps after two weeks, sent or not.) The agent turns away taps older than 15 days, or as many as the
newest edition says in `tapDays`, so from two days before that the app holds a tap back instead of losing it.
`landing_sync.py` here takes them up to 40 days; that counts once the daily task's pin is moved up to it.

GitHub takes this from a web page only with a key, so each device needs one, once. The app asks for it at the top of
Today when there are taps to hand over; **Open GitHub** there opens the form filled in. It is a fine-grained key for
this repository alone, with Actions (read and write) and nothing else, so it can start and stop this repository's jobs
but can't change code, settings or secrets. It is kept on that device only and sent to GitHub's interface only, and
**Unlink this device** removes it. To take it back, delete it on GitHub, under Settings, Developer settings,
Fine-grained tokens: its name is "The Landing taps" and when it was made.

When taps can't leave, the top of Today says so: at once when a key is needed or GitHub turns it away, and after a day
when GitHub doesn't answer, refuses, or takes them without ever publishing them.

## What's in here

- `site/` — the app. `index.html` and `page.js` are the page (built, see below). `app.js` is the device database,
  the sealing, reading editions from the `editions` branch, and the relay. `sw.js`, `manifest.json` and the icons make it installable and let it open offline.
  `health.html`, `health.js` and `ring.js` are the Health page (see below); they are written by hand, not built, except
  that `health.html` takes its look from the page (see The look).
- `tools/build_app.py` — rebuilds `site/index.html` and `site/page.js` from the page's source, gives Health the page's
  look and stamps a new build. After a change made by hand in `site/`, `tools/build_app.py --stamp` does just the last
  two.
- `tools/landing_sync.py` — the agent's side: `ask`, `unpack` and `pack` trade sealed pictures with the page (above),
  `collect` brings the phone's taps in, `publish` sends an edition out (to the `editions` branch, or the relay as a
  fallback).
- `tools/take_taps.py`, `tools/merge_sync.py` — the workflow's side: the first keeps the sealed taps `app.js` hands over,
  the second refreshes the sealed copy. Neither ever sees the key.
- `.github/workflows/site.yml` — publishes the site on every push, takes the taps the app hands over, and on a timer
  refreshes the sealed copy.
- `tools/test_taps.py` — rehearses the taps' whole way, with pretend taps: the app in a browser at its real addresses, a
  pretend GitHub and relay with their real rules, the workflow's own steps, and the agent's tool, both the one the daily
  task is pinned to and the one here. `tools/test_relay.py` checks what is left of the relay.
- `tools/test_ring.js`, `tools/test_ring_rule.py`, `tools/test_health.py` (with `tools/mock_ring.js`) — checks for the
  Health page: the ring's messages, the agent's rule for ring taps, and the page itself in a browser with a pretend ring.
- `tools/test_page.py` — checks the main page in a browser, as the app and as inside Claude: what it says when the
  newest edition isn't today's, and that Check in always has a Health card.
- `tools/test_read.py` — checks the morning read in a browser with a made-up ring history: what each number counts for,
  that taps and what Health found come first, when it says nothing, and when Today shows it.
- `tools/test_today.py` — checks the parts of Today that ask for a tap (see Today): handing a task to Claude, the workout's
  boxes, closing the day, the quick checks and tonight's bedtime, that the agent's tool takes every tap they make, and
  what only a full page shows. The parts can run side by side: `tools/test_today.py hand`, and so on for `workout`,
  `evening`, `checks`, `bedtime` and `tidy`.
- `tools/test_carry.py` — checks the carrying end to end: the page's real code in a browser around a pretend database,
  and the real tool, both ways, including what is refused.
- `tools/test_social.py` — checks the Social tab in a browser with made-up people, as the app and as inside Claude: who
  comes up and when, that one tap checks them off, that a day's person holds still, that every tap is one the agent's
  tool accepts, and that nothing is ever sent.
- `tools/look.py` — pictures of the main page with a pretend week (nothing real): every view, light and dark, at a
  phone's size, and the harbor at the top through a day and a year; and the same for Health, with a pretend ring (see
  The look).

## Today

Since December 23, 2026 the things to do something with are right on Today, instead of a tab or a tap away.

- **Hand it to Claude** is on every open task once it is unfolded, and without unfolding it wherever the edition has given
  the task an `offer`: on its row in Loops and on its line of today's list. It stays there while the Edit box is open,
  and words typed in that box go along as the note. (Before, the row showed only Edit, whose box took the button's place.)
- **The workout** is one line of the daily list, with a box for each move and each time it is done. The moves come from the
  private page's settings, never from this repository. With made-up moves, `meta/config.workout` looks like this:

  ```json
  { "item": "move", "times": 2,
    "days": { "A": [{ "id": "heels", "name": "Heel raises", "count": "10" }, { "id": "wall", "name": "Wall push-ups", "count": "8" }],
              "B": [{ "id": "march", "name": "Marching in place", "count": "1 minute" }] } }
  ```

  `item` is the id the edition always gives that line, and the line's title says which day it is ("Day A"). A box is a
  tick on that day's edition, `<item>:<move>:<time>`. One move counts, so the first box ticks the line and the habit tied
  to it, and clearing the last one clears the line. Without those settings, or with a day they don't know, the line is an
  ordinary line.
- **The evening card**, from 5 PM, asks how the day went and then for tomorrow's one thing: the same two answers as Close
  the day under Check in, saved in the same places.
- **The quick checks** come one at a time: the first without an answer, with the answers so far above it, and Skip the rest
  for the day. Check in still shows them all.
- **Tonight's bedtime** is on the evening card from 7 PM until half an hour past the time it names, once the ring has five
  nights of the last fourteen (`bedtimeTonight` in `page.js`). It is the usual bedtime, by the quarter hour, never later,
  and up to 45 minutes earlier: half an hour when the last three nights ran half an hour or more short of the usual, or as
  much as 7 hours of sleep before the usual waking takes. It is saved nowhere and sent nowhere.
- **Back from Claude**, near the top, holds what came back until it is put away: Looks good, or Got it when the task is
  already done. (Before, a finished task had no such button, so its answer stayed at the top of Today for good.)

## The look

Refreshed December 12, 2026, because things got lost in so much plain text, and meant to keep changing now and then
instead of once.

- Every section is a card (white, dark grey at night) with its title beside a small coloured icon and its count in a
  badge, so the eye finds Today, Coming up or a question without reading. The colour says what a section holds:
  violet is Claude's, blue the calendar, coral a question, amber a nudge, green what landed or is growing, rose the
  body, slate the rest. Titles, labels and buttons are in Barlow Semi Condensed; body text is the phone's own.
- The icons come from `dress()` in `page.js`, which `paint()` runs after Note to Claude. It only adds drawings. No
  words, names or buttons change, so Note to Claude's keys and every tap stay the same.
- Up top is a small picture of the landing: spruce, a dock with its lamp, a red boat. Its sky follows the hour
  (early light, midday, sunset, night with stars and the lamp lit) and the season (snow on the spruce in winter;
  leafy trees light green in spring, green in summer, orange in fall). In the app the phone's status bar takes the
  sky's colour. This part changes by itself.
- Health wears the same look since December 23, 2026: the same harbor at the same hour, the same cards, titles, icons
  and buttons, and the same meaning for each colour. In `health.html` those pieces sit between lines marked
  `[look: …]` and `[end look]`, and `tools/build_app.py` copies them from the page, so a new look is made once, in the
  page, and never between the marks. The rest of Health's styles only lay out its numbers.
- Before and after any change to the look, run `python3 tools/look.py <folder> --harbor` and compare the pictures
  (`--only page` or `--only health` for one of the two). It fails if a view throws an error, comes out empty, loses a
  heading or an icon, if the sun sits behind the name or the date, if a buoy on the strip below the harbor can't be seen
  and tapped at a phone's width, if Health no longer matches the main page, or if something on Health sticks out of a
  small screen.
- The styles and `page.js` are built from the private page in Claude, so a change to the look goes into the private
  page too before the app is next rebuilt from it.

## Social: one person a day

A tab since December 2026, made like the one thing on Today: one person, why now, the first two minutes, words to start
from, and one tap to check them off.

- **Who comes up.** Everyone has a rhythm, from every week to each season. The page picks whoever is furthest along
  theirs. A birthday comes before everything, and still counts for three days. On the day the owner sees a circle of
  people anyway (choir practice, say) they come first, with something to ask instead of something to write. The morning edition
  can choose someone itself, with a reason and words for the day.
- **No scolding.** Not today is taken at its word: that person stays away for three days. No misses are counted, and the
  small 1 on the tab goes away with the first person reached, or with Not today. Two more people are offered under the
  card for a day when it's easy, and then it stops.
- **Nothing is sent.** Start a message opens the phone's own share list with the words in it, and Copy copies them.
  Changing them and sending them is the owner's part, and only a tap on I did it marks someone as reached.
- **Where the names live.** The list is one document, `meta/social`, sealed like every other note. No name is in this
  repository, and the tests and pictures use made-up people. What the document holds is described above `soPeople()` in
  `page.js`.
- **Taps.** The phone can't write that document. Every tap there is a plain field in the day's check-in
  (`checkins/<date>`, names starting with `so`), which the agent's tool already takes. `soPeople()` lays those over the
  list, and the page inside Claude moves finished days into it, one person at a time, only what changed.

## Health: the smart ring

`health.html` talks to a COLMI smart ring (the R02 family and the rings that use the same QRing app) straight from
Chrome over Bluetooth, with no app of the ring maker's. Open it from the Health card at the top of Check in, from the
part of life called Health in Life, or long-press the app's icon and pick Health. Web Bluetooth works in Chrome on
Android (the installed app or a tab), not in Samsung Internet or Firefox, and not inside Claude's artifact frame,
which is why this page lives only here.

- In the app, Health opens over the main page in a frame that stays alive when it's closed (its back link and the
  phone's back gesture close it). Chrome forgets a ring whenever the page that picked it closes, so this way the ring
  stays connected while the app is open, and Chrome asks to pick it once each time the app opens, not each time
  Health does. Live heart rate stops while Health is closed. The frame uses the main page's engine (`app.js` steps
  aside), so the two never sync at once. The app icon's Health shortcut opens `./#health`, the same thing.
- The Health card at the top of Check in shows how things are going before Health is opened: one plain sentence on how
  the last three days compare with the usual (the middle of the fourteen days before them, once there are five; sleep
  and bedtime within half an hour, resting heart rate within 3 beats, steps within a fifth and HRV within 15% count as
  usual), one small idea when something is off, what Health found worth a look about last night (Health keeps the same
  words in this phone's storage), and a chart of the last seven days for the sleep score, sleep, the bedtime (when
  sleep began), deep sleep, REM sleep, resting heart rate, steps and HRV with the usual as a dashed line. The sentence
  names deep and REM sleep only when they run below the usual (by a fifth, and at least 15 minutes). Under the score:
  what last night's was made of; under the bedtime: how far the week's bedtimes spread. A tap on a day shows that
  day's numbers. Health keeps a short summary
  of every day it holds for this. When Chrome already knows the ring, the app starts Health out of sight as it opens,
  and Health reads the ring once quietly (no live reading, no chooser, no retries until Health is opened), then tells
  the page it saved, so the card has this morning's numbers. It reads again when the app comes back to the front and
  the last read is more than ten minutes old. Inside Claude the card draws the same from the days the phone sent.

- The morning read is one plain word for the shape last night left the owner in, and a line that says why: Well
  rested, Ready, Pace yourself or Take it easy. It stands at the top of the Health card, and on Today from 5 AM until
  noon, where a tap opens the card. `morningRead` in `page.js` works it out from the ring's days each time it shows,
  every number against the usual drawn in its chart. It is saved nowhere, sent nowhere and never in a notification.
  What counts: last night's sleep (an hour short 1, two hours 2; 1 more when the last three nights average half an
  hour or more short, up to 2 in all), resting heart rate (3 beats over 1, 5 beats 2), overnight HRV (15% under 1, 20%
  under 2), and yesterday's steps (half as many again as usual, and at least 3,000 more, 1). Up to 1 is still Ready, 2
  or 3 is Pace yourself, 4 or more Take it easy. Well rested takes at least the usual sleep, nothing off, and
  something better than usual. What was tapped under Check in comes first (Sick, A bit off, a rough night), and it
  never says Ready over something Health found worth a look. With no night from the ring, or before there are five
  earlier days to compare with, it says nothing. It is an observation, never advice or a diagnosis.
- It shows the heart rate live (the ring measures for as long as the page is open; a live session pauses itself after
  15 minutes to spare the ring's battery), reads the ring's own logs each time it connects, checks blood oxygen on
  demand, and can turn on or change how often the ring logs heart rate by itself. The day's line joins readings up to
  three times as far apart as they usually are, so a ring that logs every half hour gets a line too, and a gap still
  shows as a gap.
- The ring keeps a week of heart rate, steps, stress, HRV, sleep and skin temperature, and three days of its own blood
  oxygen checks (the maker's developer guides say so, in https://github.com/krishnakrsingh/h59-band-application,
  docs/RE_SDK_PDF.md; an R09 read for sseed-presence, below, gave three days of blood oxygen too).
  Heart rate, steps, stress and HRV come one day at a time. Each reading takes the last three days, and then every
  earlier day the ring still has that Health hasn't asked for since that day was over (`full` in `tl.ring` lists the days
  that are done), so up to a week away from the ring loses nothing but blood oxygen. A connection that breaks off
  leaves the days not finished for the next time, and an answer cut short never replaces a longer log. Until December
  28, 2026 a reading stopped at three days: after three days without one, the rest of the last day read was gone, and
  so was every day between.
- From the top, Health has the live number with three things to tap (live heart rate, blood oxygen, Find my ring); the
  day, with the last seven days in a row to tap, what is worth a look, and a tile for each number (resting heart rate,
  HRV and skin temperature beside their usual); the night; the day's heart rate and steps; the week as a table, where a
  tap on a day shows it; the ring, with its settings folded away under **Ring settings**; and what goes to Claude. A day
  with nothing in it has no tiles or charts.
- Sleep, and the blood oxygen the ring measures by itself, come over the ring's second ("large-data") channel: one
  request (`BC 27 01 00 FF 00 FF` for sleep, `BC 2A …` for blood oxygen), one long answer in several pieces. The
  layouts are Gadgetbridge's, which the open-ring project (https://github.com/gabrielbsandim/open-ring) checked
  on a COLMI Ring 2 against the QRing app. Each night is filed under the day it ended and shown as a timeline of its
  stages (deep, light, REM, awake) with each one's total, a sleep score with a bar for each of its parts, and how far
  the bedtimes of the last seven nights spread. The first time a ring says it doesn't check blood oxygen
  by itself (`2C 01`), the page turns that on (`2C 02 01`), as the maker's app offers to; Ring settings can turn it
  off, and the page remembers the choice.
- The sleep score (0 to 100) is built like Samsung Health's since December 19, 2026, from the five parts Samsung
  names, with The Landing's own counting (Samsung doesn't publish its own, so the weights were fitted to a night that a
  Galaxy Watch scored too): time asleep 40 points (all from 7 h 45 m, none at 4 hours or less), falling asleep 20 (all
  within 15 minutes, none at 1 h 15 m, half when the ring couldn't tell), deep sleep 15 and REM sleep 15 (all at a
  fifth of the night or more) and time awake 10 (all at 20 minutes or less, none at 1 h 20 m). The words are Samsung's:
  Excellent 90 and up, Good 80 to 89, Fair 70 to 79, Attention below 70. A steady bedtime is shown beside the score, not
  in it. Health (`scoreOfNight`) and the card (`sleepScoreOf` in `page.js`) count it the same way from the same nights,
  so the two always agree.
- A ring reads lying still as sleep, so Health counts the night from when heart rate settles (`nightOf`): the first two
  readings in a row within 10 beats of the night's lowest half hour, looked for in the first two hours. The ring's
  sleep before that counts as falling asleep and comes off the time asleep, light sleep first. It needs the ring's
  heart rate log every 10 minutes or more often; with a sparser log the ring's own night stands.
- Blood oxygen on demand asks the way QRing does (`69 03 25`) and, if 40 seconds bring no number, once more the plain
  way other COLMI clients use (`69 03 01`); the way that worked is asked first next time. Everything the ring sends
  during the last try is kept under Ring details, so **Copy the details for Claude** shows what a ring that still says
  nothing did.
- HRV, stress and skin temperature: rings that have them measure them by themselves once asked, and the page asks
  the first time it meets one (stress `36 02 01`, HRV `38 02 01`, skin temperature `3A 03 02 01`, after reading each
  setting with `36 01`, `38 01` and `3A 03 01`); Ring settings can turn each off, and the page remembers the choice.
  Stress (`37`) and HRV (`39`), each with how many days ago, come over the main channel as five pieces: a header, then
  one value per half hour from midnight (12 in the first piece after the day it is for, 13 in each of the other three), 0
  meaning none and a piece number of 255 meaning no log. Until December 28, 2026 the page asked for stress without a day,
  which is today's, as Gadgetbridge does; QRing asks for each day (OpenStrap's protocol notes, below, and the maker's
  guides). A past day's stress counts only when the answer names that day.
  Skin temperature comes over the large-data channel (`BC 25 01 00 FF 00 FF`), each
  day as an answer of its own, the oldest first and today last: how many days ago, the minutes between readings (30),
  then 48 readings from midnight on, each tenths of a degree above 20 °C. The page listens until today's answer has come.
  When today is left out it asks for it by itself (`BC 25 01 00 BF 40 00`), and when only one day came it asks for each
  later one by its number. (The layout of a day is in react-native-colmi-ring,
  https://www.npmjs.com/package/react-native-colmi-ring, MIT licence, from messages recorded off a ring; the day by day
  answers are described by people who read an R09, https://github.com/JohnnySn0w/sseed-presence-public, and in
  https://github.com/OpenStrap/protocol. The page used to stop after the first answer, so a day came in only once it was
  the oldest the ring still had.) Gadgetbridge lists temperature only for the R05 and R09; the maker lists it for the
  COLMI Ring 2. A ring that doesn't answer a setting is left alone, and Ring settings say so. Calories come with the steps.
- **Worth a look** compares the day (for the night, the hours before waking) with the middle of the ring's own
  previous 14 days, once it has five: skin 0.5 °C or more warmer overnight, resting heart rate 5 or more beats
  higher, overnight HRV 20% or more lower. Two or more together get a short note that such changes often come a day
  or two before a cold, with a plain line that it isn't a diagnosis. Blood oxygen under 90% in any of the ring's own
  checks before 9 AM gets its own line. Until there are five nights, the page says how far along it is.
- The ring can have a name of its own on the phone (Ring settings, Name). The Landing uses it everywhere; Chrome's list
  of rings still shows the name the ring was made with, which no app can change.
- Live readings start the way the ring maker's own app (QRing) starts them, heart rate `69 01 00` and blood oxygen
  `69 03 25`, and nothing else is sent until the stop: a ring hears any start, and the "continue" some open-source
  clients send, as a new reading and warms up again. The COLMI Ring 2 warms up for about 15 seconds (heart rate) and
  25 (blood oxygen) before its first number, so until December 9, 2026, when the page sent a reminder every 10
  seconds, it never got past its warm-up.
- The ring keeps whatever clock it is given and has no time zones. Like Gadgetbridge and the ring maker's own app,
  the page gives it the phone's local time, so the ring's days are the phone's days.
- The phone keeps 30 days in its own storage (`tl.ring`). Each day's numbers go to the private page as one whole
  document, `ring/<date>`, sealed like every other tap: the heart-rate log, resting heart rate (the lowest half hour of
  the log), low, high and average, steps, distance, and any live or blood oxygen readings (the ring's own hourly
  checks go as the middle of each hour's low and high). Today's goes at most every two hours; a finished day goes
  once. Editions don't carry these back to the phone, which has its own copy. `landing_sync.py` takes in
  `ring/<date>` only as a whole day with known fields and sensible numbers. Since December 10, 2026 it also knows
  `sleep` (start and end in minutes from that day's midnight, an evening start being negative, and minutes asleep,
  deep, light, REM and awake) and `hrv`, `stress` and `temp` as `[minute, value]` pairs (5 to 250 ms, 1 to 100, and
  25 to 42 °C). The daily task runs the tool pinned by hash, and an older tool turns away a whole day with a field it
  doesn't know, so the phone sends these only once the private page's `meta/config.ringFields` lists them
  (`["sleep", "hrv", "stress", "temp"]`), which is set when the task's pinned tool is moved up to this one. Since
  December 19, 2026 the tool also knows two more parts of the night: `fall` (minutes it took to fall asleep, left out
  when the ring couldn't tell) and `ringStart` (when the ring itself said sleep began). The task's pinned tool is older
  than that, so the phone sends those two only once `ringFields` also has `"fall"`: add it in the same step that moves
  the pin, never before.
- The COLMI Ring 2 names itself "COLMI Ring 2" (not R02_ and four letters) and speaks the same language. Once a
  phone pairs a ring in its own Bluetooth settings, as the QRing app does, the phone keeps it connected and Chrome
  can't see it, so until a ring's first good connection, and whenever Chrome's list closes with no ring picked, the
  page shows **Before you connect**: charge it (a new ring sleeps until it has been on its charger), close QRing and
  Forget the ring in Bluetooth settings, then Connect.
- If a ring connects but doesn't answer the way the page expects, the page says so and **Copy the details for Claude**
  gives what's needed to work out its dialect.
- It opens only on a device linked to The Landing. Anywhere else it shows a short notice, no history, and never
  touches Bluetooth. **Unlink this device** also removes the ring's history from that device.
- The ring itself has no lock of its own (no pairing code), but it takes one connection at a time, and while this
  phone or computer is connected nobody else can reach it.
- Reconnecting by itself: Chrome keeps a picked ring from one opening to the next only with **Use the new
  permissions backend for Web Bluetooth** set to Enabled in `chrome://flags` (search "bluetooth"; its Default is off).
  On Chrome 158 for Android that one setting also brings `getDevices()` and `watchAdvertisements()`, per its own
  description. **Experimental Web Platform features** alone gives the lookups but keeps nothing, so the ring is lost
  at every opening (seen on the owner's phone, December 10, 2026). With the setting on, and one more pick after the
  relaunch, the page connects with no chooser and reconnects whenever the ring comes back in range while the page is
  open; without it, it is Connect plus one tap, once per opening of the app. The ring section says which, and spells
  out the steps under **Never pick the ring again**. The page also notes what Chrome actually did: if an opening
  finds Chrome has lost the ring since a pick, Health says so, counts it, and shows the setting again. **Ring
  details** carry the same in a Remembering line.
- `page.js` and the main page's styles are built from the private page in Claude (`tools/build_app.py`). What is added
  here first has to be copied into that page too, before the app is next rebuilt from it. The last copy, on December 23,
  2026, brought it level with everything here, the morning read included.

The ring's language (`ring.js`) was worked out from colmi_r02_client by Wesley Ellis
(https://github.com/tahnok/colmi_r02_client, MIT licence) and Gadgetbridge's COLMI support (https://gadgetbridge.org);
`tools/test_ring.js` checks it against messages recorded from real rings.

## Updates reach the phone by themselves

Push to `main` and the workflow publishes. The next time the app is opened (or brought back to the screen), the
service worker picks up the new build and the page reloads once. Nobody reinstalls anything. It clears only The
Landing's own older builds (caches named `landing-…`), since other apps at the same address, like the Gardyn Plant
Book, keep their offline copies there too.

## Linking a device

Open the private page in Claude on that device, go to Horizon, and tap **Open the phone app**. Then use the
browser's menu to add it to the home screen. To remove a device, open Horizon in the app and tap **Unlink this device**.

That button opens in the phone's default browser. To have the app in a different one:

- from a browser that is already linked, Horizon has **Open in Chrome** (Android) and **Copy the link**;
- the private page has **Copy the link** too;
- an app that isn't linked yet shows a box to paste the link into.

The key is also picked up if it arrives late: the address changes while the page is open, or another tab on the same
phone gets linked.

The first time there are taps to send, the device asks for its GitHub key (see Taps go through GitHub).

## Starting over with a new key

Generate 32 random bytes (base64url), store them in the private page's settings, and change `SYNC_FP` in the
workflow (it is there twice): the first 8 hex digits of the key's SHA-256. Link the devices again. Then put the new
key's private relay address in the repository secret `TAP_ADDRESS`. (It is `tl` followed by the first 30 hex digits of
the SHA-256 of `relay2:` plus the key text. Never write it in the repository.) Everything works without that too, since
the relay is only a fallback. Old messages become unreadable.

## If GitHub emails that the scheduled workflow was disabled

It does that after 60 quiet days. Open the Actions tab and enable it again.
