# The Landing

A one-page daily app. It lives at **https://hectrvictorious.github.io/the-landing/** and installs on a phone as
its own app: its own icon, no address bar, and it opens with no signal.

Nothing personal is in this repository. The page's words and numbers arrive at run time, sealed.

## Since December 9, 2026: the page in Claude comes first

That morning the daily runs lost the tool that copied the private database into files, so they could no longer seal
and send an edition, and the app stayed on Tuesday's. Claude's pages can't send anything out themselves (they can't
reach other sites), so there is no sturdy way left to carry a copy over. The owner chose to open the page in Claude
on the phone too: it is always current, and taps there save at once.

So the app now keeps two jobs: Health (Bluetooth works here, not inside Claude) and a copy for when there's no signal.
When its newest edition isn't today's, Today says so and **Open today's page** goes to the page in Claude. Inside
Claude, an edition that is still missing after 9 AM is said plainly. Check in has a Health card in both places.
Taps made in the app, ring days included, wait on the device and the relay until a run can bring them in again.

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
  only every few hours, so the site's copy can be hours behind. It is a fallback and the long-term store for taps.
  The agent pushes with a GitHub key limited to this repository (Contents and Actions, read and write). The key is
  kept in the private page's `meta/github` document, never in this repository, and the tool never prints it. When it
  expires, make a new one the same way and replace it there.
- Every tap in the app is saved on the device first, then sent back through the relay, sealed. The next morning the
  agent opens those, checks each one against a short list of things a tap may change, and applies them.
- Every section ends with **Note to Claude**. A note is an ordinary tap: it goes into the inbox (ref `note/<view>/<section>`)
  and the next pass answers it in `meta/notes`, which comes back with the edition. **Got it** clears an answer.
- "Sealed" means AES-GCM with a 256-bit key. The key exists only on the owner's devices and in his private Claude
  page. It reaches a device in the link that sets it up, after the `#`, and that part of a link never reaches a server.
  The relay, GitHub and anyone reading this repository see only ciphertext.
- The relay forgets a message after about 12 hours, so the workflow keeps a sealed copy of the newest editions and
  the recent taps in `data/sync.json`. That file is published with the site but never committed, so there is no
  history of it here.
- The relay allows each internet address a set number of messages a day. An agent's sandbox shares its addresses
  with many others, and by December 2026 they were over that limit most mornings, which is why editions now go
  through GitHub. When the relay fallback is used, `landing_sync.py` posts over a fresh connection until one is
  accepted. The app does the same in its own way: a refused tap waits on the device and
  goes out again by itself.

## What's in here

- `site/` — the app. `index.html` and `page.js` are the page (built, see below). `app.js` is the device database,
  the sealing, reading editions from the `editions` branch, and the relay. `sw.js`, `manifest.json` and the icons make it installable and let it open offline.
  `health.html`, `health.js` and `ring.js` are the Health page (see below); they are written by hand, not built.
- `tools/build_app.py` — rebuilds `site/index.html` and `site/page.js` from the page's source and stamps a new build.
- `tools/landing_sync.py` — the agent's side: `collect` brings the phone's taps in, `publish` sends an edition out
  (to the `editions` branch, or the relay as a fallback).
- `tools/merge_sync.py` — the workflow's side: refreshes the sealed copy. It never sees the key.
- `.github/workflows/site.yml` — publishes the site on every push, and every half hour refreshes the sealed copy.
- `tools/test_ring.js`, `tools/test_ring_rule.py`, `tools/test_health.py` (with `tools/mock_ring.js`) — checks for the
  Health page: the ring's messages, the agent's rule for ring taps, and the page itself in a browser with a pretend ring.
- `tools/test_page.py` — checks the main page in a browser, as the app and as inside Claude: what it says when the
  newest edition isn't today's, and that Check in always has a Health card.

## Health: the smart ring

`health.html` talks to a COLMI smart ring (the R02 family and the rings that use the same QRing app) straight from
Chrome over Bluetooth, with no app of the ring maker's. Open it from the Health card in Check in, or long-press the
app's icon and pick Health. Web Bluetooth works in Chrome on Android (the installed app or a tab), not in Samsung
Internet or Firefox, and not inside Claude's artifact frame, which is why this page lives only here.

- It shows the heart rate live (the ring measures again every few seconds while the page is open; a live session
  pauses itself after 15 minutes to spare the ring's battery), reads the ring's own heart-rate log and steps for the
  last three days each time it connects (a week on request), checks blood oxygen on demand, and can turn on or change
  how often the ring logs heart rate by itself.
- The ring keeps whatever clock it is given and has no time zones. Like Gadgetbridge and the ring maker's own app,
  the page gives it the phone's local time, so the ring's days are the phone's days.
- The phone keeps 30 days in its own storage (`tl.ring`). Each day's numbers go to the private page as one whole
  document, `ring/<date>`, sealed like every other tap: the heart-rate log, resting heart rate (the lowest half hour of
  the log), low, high and average, steps, distance, and any live or blood oxygen readings. Today's goes at most every
  two hours; a finished day goes once. Editions don't carry these back to the phone, which has its own copy.
  `landing_sync.py` takes in `ring/<date>` only as a whole day with known fields and sensible numbers.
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
- Reconnecting by itself: Chrome lets a page find a ring it already knows only with two settings in
  `chrome://flags` turned on, **Use the new permissions backend for Web Bluetooth** (if it is listed) and
  **Experimental Web Platform features**. With them on, the page connects with no chooser and reconnects whenever
  the ring comes back in range while the page is open; without them it is Connect plus one tap. The Ring section
  says which.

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

## Starting over with a new key

Generate 32 random bytes (base64url), store them in the private page's settings, and change `SYNC_TOPIC` and
`SYNC_FP` in the workflow: the fingerprint is the first 8 hex digits of the key's SHA-256, and the topic is `tl`
followed by the first 22 hex digits of the SHA-256 of `topic:` plus the key text. Link the devices again. Old
messages become unreadable.

## If GitHub emails that the scheduled workflow was disabled

It does that after 60 quiet days. Open the Actions tab and enable it again.
