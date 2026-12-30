/* The Landing — Health.

   This page talks to a COLMI smart ring over Bluetooth, straight from Chrome, with no app of the ring maker's.
   It shows the heart rate live, reads the ring's own logs (heart rate through the day, steps, distance and calories
   by the quarter hour, sleep, and the blood oxygen, heart rate variability, stress and skin temperature it measures
   by itself), keeps 30 days of them on this phone, and sends each day's numbers to Claude as a sealed tap, the same
   way every other tap on The Landing travels (app.js). If this phone isn't linked to The Landing, the numbers stay
   here. It also compares last night with this ring's usual and says when something is worth a look.

   It opens only on a device linked to The Landing (the owner's own phone and computer): anywhere else it shows a
   short notice and never touches Bluetooth. In the app it opens over the main page, in a frame that stays alive when
   it's closed (page.js), so the ring stays connected while the app is open: Chrome forgets a ring whenever the page
   that picked it closes. Where Chrome allows it (two of its experimental settings on), it also finds a ring it already
   knows by itself and reconnects whenever the ring comes back in range.

   The ring's language is in ring.js. Nothing personal is written in this file: what it learns stays on the phone,
   under "tl.ring", until it is sealed and sent. */
(() => {
  'use strict';
  const R = window.Ring;
  const $ = id => document.getElementById(id);
  const LS = 'tl.';
  const KEEP_DAYS = 30;
  const RING_DAYS = 7;             // how many days of its own logs the ring keeps, today included
  const LIVE_LIMIT = 15 * 60000;   // a live session pauses itself after this long, to spare the ring's battery
  const QUIET = 6000;              // no word from the ring this long while live: its reading ended, start another
  const TEST = window.__LANDING_TEST__ || {};
  const O2_TRY = TEST.o2Try || 40000;   // blood oxygen: how long one way of asking gets (the ring warms up for about 25 s)
  const SEND_EVERY = 2 * 3600e3;   // today's numbers go to Claude at most this often (finished days go once)
  /* Numbers The Landing's morning run takes only once its tool knows them: the run says so in meta/config.ringFields,
     which reaches this phone with each edition. Until then they stay on this phone. */
  const LATER_FIELDS = ['sleep', 'hrv', 'stress', 'temp'];
  /* Two details inside the night came later still: how long falling asleep took, and when the ring itself said sleep
     began. They go only once ringFields names this too. A tool that doesn't know a field turns the whole day away, so
     sending them early would cost the heart rate, the steps and the night itself. */
  const NIGHT_EXTRA = 'fall';
  const USUAL_NIGHTS = 5;          // nights of history before the page compares a night with this ring's usual
  const SVG = 'http://www.w3.org/2000/svg';
  /* Opened over The Landing's own page (page.js), not as a page of its own. */
  const EMBED = (() => { try { return window.parent !== window && !!window.parent.LandingHealthLayer; } catch (e) { return false; } })();

  /* ---------- small helpers ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(LS + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const dateOf = s => { const a = s.split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]); };
  const addDays = (s, n) => { const d = dateOf(s); d.setDate(d.getDate() + n); return ymd(d); };
  const todayS = () => ymd(new Date());
  const minuteOf = d => d.getHours() * 60 + d.getMinutes();
  const clockText = min => { const h = Math.floor(min / 60) % 24, m = Math.round(min % 60); return (h % 12 || 12) + ':' + pad(m) + (h < 12 ? ' AM' : ' PM'); };
  const hourText = h => ((h % 12) || 12) + (h % 24 < 12 ? ' AM' : ' PM');
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayName = s => { const t = todayS(); if (s === t) return 'Today'; if (s === addDays(t, -1)) return 'Yesterday'; const d = dateOf(s); return WD[d.getDay()] + ' ' + MO[d.getMonth()] + ' ' + d.getDate(); };
  const whenText = ms => { if (!ms) return ''; const d = new Date(ms), s = ymd(d); const t = clockText(minuteOf(d)); return s === todayS() ? 'today at ' + t : s === addDays(todayS(), -1) ? 'yesterday at ' + t : dayName(s) + ' at ' + t; };
  const comma = n => Math.round(n).toLocaleString('en-US');
  const whole = t => t.replace(/(\d|\bh) (?=(?:h|m|AM|PM|minutes)\b|\d+ m\b)/g, '$1\u00a0');      // in a sentence, "1 h 40 m" and "10:30 PM" stay on one line
  const durText = min => { const m = Math.round(min); return m < 60 ? m + ' m' : Math.floor(m / 60) + ' h ' + pad(m % 60) + ' m'; };
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const toMiles = m => m / 1609.344;
  const toF = c => c * 9 / 5 + 32;
  const median = a => { const v = a.slice().sort((x, y) => x - y); const n = v.length; return n ? (n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2) : null; };
  const sum = a => a.reduce((x, y) => x + (y || 0), 0);
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  /* a heart rate the page believes: the ring's sensor can glitch, and a glitch must not stand in for a reading */
  const plausible = v => v >= 25 && v <= 230;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sv = (tag, attrs) => { const e = document.createElementNS(SVG, tag); Object.keys(attrs || {}).forEach(k => e.setAttribute(k, attrs[k])); return e; };
  /* small drawings, in the line of the main page's own (page.js, ICO), 24 by 24 */
  const ICO = {
    heart: '<path d="M12 19.5s-7-4.3-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.3-7 9.6-7 9.6z"/>',
    pulse: '<path d="M3.5 12.5h4l2-5.5 4 11 2-5.5h5"/>',
    moon: '<path d="M18.5 14.8A7.2 7.2 0 0 1 9.2 5.5a7.3 7.3 0 1 0 9.3 9.3z"/>',
    steps: '<path d="M8 4c1.7 0 2.6 1.8 2.6 4 0 1.6-.5 2.6-.6 4H6.5C6.5 10.6 5.4 9.5 5.4 7.5 5.4 5.5 6.4 4 8 4zM6.6 14.5H10v1.2a1.7 1.7 0 0 1-3.4 0z"/><path d="M16 7.5c1.6 0 2.6 1.5 2.6 3.5 0 2-1.1 3.1-1.1 4.5H14c-.1-1.4-.6-2.4-.6-4 0-2.2.9-4 2.6-4zM14 18h3.4v1a1.7 1.7 0 0 1-3.4 0z"/>',
    flame: '<path d="M12.3 3.5c.4 3.2 4.7 4.7 4.7 9.8a5 5 0 0 1-10 0c0-2 .9-3.2 2-4.1.1 1.5.7 2.4 1.5 2.6-.3-3 .3-6.2 1.8-8.3z"/>',
    drop: '<path d="M12 3.8s6 6.2 6 10.3a6 6 0 0 1-12 0C6 10 12 3.8 12 3.8z"/>',
    wave: '<path d="M3 12c1.5-5.5 3-5.5 4.5 0s3 5.5 4.5 0 3-5.5 4.5 0 3 5.5 4.5 0"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    gauge: '<path d="M5.3 17.5a8.2 8.2 0 1 1 13.4 0"/><path d="M12 13.5l3.4-4.3"/><circle cx="12" cy="13.7" r="1"/>',
    therm: '<path d="M14.3 13.6V6a2.3 2.3 0 0 0-4.6 0v7.6a4.1 4.1 0 1 0 4.6 0z"/><path d="M12 9.5v7"/>',
    batt: '<rect x="3" y="7.5" width="15.5" height="9" rx="2.3"/><path d="M21 10.8v2.4M6.3 10.5v3M9.5 10.5v3"/>',
    bolt: '<path d="M13 3.5L5.5 13.5H11l-1 7 7.5-10H12z"/>'
  };
  const icon = (name, cls) => { const e = sv('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }); if (cls) e.setAttribute('class', cls); e.innerHTML = ICO[name]; return e; };
  const tile = (name, hue) => { const e = el('span', 'ico ' + hue); e.setAttribute('aria-hidden', 'true'); e.appendChild(icon(name)); return e; };
  /* The harbor at the top follows the hour and the season as the main page's does (page.js, renderMast), by the same
     clock (Eastern), so the sky doesn't change when Health opens over it. */
  const fHarbor = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  function harbor() {
    const at = {}; fHarbor.formatToParts(new Date()).forEach(p => { at[p.type] = Number(p.value); });
    const c = (at.hour % 24) + at.minute / 60, mo = at.month, root = document.documentElement;
    const tod = c < 5 || c >= 20 ? 'night' : c < 11 ? 'morning' : c < 16.5 ? 'day' : 'evening';
    const season = mo === 12 || mo <= 2 ? 'winter' : mo <= 5 ? 'spring' : mo <= 8 ? 'summer' : 'fall';
    if (root.dataset.tod === tod && root.dataset.season === season) return;
    root.dataset.tod = tod; root.dataset.season = season;
    const meta = document.querySelector('meta[name="theme-color"]'), sky = getComputedStyle(root).getPropertyValue('--sky-a').trim();
    if (meta && sky) meta.setAttribute('content', sky);
  }
  harbor();
  let toastT = 0;
  function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

  /* ---------- what this phone keeps ---------- */
  function load() {
    const h = store.get('ring', null);
    const out = h && typeof h === 'object' && h.v === 1 && h.days && typeof h.days === 'object' ? h : { v: 1, days: {} };
    out.device = out.device && typeof out.device === 'object' ? out.device : {};
    out.sent = out.sent && typeof out.sent === 'object' ? out.sent : {};
    /* the days that are over and came in whole: true, or 1 while something was missing the one time they were asked for */
    out.full = out.full && typeof out.full === 'object' ? out.full : {};
    out.prefs = Object.assign({ autoLive: true }, out.prefs && typeof out.prefs === 'object' ? out.prefs : {});
    if (typeof out.prefs.nick !== 'string') delete out.prefs.nick;
    /* whether Chrome kept the ring: when it was last picked while Chrome could look rings up again (getDevices), and
       how often Chrome had lost it by the next opening anyway */
    out.keep = out.keep && typeof out.keep === 'object' ? out.keep : {};
    return out;
  }
  const H = load();
  /* what the page calls the ring: the name the owner gave it, else the name it gives itself */
  const ringLabel = () => H.prefs.nick || H.device.name || 'your ring';
  let saveT = 0;
  function save(now) {
    clearTimeout(saveT);
    const go = () => {
      const cut = addDays(todayS(), -(KEEP_DAYS - 1));
      Object.keys(H.days).forEach(k => { if (k < cut) delete H.days[k]; });
      Object.keys(H.sent).forEach(k => { if (k < cut) delete H.sent[k]; });
      Object.keys(H.full).forEach(k => { if (k < cut) delete H.full[k]; });
      /* a short summary of every day kept, and what is worth a look about last night, for The Landing's own Health
         card (its week, and his usual from the weeks before) */
      for (const k of Object.keys(H.days)) {
        const m = summary(k);
        H.days[k].sum = { rest: m.rest, low: m.low, high: m.high, steps: m.steps, meters: Math.round(m.meters) };
        if (m.sleep) Object.assign(H.days[k].sum, { slept: m.sleep.actual, sleepStart: m.sleep.fellAt, sleepEnd: m.sleep.end, awake: m.sleep.awake, deep: m.sleep.deepA, rem: m.sleep.remA, fall: m.sleep.fall });
        if (m.o2) H.days[k].sum.o2 = m.o2.avg;
        if (m.kcal) H.days[k].sum.kcal = m.kcal;
        if (m.hrv) H.days[k].sum.hrv = m.hrv.avg;
        if (m.stress) H.days[k].sum.stress = m.stress.avg;
        if (m.temp) H.days[k].sum.temp = m.temp.avg;
      }
      const look = lookFor(todayS());
      H.look = look.items.length ? look : null;
      if (!store.set('ring', H)) say('This phone is out of room to keep the ring\'s history.', true);
      else if (EMBED) { try { window.parent.postMessage({ type: 'landing-health-saved' }, location.origin); } catch (e) { /* the page went away */ } }
    };
    if (now) go(); else saveT = setTimeout(go, 1500);
  }
  const rec = s => H.days[s] || (H.days[s] = {});

  /* One day, boiled down. Resting heart rate is the lowest half hour the ring logged (usually asleep). */
  function summary(s) {
    const r = H.days[s] || {};
    const log = r.hr && Array.isArray(r.hr.v) ? r.hr.v : [];
    const range = (r.hr && r.hr.range) || 5;
    const pts = [];
    log.forEach((v, i) => { if (plausible(v)) pts.push([i * range, v]); });
    const spot = (r.spot || []).filter(p => plausible(p[1]));
    const all = pts.map(p => p[1]).concat(spot.map(p => p[1]));
    /* Resting: the lowest half hour of readings, however often the ring logs. Its own setting decides that (every 5
       minutes up to every half hour, or longer), so the usual gap between readings is the step: every 5 minutes, six
       readings in a row make a half hour; every half hour, each reading is one. Readings with a gap between them
       aren't one half hour. A day needs three readings before it has a resting heart rate. */
    const gaps = [];
    for (let i = 1; i < pts.length; i++) gaps.push(pts[i][0] - pts[i - 1][0]);
    const step = gaps.length ? median(gaps) : 30;
    const w = Math.max(1, Math.round(30 / step));
    let rest = null;
    for (let i = 0; pts.length >= 3 && i + w <= pts.length; i++) {
      if (pts[i + w - 1][0] - pts[i][0] > (w - 1) * step) continue;
      let t = 0;
      for (let j = i; j < i + w; j++) t += pts[j][1];
      if (rest === null || t / w < rest) rest = t / w;
    }
    const tot = s === todayS() && r.tot && ymd(new Date(r.tot.at)) === s ? r.tot : null;
    const steps = Math.max(Array.isArray(r.steps) ? sum(r.steps) : 0, tot ? tot.steps : 0);
    const meters = Math.max(Array.isArray(r.meters) ? sum(r.meters) : 0, tot ? tot.meters : 0);
    const kcal = Math.max(Array.isArray(r.kcal) ? sum(r.kcal) : 0, tot ? tot.kcal : 0);
    const sleep = nightOf(s), o2 = oxygenOf(r);
    /* the night: from midnight to waking (7 AM when the ring scored no sleep) */
    const wake = sleep ? Math.max(60, sleep.end) : 420;
    const hrvAll = halfHours(r.hrv, 5, 250, 0, 1440), hrvNight = halfHours(r.hrv, 5, 250, 0, wake);
    const temps = (Array.isArray(r.temp) ? r.temp : []).filter(q => q[1] >= 25 && q[1] <= 42 && q[0] * 30 < wake).map(q => q[1]);
    return {
      pts: pts, spot: spot, every: Math.max(range, gaps.length ? Math.round(step) : 0), n: all.length,
      rest: rest === null ? null : Math.round(rest),
      low: all.length ? Math.min.apply(null, all) : null, high: all.length ? Math.max.apply(null, all) : null,
      avg: all.length ? Math.round(sum(all) / all.length) : null,
      steps: steps, meters: meters, kcal: Math.round(kcal), sleep: sleep, o2: o2,
      hrv: hrvNight ? Object.assign({ night: true }, hrvNight) : hrvAll,
      stress: halfHours(r.stress, 1, 100, 0, 1440),
      temp: temps.length ? { avg: Math.round(sum(temps) / temps.length * 10) / 10, n: temps.length, low: Math.min.apply(null, temps), high: Math.max.apply(null, temps) } : null,
      any: all.length > 0 || steps > 0 || !!sleep || !!o2 || !!hrvAll || !!(r.stress && r.stress.some(v => v > 0)) || temps.length > 0
    };
  }
  /* readings taken every half hour (HRV, stress): the ones that make sense, between two times of day, in minutes */
  function halfHours(a, lo, hi, from, to) {
    const v = [];
    (Array.isArray(a) ? a : []).forEach((x, i) => { if (x >= lo && x <= hi && i * 30 >= from && i * 30 < to) v.push(x); });
    return v.length ? { avg: Math.round(sum(v) / v.length), n: v.length, low: Math.min.apply(null, v), high: Math.max.apply(null, v) } : null;
  }

  /* ---------- this ring's usual, and what is worth a look ----------
     A night is compared with the middle of the fourteen nights before it, once there are at least five. Warmer skin,
     a higher resting heart rate and a lower HRV, together, often come a day or two before a cold; one of them alone is
     usually a short night, a late meal or a drink. Blood oxygen under 90% for an hour or more is named whatever the
     usual. None of it is a diagnosis, and the page says so. */
  function usual(s, pick) {
    const v = [];
    for (let i = 1; i <= 14; i++) { const k = addDays(s, -i); if (!H.days[k]) continue; const x = pick(summary(k)); if (x != null) v.push(x); }
    return v.length >= USUAL_NIGHTS ? { mid: median(v), n: v.length } : { mid: null, n: v.length };
  }
  function signals(s) {
    const m = summary(s);
    const out = { off: [], learning: 0, warn: '' };
    const T = usual(s, x => (x.temp ? x.temp.avg : null)), RH = usual(s, x => x.rest), HV = usual(s, x => (x.hrv && x.hrv.night ? x.hrv.avg : null));
    out.learning = Math.max(T.n, RH.n, HV.n);
    if (m.temp && T.mid != null && m.temp.avg - T.mid >= 0.5) out.off.push({ k: 'temp', text: 'Your skin ran ' + (toF(m.temp.avg) - toF(T.mid)).toFixed(1) + ' °F warmer than your usual overnight' });
    if (m.rest != null && RH.mid != null && m.rest - RH.mid >= 5) out.off.push({ k: 'rest', text: 'Your resting heart rate was ' + Math.round(m.rest - RH.mid) + ' beats above your usual' });
    if (m.hrv && m.hrv.night && HV.mid && (HV.mid - m.hrv.avg) / HV.mid >= 0.2) out.off.push({ k: 'hrv', text: 'Your HRV was ' + Math.round((HV.mid - m.hrv.avg) / HV.mid * 100) + '% below your usual' });
    const low = (Array.isArray(H.days[s] && H.days[s].o2h) ? H.days[s].o2h : []).filter(h => h[1] < 90 && h[0] < 9).length;
    if (low >= 1) out.warn = 'Blood oxygen dipped under 90% in ' + (low === 1 ? 'one hour' : low + ' hours') + ' last night';
    return out;
  }
  /* The night that ended on this day, from the ring: when it began and ended (minutes from this day's midnight, so
     an evening start is negative) and its stages in order, cut off at the end the ring gave. */
  function sleepOf(r) {
    const n = r && r.sleep;
    if (!n || !Array.isArray(n.st) || !(n.end > n.start)) return null;
    const out = { start: n.start, end: n.end, parts: [], deep: 0, light: 0, rem: 0, awake: 0, asleep: 0 };
    let at = n.start;
    n.st.forEach(p => {
      const kind = p[0] === R.STAGE.DEEP ? 'deep' : p[0] === R.STAGE.LIGHT ? 'light' : p[0] === R.STAGE.REM ? 'rem' : p[0] === R.STAGE.AWAKE ? 'awake' : '';
      const len = Math.max(0, Math.min(p[1], n.end - at));
      if (kind && len > 0) { out.parts.push([kind, at, len]); out[kind] += len; }
      at += p[1];
    });
    out.asleep = out.deep + out.light + out.rem;
    return out.asleep > 0 ? out : null;
  }
  /* The ring's night, corrected for what a ring misses (since December 19, 2026, when a watch worn the same night
     showed the difference). A ring reads lying still as sleep, so it starts the night early and never sees how long
     falling asleep took. Heart rate shows it: it keeps falling until sleep really starts. So the night is counted from
     the first of two readings in a row within 10 beats of the night's lowest half hour (looked for in the first two
     hours), and the ring's sleep before that counts as falling asleep (fall, in minutes), taken from its light sleep
     first. That needs the ring's log every 10 minutes or more often; with a sparser log fall is null (unknown) and
     nothing is moved.
     fellAt: when sleep began (minutes from this day's midnight), actual: minutes asleep, deepA and remA: the same
     after the move. start, asleep, deep and rem stay the ring's own, for its timeline. */
  const FALL_NEAR = 10, FALL_MOST = 120;
  function nightOf(s) {
    const m = sleepOf(H.days[s]);
    if (!m) return null;
    const out = Object.assign({}, m, { fall: null, fellAt: m.start, actual: m.asleep, deepA: m.deep, remA: m.rem });
    const pts = [];
    [[addDays(s, -1), -1440], [s, 0]].forEach(([d, off]) => {
      const r = H.days[d], v = r && r.hr && Array.isArray(r.hr.v) ? r.hr.v : [], range = (r && r.hr && r.hr.range) || 5;
      v.forEach((x, i) => { const t = off + i * range; if (plausible(x) && t >= m.start - 30 && t <= m.end) pts.push([t, x]); });
    });
    pts.sort((a, b) => a[0] - b[0]);
    const gaps = [];
    for (let i = 1; i < pts.length; i++) gaps.push(pts[i][0] - pts[i - 1][0]);
    if (pts.length < 6 || median(gaps) > 10) return out;
    const step = median(gaps), w = Math.max(1, Math.round(30 / step));
    let low = null;
    for (let i = 0; i + w <= pts.length; i++) { let t = 0; for (let j = i; j < i + w; j++) t += pts[j][1]; if (low === null || t / w < low) low = t / w; }
    const near = pts.filter(p => p[0] >= m.start && p[0] <= m.start + FALL_MOST);
    let fall = null;
    for (let i = 0; i + 1 < near.length; i++) {
      if (near[i][1] <= low + FALL_NEAR && near[i + 1][1] <= low + FALL_NEAR) { fall = near[i][0] - m.start; break; }
    }
    if (fall === null) return out;   // never settled in the first two hours: can't tell
    fall = Math.max(0, Math.min(fall, m.asleep - 60));
    let left = fall;
    const take = k => { const n = Math.min(left, out[k]); left -= n; return out[k] - n; };
    const light = take('light'), remA = take('rem'), deepA = take('deep');
    return Object.assign(out, { fall: fall, fellAt: m.start + fall, actual: m.asleep - fall, deepA: deepA, remA: remA, lightA: light });
  }
  /* Blood oxygen for a day: the ring's own hourly checks (lowest and highest each hour) and any taken here. */
  function oxygenOf(r) {
    const v = [];
    (Array.isArray(r && r.o2h) ? r.o2h : []).forEach(h => { if (h[1] >= 70 && h[2] <= 100) v.push(h[1], h[2]); });
    (Array.isArray(r && r.spo2) ? r.spo2 : []).forEach(p => { if (p[1] >= 70 && p[1] <= 100) v.push(p[1]); });
    if (!v.length) return null;
    return { low: Math.min.apply(null, v), high: Math.max.apply(null, v), avg: Math.round(sum(v) / v.length), n: v.length };
  }

  /* ---------- the page's state ---------- */
  const S = {
    state: 'off',          // off, connecting, ready, unsupported
    sel: todayS(), pinned: false,
    battery: null,         // { level, charging, at }
    hrSet: null,           // { enabled, minutes }
    o2Set: null,           // { enabled }: whether the ring measures blood oxygen by itself (false: it didn't answer)
    hrvSet: null, stressSet: null, tempSet: null,     // the same for HRV, stress and skin temperature
    ringFields: [],        // which of LATER_FIELDS and NIGHT_EXTRA The Landing's morning run takes (meta/config.ringFields)
    kept: null,            // at this opening, Chrome had the ring ('yes'), didn't ('no'), or can't look rings up ('off')
    lookedUp: null,        // how many rings Chrome said it remembers for this app at opening
    viaList: false,        // the remembered ring couldn't be reached: Connect opens Chrome's list (which looks for it)
    /* Health is closed over The Landing's page (its frame stays, out of sight); it starts that way when The Landing
       opens it hidden to read the ring quietly */
    away: (() => { try { return EMBED && typeof window.parent.LandingHealthLayer.shown === 'function' && !window.parent.LandingHealthLayer.shown(); } catch (e) { return false; } })(),
    quiet: false,          // a quiet read is looking for the ring
    services: [],
    checks: {},            // name -> true / false / undefined
    syncing: false, lastSync: 0,
    stressPast: [],        // what the ring said when asked for an earlier day's stress, for the details
    claude: '',            // linked, unlinked
    locked: false,         // this device isn't linked to The Landing
    autoFails: 0,          // connections tried by the page itself that failed in a row
    missed: false,         // the last chooser closed with no ring picked
    log: [], big: []       // the last messages, and those of the large-data channel, for "Copy the details"
  };
  const L = { on: false, since: 0, heard: 0, value: 0, valueAt: 0, err: 0, trace: [], acc: null, timer: 0 };
  let sayT = 0;
  function say(text, bad) { const e = $('say'); e.textContent = text || ''; e.classList.toggle('bad', !!bad); clearTimeout(sayT); if (text && !bad) sayT = setTimeout(() => { if (e.textContent === text) e.textContent = ''; }, 12000); }
  function note(dir, p) {
    traceO2(dir, p);
    S.log.push((dir === 'in' ? 'in  ' : 'out ') + R.hex(p));
    if (S.log.length > 40) S.log.splice(0, S.log.length - 40);
  }
  /* kept apart, because a few days of logs on the other channel would push these out of the list */
  function noteBig(line) { S.big.push(line); if (S.big.length > 16) S.big.splice(0, S.big.length - 16); }

  /* ---------- Bluetooth ---------- */
  const B = { dev: null, picked: false, server: null, tx: null, rx: null, ready: false, wq: Promise.resolve(), cq: Promise.resolve(), waiters: [], big: null, bq: Promise.resolve(), bigWait: null };
  /* out of sight: the phone's screen is off, the app is in the background, or Health is closed over The Landing */
  const away = () => document.hidden || S.away;
  const hasBt = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
  function explain(e) {
    const n = e && e.name;
    if (n === 'SecurityError' || n === 'NotAllowedError') return 'Chrome needs your OK to use Bluetooth here. Tap Connect again and allow it.';
    if (n === 'NotSupportedError') return 'This ring doesn\'t offer what the page needs.';
    if (n === 'NetworkError' || (e && /timeout|time/i.test(e.message || ''))) return 'Couldn\'t reach the ring. Keep it close, on your finger or its charger, and make sure no other app (like QRing) is connected to it.';
    return 'Something went wrong talking to the ring' + (e && e.message ? ': ' + e.message : '.');
  }
  function timeout(promise, ms, what) { return Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(what + ' timeout')), ms))]); }

  async function pick(everything) {
    if (S.locked) return;
    if (!hasBt()) { noBluetooth(); return; }
    stopWatching();
    try { if (navigator.bluetooth.getAvailability && !(await navigator.bluetooth.getAvailability())) { say('Bluetooth is off on this phone. Turn it on and tap Connect again.', true); return; } } catch (e) { /* ask anyway */ }
    const optionalServices = [R.SERVICE].concat(R.OTHER_SERVICES.map(s => s[1]));
    const opts = everything ? { acceptAllDevices: true, optionalServices: optionalServices }
      : { filters: [{ services: [R.SERVICE] }, { namePrefix: 'R0' }, { namePrefix: 'R1' }, { namePrefix: 'COLMI' }, { namePrefix: 'Colmi' }, { namePrefix: 'QRing' }, { namePrefix: 'Ring' }, { namePrefix: 'RING' }], optionalServices: optionalServices };
    let dev = null;
    try { dev = await navigator.bluetooth.requestDevice(opts); }
    catch (e) {
      /* Chrome says the same whether the list was empty or closed without a pick. A ring the phone has paired in its
         own Bluetooth settings (the QRing app does that) stays connected to the phone and never shows up here, and
         a new ring stays asleep until it has been on its charger, so the steps under Before you connect come back. */
      if (e && e.name === 'NotFoundError') {
        S.missed = true; renderPrep();
        say('No ring picked. If yours wasn\'t in the list, try the steps under Before you connect, then tap Connect again.');
      }
      else say(explain(e), true);
      return;
    }
    adopt(dev); B.picked = true; S.viaList = false;
    if (canLookUp()) { H.keep.at = Date.now(); S.kept = S.kept === 'yes' ? 'yes' : 'picked'; save(); }
    await connect();
  }
  function adopt(dev) {
    if (B.dev && B.dev !== dev) { try { B.dev.removeEventListener('gattserverdisconnected', gone); } catch (e) { /* old ring */ } }
    B.dev = dev;
    dev.addEventListener('gattserverdisconnected', gone);
    if (H.device.id !== dev.id) { H.device = { id: dev.id, name: dev.name || '' }; H.full = {}; S.checks = {}; }
    H.device.name = dev.name || H.device.name || '';
    save();
  }
  /* A ring this phone has met before can be reached without the chooser, where Chrome allows it: it keeps rings from
     one opening to the next, and looks them up again (getDevices) and watches for them (watchAdvertisements), only
     with its test setting "Use the new permissions backend for Web Bluetooth" Enabled; its Default is off. Experimental
     Web Platform features alone gives the lookups but keeps nothing. */
  const canLookUp = () => hasBt() && typeof navigator.bluetooth.getDevices === 'function';
  async function remembered() {
    if (!canLookUp() || !(H.device.id || H.device.name)) return null;
    let list = [];
    try { list = await navigator.bluetooth.getDevices(); } catch (e) { return null; }
    S.lookedUp = list.length;
    /* by its id; and if Chrome gave it a new one, by its name, as long as Chrome knows just one ring of that name */
    const same = list.filter(d => H.device.name && d.name === H.device.name);
    return list.find(d => d.id === H.device.id) || (same.length === 1 ? same[0] : null);
  }

  /* Waiting for a ring this phone already knows to come into range, then connecting, with no chooser. Chrome offers
     this (watchAdvertisements) only with its experimental web features on; without it the page tries once. */
  let watchCtl = null;
  function stopWatching() { const c = watchCtl; watchCtl = null; if (c) { try { c.abort(); } catch (e) { /* already stopped */ } } }
  function watchFor(dev, ms) {
    return new Promise(resolve => {
      if (!dev || typeof dev.watchAdvertisements !== 'function') { resolve('unsupported'); return; }
      stopWatching();
      const ctl = new AbortController(); watchCtl = ctl;
      let over = false, t = 0;
      const seen = () => finish('seen');
      const finish = v => { if (over) return; over = true; clearTimeout(t); dev.removeEventListener('advertisementreceived', seen); if (watchCtl === ctl) stopWatching(); resolve(v); };
      dev.addEventListener('advertisementreceived', seen);
      ctl.signal.addEventListener('abort', () => finish('stopped'));
      if (ms) t = setTimeout(() => finish('quiet'), ms);
      Promise.resolve().then(() => dev.watchAdvertisements({ signal: ctl.signal })).catch(() => finish('unsupported'));
    });
  }
  async function comeBack(first) {
    if (S.locked || !B.dev || B.ready || S.state === 'connecting' || away()) return;
    if (first) say('Looking for your ring…');
    const r = await watchFor(B.dev, first ? 12000 : 0);
    if (r === 'seen' || r === 'unsupported') { if (!B.ready && S.state !== 'connecting' && !away()) connect(true); return; }
    if (r === 'quiet') { say('Your ring isn\'t in range right now. It connects by itself when it is, while this page is open.'); renderTop(); comeBack(false); }
  }
  const canWatch = () => !!(B.dev && typeof B.dev.watchAdvertisements === 'function');
  /* Out of sight over The Landing's page, Health still reads the ring once as the app opens or comes back to the
     front, so The Landing's Health card has this morning's numbers before Health is opened: no live reading, no
     chooser, and no trying again until Health is opened. */
  function quietly() {
    if (S.locked || !B.dev || document.hidden || !S.away || S.quiet) return;
    if (B.ready) { if (!S.syncing && Date.now() - S.lastSync > 10 * 60000) sync(2, true); return; }
    if (S.state !== 'off') return;
    S.quiet = true;
    /* heard, or no way to listen: connect. Not heard in 20 seconds: one try anyway, in case Chrome doesn't pass on what
       a ring says to a page out of sight */
    (canWatch() ? watchFor(B.dev, 20000) : Promise.resolve('unsupported')).then(r => {
      S.quiet = false;
      if (r !== 'stopped' && B.dev && !B.ready && S.state === 'off' && S.away && !document.hidden) connect(true);
    });
  }

  async function connect(auto) {
    if (!B.dev || S.state === 'connecting') return;
    S.state = 'connecting'; render();
    try {
      B.server = await timeout(B.dev.gatt.connect(), 15000, 'connect');
      S.checks.found = true;
      const found = [];
      let svc = null;
      try { svc = await B.server.getPrimaryService(R.SERVICE); found.push('COLMI channel'); } catch (e) { /* not this kind of ring */ }
      for (const pair of R.OTHER_SERVICES) { try { await B.server.getPrimaryService(pair[1]); found.push(pair[0]); } catch (e) { /* not offered */ } }
      S.services = found;
      S.checks.channel = !!svc;
      if (!svc) { S.state = 'unsupported'; render(); say('Connected, but this ring doesn\'t speak the COLMI language the page knows. Tap "Copy the details for Claude" below and paste them to Claude.', true); return; }
      B.tx = await svc.getCharacteristic(R.WRITE);
      B.rx = await svc.getCharacteristic(R.NOTIFY);
      B.rx.addEventListener('characteristicvaluechanged', heard);
      await B.rx.startNotifications();
      await openBig();
      B.ready = true; S.state = 'ready'; S.autoFails = 0; S.missed = false; render();
      await details();
      await firstWords();
      await sync(3);
      if (H.prefs.autoLive && !away()) liveStart();
    } catch (e) {
      B.ready = false; S.state = 'off'; render();
      try { if (B.dev.gatt.connected) B.dev.gatt.disconnect(); } catch (err) { /* already gone */ }
      if (!canWatch() && B.dev && !B.picked) S.viaList = true;      // Chrome can't look for it here: Connect opens its list next
      if (auto && canWatch() && ++S.autoFails < 3) { say('Couldn\'t reach your ring just now. Trying again when it\'s in range…'); setTimeout(() => comeBack(false), 3000); }
      else if (auto) say(S.viaList ? 'Chrome remembers your ring but couldn\'t reach it. Put it on, then tap Connect your ring and pick it in the list.' : 'Couldn\'t find your ring nearby. Put it on, then tap Connect your ring.');
      else say(explain(e), true);
    }
  }
  function gone() {
    const was = B.ready;
    B.ready = false; S.state = 'off';
    if (L.on) { L.on = false; clearInterval(L.timer); keepMinute(); }
    if (O.done) O.done();                       // a blood oxygen reading under way ends with what it has
    B.waiters.splice(0).forEach(w => { clearTimeout(w.timer); w.done(w.partial ? w.partial() : null); });
    if (B.bigWait) B.bigWait.cancel();
    render();
    if (!was || away()) return;
    if (canWatch()) { say('The ring dropped the connection. It reconnects by itself when it\'s back in range.'); setTimeout(() => comeBack(false), 1000); }
    else { say('The ring dropped the connection. Trying again…'); setTimeout(() => { if (!B.ready && B.dev && !away()) connect(true); }, 2000); }
  }
  async function details() {
    try {
      const di = await B.server.getPrimaryService('device_information');
      const txt = async c => { try { return new TextDecoder().decode(await (await di.getCharacteristic(c)).readValue()).replace(/\0+$/, '').trim(); } catch (e) { return ''; } };
      H.device.fw = await txt('firmware_revision_string') || H.device.fw || '';
      H.device.hw = await txt('hardware_revision_string') || H.device.hw || '';
      save();
    } catch (e) { /* no device information */ }
  }

  /* Every message to the ring is one Bluetooth write, one at a time. */
  function write(p) {
    if (!B.tx) return Promise.reject(new Error('not connected'));
    note('out', p);
    const go = () => (B.tx.properties && B.tx.properties.writeWithoutResponse && B.tx.writeValueWithoutResponse ? B.tx.writeValueWithoutResponse(p)
      : B.tx.writeValueWithResponse ? B.tx.writeValueWithResponse(p) : B.tx.writeValue(p));
    const run = B.wq.then(go);
    B.wq = run.catch(() => {});
    return run;
  }
  /* Ask and wait for the answer. "feed" sees each message that starts with the same byte and returns the result
     once it is complete. Questions go one at a time, because two answers of the same kind can't be told apart.
     If the ring goes quiet, "partial" says what to keep (or null). */
  function ask(p, feed, ms, partial) {
    const run = B.cq.then(() => new Promise(resolve => {
      const w = { cmd: p[0], feed: feed, partial: partial, timer: 0 };
      const arm = () => { clearTimeout(w.timer); w.timer = setTimeout(() => { drop(w); resolve(partial ? partial() : null); }, ms || 3000); };
      w.done = v => { clearTimeout(w.timer); drop(w); resolve(v); };
      w.arm = arm;
      B.waiters.push(w); arm();
      write(p).catch(() => w.done(null));
    }));
    B.cq = run.catch(() => {});
    return run;
  }
  const drop = w => { const i = B.waiters.indexOf(w); if (i >= 0) B.waiters.splice(i, 1); };

  /* The large-data channel, for sleep and the blood oxygen the ring measures by itself. A ring without it still does
     everything else. */
  async function openBig() {
    B.big = null;
    try {
      const svc = await B.server.getPrimaryService(R.BIG.SERVICE);
      const tx = await svc.getCharacteristic(R.BIG.WRITE), rx = await svc.getCharacteristic(R.BIG.NOTIFY);
      rx.addEventListener('characteristicvaluechanged', heardBig);
      await rx.startNotifications();
      B.big = { tx: tx, rx: rx };
    } catch (e) { B.big = null; }
  }
  function heardBig(ev) {
    const dv = ev.target.value;
    const p = new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));
    /* only where an answer begins, and how long it will be */
    if (p[0] === 0xbc && p.length >= 6) noteBig('big in  ' + R.hex(p.subarray(0, 8)) + ' … (' + (6 + (p[2] | (p[3] << 8))) + ' bytes)');
    if (B.bigWait) B.bigWait.feed(p);
  }
  /* One request at a time; each answer is put together from its pieces. Most requests get one answer. For one that gets
     several, "last" says which answer ends it, and a short silence after an answer ends it too. Gives back the answers
     that came: none when the ring said nothing for a while. */
  function askBig(type, days, last) {
    if (!B.big) return Promise.resolve([]);
    const run = B.bq.then(() => new Promise(resolve => {
      const rd = R.bigReader(), came = [];
      let timer = 0;
      const done = () => { clearTimeout(timer); if (B.bigWait === w) B.bigWait = null; resolve(came); };
      const arm = () => { clearTimeout(timer); timer = setTimeout(done, came.length ? 2500 : 6000); };
      const w = { feed: chunk => {
        for (const p of rd.feed(chunk)) if (p[1] === type) { came.push(p); if (!last || last(p)) { done(); return; } }
        arm();
      }, cancel: done };
      B.bigWait = w; arm();
      const req = R.build.bigData(type, days);
      noteBig('big out ' + R.hex(req));
      const big = B.big;
      Promise.resolve().then(() => (big.tx.properties && big.tx.properties.write === false && big.tx.writeValueWithoutResponse ? big.tx.writeValueWithoutResponse(req)
        : big.tx.writeValueWithResponse ? big.tx.writeValueWithResponse(req) : big.tx.writeValue(req))).catch(done);
    }));
    B.bq = run.catch(() => {});
    return run;
  }

  function heard(ev) {
    const dv = ev.target.value;
    const p = new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));
    note('in', p);
    if (p.length < 16) return;
    const cmd = p[0] & 127;
    if (cmd === R.CMD.LIVE) { live(p); return; }
    if (cmd === R.CMD.NOTE) { told(p); return; }
    if (cmd === R.CMD.LIVE_STOP || cmd === R.CMD.PACKET_SIZE) return;
    const w = B.waiters.find(x => x.cmd === cmd);
    if (!w) return;
    if (p[0] & 128) { w.done(null); return; }        // the ring's way of saying no
    const out = w.feed(p);
    if (out != null) w.done(out); else w.arm();
  }

  /* What the ring says without being asked. */
  let againT = 0;
  function told(p) {
    const n = R.read.note(p);
    if (n.battery) { S.battery = Object.assign({ at: Date.now() }, n.battery); renderTop(); return; }
    if (n.kind === R.NOTE.ACTIVITY) {
      if (n.steps > 100000 || n.meters > 150000 || n.kcal > 10000) return;      // not a day's walking: misread, so ignore it
      rec(todayS()).tot = { steps: n.steps, meters: n.meters, kcal: n.kcal, at: Date.now() };
      save(); renderWeek();
      if (S.sel === todayS()) { if ($('stats').hidden) renderDay(); else renderStats(); }      // the day's first steps bring its tiles out
      return;
    }
    if ((n.kind === R.NOTE.NEW_HR || n.kind === R.NOTE.NEW_STEPS) && !L.on && Date.now() - S.lastSync > 10 * 60000) {
      clearTimeout(againT); againT = setTimeout(() => { if (B.ready && !S.syncing && !L.on && !O.on) sync(1, true); }, 8000);
    }
  }

  /* On connecting: set the ring's clock, ask its battery, and ask whether it logs heart rate on its own. */
  async function firstWords() {
    const t = await ask(R.build.setTime(new Date()), () => true, 2500);
    S.checks.clock = t === true;
    const b = await ask(R.build.battery(), p => R.read.battery(p), 2500);
    S.checks.battery = !!b;
    if (b) S.battery = Object.assign({ at: Date.now() }, b);
    const h = await ask(R.build.hrSettingsRead(), p => (p[1] === 2 ? null : R.read.hrSettings(p)), 2500);
    S.checks.setting = !!h;
    if (h) S.hrSet = h;
    for (const k of ['o2', 'hrv', 'stress', 'temp']) if (B.ready) await autoSetting(k);
    H.device.seen = Date.now(); save();
    render();
  }
  /* What the ring measures by itself besides heart rate: blood oxygen (mostly while you sleep), HRV and stress (every
     half hour) and skin temperature. The first time a ring says one of them is off, the page turns it on, the way the
     ring maker's app offers to: then those readings come in with the rest of the log. "The ring" below can turn each
     off again, and the page remembers that choice. A ring that doesn't answer about one doesn't measure it. */
  const AUTO = {
    o2: { read: R.build.spo2SettingsRead, write: R.build.spo2SettingsWrite, parse: R.read.spo2Settings, pref: 'o2Auto', state: 'o2Set' },
    hrv: { read: R.build.hrvSettingsRead, write: R.build.hrvSettingsWrite, parse: R.read.hrvSettings, pref: 'hrvAuto', state: 'hrvSet' },
    stress: { read: R.build.stressSettingsRead, write: R.build.stressSettingsWrite, parse: R.read.stressSettings, pref: 'stressAuto', state: 'stressSet' },
    temp: { read: R.build.tempSettingsRead, write: R.build.tempSettingsWrite, parse: R.read.tempSettings, pref: 'tempAuto', state: 'tempSet' }
  };
  /* the ring echoes a change too (2 where a reading says 1); only the reading counts here */
  const readAuto = k => ask(AUTO[k].read(), p => ((k === 'temp' ? p[2] : p[1]) === 2 ? null : AUTO[k].parse(p)), 2500);
  async function autoSetting(k, want) {
    const A = AUTO[k];
    let o = await readAuto(k);
    const goal = want != null ? want : H.prefs[A.pref] == null && o && !o.enabled ? true : null;
    if (goal != null && (!o || o.enabled !== goal)) {
      const ok = await ask(A.write(goal), () => true, 2500);
      const again = await readAuto(k);
      o = again || (ok ? { enabled: goal } : o);
    }
    if (o) { S[A.state] = o; if (H.prefs[A.pref] == null || want != null) H.prefs[A.pref] = o.enabled; save(); }
    else if (want == null) S[A.state] = false;
    return o;
  }
  const oxygenSetting = want => autoSetting('o2', want);

  /* ---------- reading the ring's logs ----------
     Each answer brings a whole day, so it replaces what the phone had of that day. One that was cut short does so only
     when it reaches at least as far into the day. The readers of a day say true when the ring said all it has, 'part'
     when its answer was cut short, and false when none came. */
  const reach = a => { let n = Array.isArray(a) ? a.length : 0; while (n && !a[n - 1]) n--; return n; };
  const fuller = (out, now, had) => !out.partial || reach(now) >= reach(had);
  async function readHeart(s) {
    const r = R.hrLogReader(); let any = false;
    const out = await ask(R.build.hrLog(Math.floor(R.clock(dateOf(s)) / 1000)), p => { any = true; return r.feed(p); }, 3000, () => (any ? r.partial() : null));
    if (!out) return false;          // no answer at all
    const said = out.partial ? 'part' : true;
    if (out.none) return said;       // it answered: nothing logged that day
    const day = out.start ? ymd(R.fromClock(out.start * 1000)) : s;
    const v = out.values.slice();
    while (v.length && !v[v.length - 1]) v.pop();
    const had = H.days[day] && H.days[day].hr;
    if ((v.length || had) && fuller(out, v, had && had.v)) {
      rec(day).hr = { range: out.range, v: v };
      rec(day).read = Date.now();
    }
    return said;
  }
  async function readSteps(offset) {
    const r = R.stepsReader(); let any = false;
    const out = await ask(R.build.steps(offset), p => { any = true; return r.feed(p); }, 3000, () => (any ? r.partial() : null));
    if (!out) return false;
    const fresh = {};
    out.rows.forEach(row => {
      const d = R.fromClock(row.clock); const s = ymd(d); const h = d.getHours();
      const x = fresh[s] || (fresh[s] = { steps: new Array(24).fill(0), meters: new Array(24).fill(0), kcal: new Array(24).fill(0) });
      x.steps[h] += row.steps; x.meters[h] += row.meters; x.kcal[h] = Math.round((x.kcal[h] + row.cal / 1000) * 10) / 10;
    });
    Object.keys(fresh).forEach(s => { if (fuller(out, fresh[s].steps, (H.days[s] || {}).steps)) Object.assign(rec(s), fresh[s]); });
    return out.partial ? 'part' : true;
  }
  /* The last week's nights, each filed under the day it ended. */
  async function readSleep() {
    const p = (await askBig(R.BIG.SLEEP))[0];
    if (!p) return false;
    const t = todayS();
    R.sleepNights(p).forEach(n => { if (n.ago < KEEP_DAYS) rec(addDays(t, -n.ago)).sleep = { start: n.start, end: n.end, st: n.stages.slice(0, 200) }; });
    S.sleepRead = Date.now();
    return true;
  }
  /* One day's stress or HRV (0 is today): a reading every half hour. An earlier day's stress counts only when the ring
     says it is for that day: a ring that only knows today's would answer with today's, and has no more to say. */
  async function readHalfHours(kind, ago) {
    const r = R.halfHourReader(); let any = false;
    const out = await ask(kind === 'stress' ? R.build.stressLog(ago) : R.build.hrvLog(ago), p => { any = true; return r.feed(p); }, 3000, () => (any ? r.partial() : null));
    if (kind === 'stress' && ago) {
      const other = !!out && !out.none && out.ago !== ago;
      S.stressPast.push(ago + (!out ? ' no answer' : out.none ? ' none' : other ? ' says ' + out.ago : ' ok'));
      if (other) return true;
    }
    if (!out) return false;
    const s = addDays(todayS(), -ago);
    if (!out.none && out.any && fuller(out, out.values, (H.days[s] || {})[kind])) rec(s)[kind] = out.values.slice(0, 48);
    return out.partial ? 'part' : true;
  }
  /* Skin temperature, two readings an hour, for the days the ring keeps. The ring sends each day as an answer of its own,
     oldest first, so this listens until today's has come. (It used to stop after the first answer, so a day came in only
     once it was the oldest the ring still had.) A ring that leaves today out is then asked for it, and one that sends a
     single day at a time is asked for the others one by one. */
  async function readTemp() {
    const t = todayS(), all = [], came = new Set();
    const hear = async (days, last) => {
      const got = await askBig(R.BIG.TEMP, days, p => p.length < 7 || R.tempDays(p).some(d => d.ago === last));
      got.forEach(p => R.tempDays(p).forEach(d => {
        came.add(d.ago);
        if (d.halves.length && d.ago < KEEP_DAYS) rec(addDays(t, -d.ago)).temp = d.halves;
      }));
      all.push(...got);
      return got.length > 0;
    };
    let more = await hear(255, 0);
    const oldest = came.size === 1 ? Math.max(...came) : 1;       // a single day came: ask for each one after it
    for (let ago = oldest - 1; ago >= 0 && more && B.ready; ago--) if (!came.has(ago)) more = await hear(ago, ago);
    /* for "Copy the details for Claude": how much came, for how many days, and how it begins (its header and the first
       day's two leading numbers, no readings), so a ring laid out another way can be worked out */
    S.tempRead = { at: Date.now(), bytes: all.reduce((n, p) => n + p.length, 0), answers: all.length, days: came.size, head: all.length ? R.hex(all[0].slice(0, 8)) : '' };
    return all.length > 0;
  }
  /* The blood oxygen the ring measured by itself, an hour at a time. */
  async function readOxygenLog() {
    const p = (await askBig(R.BIG.SPO2))[0];
    if (!p) return false;
    const t = todayS();
    R.oxygenDays(p).forEach(d => { if (d.hours.length && d.ago < KEEP_DAYS) rec(addDays(t, -d.ago)).o2h = d.hours; });
    return true;
  }
  /* Heart rate, steps, stress and HRV come one day at a time, and the ring keeps a week of them. A reading takes the
     last few days ("days"), and then each day before those that the ring still keeps and that didn't come in whole since
     it was over, so a few days away from the ring lose nothing. (It used to stop at the last few days, and what the ring
     had logged between the reading before and those never came in.) What is new comes first; if the connection breaks
     off, the days left over wait for the next reading. A day with something missing is asked for once more, not forever. */
  async function sync(days, quiet) {
    if (!B.ready || S.syncing) return;
    S.syncing = true; renderTop();
    const wasLive = L.on;
    if (wasLive) await liveStop('', true);
    const t = todayS(), last = [], owed = [];
    for (let i = 0; i < RING_DAYS; i++) { if (i < days) last.push(i); else if (H.full[addDays(t, -i)] !== true) owed.push(i); }
    if (!quiet) say(last.length + owed.length > 3 ? 'Reading the past week from the ring…' : 'Reading the ring\'s log…');
    let got = false;
    const read = async list => {
      const whole = new Set(list), note = (i, said) => { if (said !== true) whole.delete(i); return said; };
      for (const i of list) {
        if (!B.ready) break;
        if (note(i, await readHeart(addDays(t, -i)))) got = true;
        if (note(i, await readSteps(i))) got = true;
      }
      if (S.stressSet !== false) {
        let more = true;      // no answer about one earlier day: don't wait for the ones before it, this time
        for (const i of list) if (B.ready) more = note(i, more && await readHalfHours('stress', i)) || !i;
      }
      if (S.hrvSet !== false) for (const i of list) if (B.ready) note(i, await readHalfHours('hrv', i));
      if (B.ready) list.forEach(i => { const s = addDays(t, -i); if (i) H.full[s] = whole.has(i) || !!H.full[s] || 1; });
    };
    try {
      S.stressPast = [];
      await read(last);
      S.checks.logs = got;
      if (B.ready && B.big) { await readSleep(); await readOxygenLog(); if (S.tempSet || days >= 7) await readTemp(); }
      await read(owed);
      S.lastSync = Date.now(); H.device.synced = S.lastSync;
      save(true);
      if (!quiet) say(got ? '' : 'The ring didn\'t send its log this time. It will try again next time the page opens.');
    } finally {
      S.syncing = false;
      render();
      if (wasLive && B.ready && !away()) liveStart();
      send();
    }
  }

  /* ---------- live heart rate ---------- */
  async function liveStart() {
    if (!B.ready || L.on || S.syncing || O.on) return;
    L.on = true; L.since = Date.now(); L.heard = Date.now(); L.err = 0;
    clearInterval(L.timer); L.timer = setInterval(liveTick, 1000);
    renderTop();
    try { await write(R.build.liveStart(R.LIVE.HEART_RATE)); } catch (e) { L.on = false; clearInterval(L.timer); say(explain(e), true); renderTop(); }
  }
  async function liveStop(why, quietly) {
    if (!L.on) return;
    L.on = false; clearInterval(L.timer); keepMinute();
    try { await write(R.build.liveStop(R.LIVE.HEART_RATE)); } catch (e) { /* the ring may be gone */ }
    if (!quietly) { say(why || ''); renderTop(); send(); }
  }
  function liveTick() {
    if (!L.on) return;
    const now = Date.now();
    if (now - L.since > LIVE_LIMIT) { liveStop('Live heart rate paused after 15 minutes to spare the ring\'s battery. Tap Live heart rate to keep going.'); return; }
    /* The ring sends about two messages a second while it measures (zeros while it warms up), so gone quiet means its
       reading ended, or it never heard the start: start another. Nothing else is sent while it measures, because a
       ring hears any start as a new reading and warms up again from the beginning. */
    if (now - L.heard > QUIET) { L.heard = now; write(R.build.liveStart(R.LIVE.HEART_RATE)).catch(() => {}); }
    renderTop();
  }
  function live(p) {
    const r = R.read.live(p);
    if (r.kind === R.LIVE.SPO2) { oxygenHeard(r); return; }
    if (r.kind !== R.LIVE.HEART_RATE) return;
    L.heard = Date.now();
    if (r.error === 1) { L.err = 1; renderTop(); return; }
    if (r.error) return;                      // a passing hiccup
    L.err = 0;
    if (!r.value || !plausible(r.value)) { renderTop(); return; }    // still measuring, or a glitch
    if (S.checks.live !== true) { S.checks.live = true; renderChecks(); }
    L.value = r.value; L.valueAt = Date.now();
    L.trace.push([L.valueAt, r.value]);
    while (L.trace.length && L.trace[0][0] < L.valueAt - 90000) L.trace.shift();
    const d = new Date(), s = ymd(d), m = minuteOf(d);
    if (!L.acc || L.acc.s !== s || L.acc.m !== m) { keepMinute(); L.acc = { s: s, m: m, t: 0, n: 0 }; }
    L.acc.t += r.value; L.acc.n++;
    renderTop();
  }
  /* Live readings are kept as one average a minute. */
  function keepMinute() {
    const a = L.acc; L.acc = null;
    if (!a || !a.n) return;
    const x = rec(a.s);
    x.spot = (x.spot || []).filter(q => q[0] !== a.m);
    x.spot.push([a.m, Math.round(a.t / a.n)]);
    x.spot.sort((u, v) => u[0] - v[0]);
    if (x.spot.length > 600) x.spot = x.spot.slice(-600);
    save();
    if (S.sel === a.s) renderDay();
    renderWeek();
  }

  /* ---------- blood oxygen, one reading at a time ----------
     Like the ring maker's app: one start, then the ring sends zeros while it warms up (about 25 seconds on the newer
     rings), then readings that go back and forth between two close numbers. The page keeps the middle one of the first
     few, about four seconds' worth, and never interrupts the warm-up. A ring that gives nothing the first way is
     asked once more the plain way other COLMI rings take (69 03 01); the way that worked is remembered. Everything
     the ring sends meanwhile is kept for "Copy the details for Claude", so a ring that still says nothing can be
     worked out. */
  const O = { on: false, vals: [], done: null, heard: 0, err: 0, run: 0, how: 0, t0: 0, trace: [] };
  function oxygenHeard(r) {
    if (!O.on) return;
    O.heard = Date.now();
    if (r.error === 1) { O.err = 1; return; }
    if (r.error || !r.value || r.value < 70 || r.value > 100) return;
    O.err = 0;
    O.vals.push(r.value);
    if (O.vals.length === 1) { const run = O.run; setTimeout(() => { if (O.run === run && O.done) O.done(); }, 4000); }
    if (O.vals.length >= 6 && O.done) O.done();
  }
  /* what went back and forth during the last try, with the seconds since it began; repeats are counted, not listed */
  function traceO2(dir, p) {
    if (!O.on || (p[0] & 127) === R.CMD.NOTE) return;
    const line = (dir === 'in' ? 'in  ' : 'out ') + R.hex(p);
    const last = O.trace[O.trace.length - 1];
    if (last && last.line === line) { last.n++; return; }
    if (O.trace.length < 60) O.trace.push({ s: ((Date.now() - O.t0) / 1000).toFixed(1), line: line, n: 1 });
  }
  async function oxygen() {
    if (!B.ready || O.on) return;
    const wasLive = L.on;
    if (wasLive) await liveStop('', true);
    O.on = true; O.vals = []; O.err = 0; O.run++; O.t0 = Date.now(); O.trace = []; renderTop();
    say('Measuring blood oxygen. Rest your hand and keep it still, about 30 seconds…');
    await pause(1000);                            // the ring finishes the heart-rate reading it was in
    const first = H.prefs.o2How === 1 ? 1 : 0x25;
    const ways = [first, first === 1 ? 0x25 : 1];
    for (let t = 0; t < ways.length && B.ready && !O.vals.length; t++) {
      if (t) {
        await write(R.build.liveStop(R.LIVE.SPO2)).catch(() => {});
        await pause(1000);
        if (!B.ready) break;
        say('No reading yet. Asking the ring another way. Keep still, about 30 seconds more…');
      }
      O.how = ways[t]; O.heard = Date.now();
      await write(R.build.liveStart(R.LIVE.SPO2, ways[t])).catch(() => {});
      await new Promise(res => {
        let over = false;
        const finish = () => { if (over) return; over = true; clearTimeout(cap); O.done = null; res(); };
        const cap = setTimeout(finish, O2_TRY);
        O.done = finish;
      });
    }
    O.on = false;
    await write(R.build.liveStop(R.LIVE.SPO2)).catch(() => {});
    const d = new Date();
    if (O.vals.length) {
      const v = O.vals.slice().sort((a, b) => a - b)[Math.floor(O.vals.length / 2)];
      const x = rec(ymd(d));
      x.spo2 = (x.spo2 || []).concat([[minuteOf(d), v]]).slice(-24);
      H.prefs.o2How = O.how;
      say('Blood oxygen ' + v + '%.');
    } else say(O.err ? 'The ring wasn\'t sitting right for a reading. Snug it on your finger, rest your hand on something, and try again.'
      : 'The ring didn\'t give a blood oxygen reading. Snug it on your finger and rest your hand. If it happens again, tap "Copy the details for Claude" at the bottom and paste them to Claude.', true);
    H.o2last = { at: d.getTime(), got: O.vals.length ? O.vals.slice(0, 6) : [], err: O.err, lines: O.trace.map(q => q.s + 's ' + q.line + (q.n > 1 ? ' (×' + q.n + ')' : '')) };
    save(true);
    render(); send();
    if (wasLive && B.ready && !away()) liveStart();
  }

  /* ---------- the heart-rate log setting ---------- */
  async function saveSetting() {
    if (!B.ready) return;
    const minutes = Number($('hrEvery').value);
    const ok = await ask(R.build.hrSettingsWrite(minutes > 0, minutes > 0 ? minutes : 5), () => true, 2500);
    const h = await ask(R.build.hrSettingsRead(), p => (p[1] === 2 ? null : R.read.hrSettings(p)), 2500);
    if (h) S.hrSet = h;
    say(ok || h ? (minutes > 0 ? 'The ring will check your heart rate every ' + minutes + ' minutes.' : 'The ring won\'t check your heart rate on its own.') : 'The ring didn\'t confirm the change. Try again in a moment.', !(ok || h));
    render();
  }

  /* ---------- sending to Claude ---------- */
  function docFor(s) {
    const x = H.days[s]; if (!x) return null;
    const m = summary(s);
    const can = k => S.ringFields.indexOf(k) >= 0;
    const later = (can('sleep') && m.sleep) || (can('hrv') && m.hrv) || (can('stress') && m.stress) || (can('temp') && m.temp);
    if (!m.n && !m.steps && !m.o2 && !later) return null;        // nothing the agent takes (a night alone may stay here)
    const d = { day: s, by: 'ring', at: new Date().toISOString() };
    if (x.hr && Array.isArray(x.hr.v) && x.hr.v.length) { d.range = x.hr.range; d.hr = x.hr.v.slice(0, 288); }
    if (m.rest != null) d.rest = m.rest;
    if (m.low != null) { d.low = m.low; d.high = m.high; d.avg = m.avg; }
    d.steps = m.steps; d.meters = m.meters;
    if (m.kcal) d.kcal = m.kcal;
    if (Array.isArray(x.steps)) d.stepsByHour = x.steps.slice(0, 24);
    if (x.spot && x.spot.length) d.spot = x.spot.slice(-96);
    /* blood oxygen: readings taken here, and the ring's own hourly checks as the middle of each hour's low and high.
       Sleep stays on this phone for now: The Landing's agent takes only the fields it already knows. */
    const o2 = (Array.isArray(x.o2h) ? x.o2h : []).map(h => [h[0] * 60 + 30, Math.round((h[1] + h[2]) / 2)]).concat(Array.isArray(x.spo2) ? x.spo2.slice(-24) : []);
    if (o2.length) d.spo2 = o2.sort((a, b) => a[0] - b[0]).slice(-48);
    /* sleep, HRV, stress and skin temperature, once the morning run takes them (minutes from this day's midnight) */
    if (can('sleep') && m.sleep) {
      d.sleep = { start: m.sleep.fellAt, end: m.sleep.end, asleep: m.sleep.actual, deep: m.sleep.deepA, light: m.sleep.lightA != null ? m.sleep.lightA : m.sleep.light, rem: m.sleep.remA, awake: m.sleep.awake };
      /* when the ring couldn't tell how long falling asleep took, that number is left out: an empty one is refused */
      if (can(NIGHT_EXTRA)) { d.sleep.ringStart = m.sleep.start; if (m.sleep.fall != null) d.sleep.fall = m.sleep.fall; }
    }
    const halves = (a, lo, hi) => (Array.isArray(a) ? a : []).slice(0, 48).map((v, i) => [i * 30, v]).filter(q => q[1] >= lo && q[1] <= hi);
    if (can('hrv') && halves(x.hrv, 5, 250).length) d.hrv = halves(x.hrv, 5, 250);
    if (can('stress') && halves(x.stress, 1, 100).length) d.stress = halves(x.stress, 1, 100);
    if (can('temp') && Array.isArray(x.temp) && x.temp.length) d.temp = x.temp.filter(q => q[1] >= 25 && q[1] <= 42).slice(0, 48).map(q => [q[0] * 30, q[1]]);
    if (s === todayS() && S.battery) d.battery = S.battery.level;
    if (H.device.fw) d.fw = String(H.device.fw).slice(0, 40);
    while (JSON.stringify(d).length > 8500 && d.spot && d.spot.length > 4) d.spot = d.spot.filter((_, i) => i % 2 === 0);
    return d;
  }
  /* which of the newer numbers the morning run takes, from the settings that come with each edition */
  async function readFields(db) {
    try {
      const c = (await db.doc('meta/config').get()).data() || {};
      S.ringFields = Array.isArray(c.ringFields) ? LATER_FIELDS.concat(NIGHT_EXTRA).filter(k => c.ringFields.indexOf(k) >= 0) : [];
    } catch (e) { /* keep what was known */ }
  }
  let sending = false;
  async function send(force) {
    if (sending || S.locked) return;
    sending = true;
    try {
      const db = window.claude ? await window.claude.use('db') : null;
      S.claude = db ? 'linked' : 'unlinked';
      if (!db) return;
      await readFields(db);
      const t = todayS();
      for (const s of Object.keys(H.days).sort().slice(-KEEP_DAYS)) {
        if (s > t) continue;
        const d = docFor(s); if (!d) continue;
        const h = hash(JSON.stringify(Object.assign({}, d, { at: '', battery: 0 })));
        const last = H.sent[s];
        if (last && last.h === h) continue;
        if (s === t && last && !force && Date.now() - last.at < SEND_EVERY) continue;
        if (s < addDays(t, -14)) continue;            // older than the agent will take
        await db.doc('ring/' + s).set(d);
        H.sent[s] = { h: h, at: Date.now() };
      }
      save(true);
    } catch (e) { /* the db keeps what it could; next time */ }
    finally { sending = false; renderClaude(); }
  }

  /* ---------- drawing ---------- */
  function render() { harbor(); renderTop(); renderPrep(); renderChecks(); renderDay(); renderWeek(); renderRing(); renderClaude(); renderDetails(); }

  /* Before a ring's first good connection, and whenever the chooser closes with no ring: the three things that keep
     a ring out of Chrome's list. */
  function renderPrep() {
    const sec = $('prepSec'); if (!sec) return;
    sec.hidden = S.locked || !hasBt() || B.ready || S.state === 'connecting' || S.state === 'unsupported' || (!!H.device.ok && !S.missed);
  }

  function renderTop() {
    const ready = B.ready, now = Date.now();
    $('ringName').textContent = ringLabel();
    const fresh = L.on && L.value && now - L.valueAt < 5000;
    const n = $('num');
    const big = fresh ? L.value : (L.value && now - L.valueAt < (L.on ? 60000 : 600000) ? L.value : null);
    n.firstChild.nodeValue = big ? String(big) : '--';
    n.classList.toggle('stale', !fresh);
    n.classList.toggle('none', !big);
    $('readout').hidden = !big && !ready;      // no ring and no number yet: no big empty space
    let what = 'Not connected';
    if (S.locked) what = 'Locked';
    else if (S.state === 'connecting') what = 'Connecting…';
    else if (S.state === 'unsupported') what = 'Connected, not understood';
    else if (ready && O.on) what = 'Measuring blood oxygen…';
    else if (ready && S.syncing) what = 'Reading the ring…';
    else if (ready && L.on && L.err) what = 'Snug the ring and hold still';
    else if (ready && L.on && fresh) what = 'Live';
    else if (ready && L.on) what = L.valueAt >= L.since ? 'Measuring…' : 'Measuring, about 15 seconds…';
    else if (ready && big) what = 'Last reading, ' + clockText(minuteOf(new Date(L.valueAt)));
    else if (ready) what = 'Connected';
    $('what').textContent = what;
    $('beat').hidden = !fresh;
    $('state').classList.toggle('live', !!fresh);
    const b = ready && S.battery, bt = $('batt'), charge = b ? b.level + '%' + (b.charging ? ', charging' : '') : '';
    if (bt.dataset.shows !== charge) {
      bt.dataset.shows = charge; bt.textContent = '';
      if (b) { bt.appendChild(icon(b.charging ? 'bolt' : 'batt', 'i')); bt.appendChild(el('span', 'vh', 'Ring battery ')); bt.appendChild(document.createTextNode(charge)); }
      bt.hidden = !b;
    }
    $('bConnect').hidden = S.locked || ready || S.state === 'connecting';
    $('bConnect').disabled = S.state === 'connecting';
    $('bAll').hidden = S.locked || ready || S.state === 'connecting' || !hasBt();
    $('taps').hidden = !ready;
    ['bLive', 'bSpo2', 'bFind'].forEach(id => { $(id).hidden = !ready; $(id).disabled = S.syncing || O.on; });
    $('liveT').textContent = L.on ? 'Stop live' : 'Live heart rate';
    $('bLive').classList.toggle('act', !L.on);
    $('bLive').setAttribute('aria-pressed', L.on ? 'true' : 'false');
    $('hrEvery').disabled = $('bHrSet').disabled = $('bWeek').disabled = !ready || S.syncing;
    drawTrace();
  }

  function renderChecks() {
    const c = S.checks;
    const first = !H.device.ok;
    const rows = [
      ['found', 'Found the ring' + (H.device.name ? ' (' + H.device.name + ')' : '')],
      ['channel', 'It speaks the COLMI language'],
      ['clock', 'It took the time from this phone'],
      ['battery', 'It told its battery level'],
      ['setting', 'It shared its heart-rate setting'],
      ['logs', 'It sent its heart-rate and step logs'],
      ['live', 'Live heart rate came through']
    ];
    const allOk = rows.every(r => c[r[0]] === true);
    if (allOk && !H.device.ok) { H.device.ok = Date.now(); save(); toast('Your ring and The Landing understand each other.'); }
    const show = (first && Object.keys(c).length > 0) || rows.some(r => c[r[0]] === false);
    $('checkSec').hidden = !show;
    if (!show) return;
    const box = $('checks'); box.textContent = '';
    rows.forEach(r => {
      const v = c[r[0]];
      const line = el('div', 'ck' + (v === true ? ' yes' : v === false ? ' no' : ''));
      line.appendChild(el('b', null, v === true ? '✓' : v === false ? '✗' : '·'));
      line.appendChild(el('span', null, r[1] + (v === undefined ? ' (not yet)' : '')));
      box.appendChild(line);
    });
  }

  /* One number of the day: what it is, the number, and a few words that help to read it. */
  function stat(pic, hue, label, value, unit, beside) {
    const d = el('div', 'stat'), b = el('b'); b.appendChild(el('span', null, value));
    if (unit) { if (unit !== '%') b.appendChild(document.createTextNode(' ')); b.appendChild(el('small', null, unit)); }
    d.appendChild(tile(pic, hue)); d.appendChild(el('p', null, label)); d.appendChild(b);
    if (beside) d.appendChild(el('p', null, beside));
    return d;
  }
  function renderStats() {
    const m = summary(S.sel);
    const box = $('stats'); box.textContent = '';
    const mid = pick => usual(S.sel, pick).mid;
    const beside = pick => { const u = mid(pick); return u != null ? 'usual ' + Math.round(u) : ''; };      // once there is a usual
    const add = (...a) => box.appendChild(stat(...a));
    add('heart', 'rose', 'Resting', m.rest != null ? String(m.rest) : '–', m.rest != null ? 'bpm' : '', m.rest != null ? beside(x => x.rest) : '');
    add('pulse', 'rose', 'Low to high', m.low != null ? m.low + '–' + m.high : '–', m.low != null ? 'bpm' : '');
    add('steps', 'green', 'Steps', comma(m.steps), '', toMiles(m.meters) >= 0.05 ? toMiles(m.meters).toFixed(1) + ' miles' : '');
    add('flame', 'coral', 'Calories', comma(m.kcal || 0), 'kcal');
    if (m.o2) add('drop', 'blue', 'Blood oxygen', String(m.o2.avg), '%', m.o2.low < m.o2.high ? m.o2.low + '–' + m.o2.high + '%' : '');
    if (m.hrv) add('wave', 'violet', m.hrv.night ? 'HRV, overnight' : 'HRV', String(m.hrv.avg), 'ms', m.hrv.night ? beside(x => (x.hrv && x.hrv.night ? x.hrv.avg : null)) : '');
    if (m.stress) add('gauge', 'teal', 'Stress', String(m.stress.avg), 'of 100', 'lower is calmer');
    if (m.temp) {
      const u = mid(x => (x.temp ? x.temp.avg : null)), off = u != null ? Math.round((toF(m.temp.avg) - toF(u)) * 10) / 10 : null;
      add('therm', 'amber', 'Skin, overnight', toF(m.temp.avg).toFixed(1), '°F', off == null ? '' : off === 0 ? 'your usual' : Math.abs(off).toFixed(1) + (off > 0 ? ' above usual' : ' below usual'));
    }
  }
  /* A night off this ring's usual, said plainly: the heading, each change, and what to make of them. The Landing's
     Health card shows the same words about last night (save keeps them as H.look). */
  function lookFor(s) {
    const g = signals(s);
    const out = { day: s, h: '', items: g.off.map(o => o.text + '.'), note: '', warn: '', learning: g.learning };
    if (g.warn) out.items.push(g.warn + '.');
    if (!out.items.length) return out;
    out.h = g.off.length >= 2 ? 'Your body may be fighting something' : 'Worth a look';
    out.note = g.off.length >= 2
      ? 'Together, changes like these often come a day or two before a cold. An easier day, plenty to drink and an early night help. This isn\'t a diagnosis: if you feel unwell, or it lasts more than a few days, check with your doctor.'
      : g.off.length === 1 ? 'One change on its own is usually a short night, a late meal, a drink or a hard workout. Worth watching, not worrying about.' : '';
    out.warn = g.warn ? 'About blood oxygen: a ring can read low when it sits loose or your hand is cold. If it keeps happening, mention it to your doctor.' : '';
    return out;
  }
  /* ...and, until there is a usual, how far along the page is. */
  function renderLook() {
    const g = lookFor(S.sel), m = summary(S.sel), list = $('lookList');
    list.textContent = '';
    const has = g.items.length > 0;
    $('lookBox').hidden = !has;
    if (has) {
      $('lookH').textContent = g.h;
      g.items.forEach(t => list.appendChild(el('li', null, t)));
      $('lookNote').textContent = g.note; $('lookNote').hidden = !g.note;
      $('lookWarn').textContent = g.warn; $('lookWarn').hidden = !g.warn;
    }
    const learning = g.learning < USUAL_NIGHTS && (m.rest != null || !!m.temp || !!m.hrv);
    $('learnNote').hidden = !learning;
    if (learning) $('learnNote').textContent = 'Health is learning your usual: ' + g.learning + ' of ' + USUAL_NIGHTS + ' nights so far. After that it tells you when a night is off your usual.';
  }
  /* The last seven days, one to tap. The same buttons stay in place, so a tap never loses its spot. */
  function renderStrip() {
    const box = $('week7'), t = todayS();
    while (box.children.length < 7) {
      const b = el('button'); b.type = 'button'; b.appendChild(el('small')); b.appendChild(el('b'));
      b.addEventListener('click', () => showDay(b.dataset.day));
      box.appendChild(b);
    }
    Array.from(box.children).forEach((b, i) => {
      const s = addDays(t, i - 6), d = dateOf(s);
      b.dataset.day = s; b.firstChild.textContent = WD[d.getDay()]; b.lastChild.textContent = d.getDate();
      b.setAttribute('aria-label', dayName(s)); b.setAttribute('aria-pressed', s === S.sel ? 'true' : 'false');
      b.classList.toggle('bare', !summary(s).any);
    });
  }
  function showDay(s) { S.sel = s; S.pinned = s !== todayS(); renderDay(); renderWeek(); }
  function renderDay() {
    const s = S.sel, m = summary(s), x = H.days[s] || {};
    $('dayH').textContent = $('chartDay').textContent = dayName(s);
    renderStrip(); renderStats();
    /* what is news stays in sight; what the numbers mean is read once, so it is folded away */
    const now = [], how = [];
    if (x.read) now.push('Read from the ring ' + whenText(x.read) + '.');
    if (!x.hr && s === todayS() && S.hrSet && S.hrSet.enabled === false) now.push('The ring isn\'t logging heart rate on its own. Turn it on in Ring settings, below.');
    if (!m.any) now.push(B.ready ? 'Nothing from the ring for this day yet.' : 'Connect your ring to fill this in.');
    if (x.hr) how.push('The ring logs your heart rate every ' + m.every + ' minutes.');
    if (m.rest != null) how.push('Resting is the lowest half hour of that log.');
    if (m.o2 && x.o2h && x.o2h.length) how.push('Blood oxygen includes the ring\'s own checks, mostly at night.');
    if (m.hrv) how.push('HRV is how much the time between heartbeats varies. Higher than your usual usually means well rested.');
    if (m.temp) how.push('Skin temperature is your finger\'s, a few degrees cooler than inside you, so the change from your usual matters more than the number.');
    $('dayNote').textContent = now.join(' '); $('dayNote').hidden = !now.length;
    $('dayHow').textContent = how.join(' '); $('howBox').hidden = !how.length;
    $('stats').hidden = $('chartSec').hidden = !m.any;      // a day with nothing in it says so, with no dashes or empty charts
    renderLook(); renderSleep(); drawDay(); drawSteps(); renderTable();
  }

  /* ---------- sleep ----------
     The night that ended on the chosen day, as the ring scored it: time asleep, when it began and ended, and its
     stages as a timeline, one row per stage (awake at the top, deep at the bottom), coloured from light to dark by
     how deep the stage is. The legend under it gives each stage's total. */
  const STAGES = [['awake', 'Awake'], ['rem', 'REM'], ['light', 'Light'], ['deep', 'Deep']];
  const SL = { parts: [], X: null, at: -1 };
  function renderSleep() {
    const s = S.sel, x = H.days[s] || {}, m = nightOf(s);
    const box = $('sleepBox');
    const evening = WD[dateOf(addDays(s, -1)).getDay()];
    $('sleepH').textContent = s === todayS() ? 'Sleep, last night' : 'Sleep, ' + evening + ' night';
    $('sleepNone').hidden = !!m;
    box.hidden = !m;
    if (!m) {
      $('sleepNone').textContent = !B.ready && !x.sleep ? 'Connect your ring to read its sleep.' : B.big === null && B.ready ? 'This ring didn\'t share its sleep.' : 'No sleep from the ring for this night.';
      SL.parts = []; return;
    }
    $('sleepTotal').textContent = durText(m.actual);
    $('sleepSpan').textContent = whole('asleep, ' + clockText((m.fellAt + 1440) % 1440) + ' to ' + clockText(m.end) +
      (m.fall ? ' (the ring said ' + clockText((m.start + 1440) % 1440) + '; ' + durText(m.fall) + ' falling asleep)' : ''));
    const key = $('sleepKey'); key.textContent = '';
    STAGES.slice().reverse().forEach(st => {
      const sp = el('span'); sp.appendChild(el('i', 'key k-' + st[0]));
      sp.appendChild(document.createTextNode(st[1] + ' ')); sp.appendChild(el('b', null, durText(m[st[0]])));
      key.appendChild(sp);
    });
    /* the night's score, what it was made of, and how steady bedtime has been */
    const sc = sleepScore(s), sb = $('sleepScore'), bits = [];
    sb.textContent = '';
    if (sc) {
      const top = el('div', 'score-h', 'Sleep score '), list = el('dl', 'meters');
      top.appendChild(el('b', null, String(sc.score))); top.appendChild(document.createTextNode(' ')); top.appendChild(el('span', null, scoreWord(sc.score)));
      scoreParts(sc).forEach(q => {
        const row = el('div'), bar = el('i'), of = el('dd');
        bar.style.setProperty('--of', Math.round(q[1] / q[2] * 100) + '%');
        of.appendChild(bar); of.appendChild(el('span', null, q[1] + ' of ' + q[2]));
        row.appendChild(el('dt', null, q[0])); row.appendChild(of);
        list.appendChild(row);
      });
      sb.appendChild(top); sb.appendChild(list);
      if (sc.fallMin == null) sb.appendChild(el('p', 'meta', 'The ring couldn\'t tell how long falling asleep took, so that part counts half.' +
        (summary(s).every > 10 ? ' Checking your heart rate every 10 minutes, in Ring settings, would show it.' : '')));
      if (sc.early != null) {
        const e = Math.round(sc.early), by = Math.abs(e) < 60 ? Math.abs(e) + ' minutes' : durText(Math.abs(e));
        bits.push(Math.abs(e) < 15 ? 'You fell asleep close to your usual time.' : 'You fell asleep ' + by + (e > 0 ? ' earlier' : ' later') + ' than usual.');
      }
    }
    sb.hidden = !sc;
    const week = bedWeek(s);
    if (week) bits.push(week);
    $('sleepSteady').textContent = whole(bits.join(' '));
    $('sleepSteady').hidden = !bits.length;
    drawSleep(m);
  }

  /* ---------- the sleep score ----------
     The same score The Landing's Health card shows (page.js, sleepScoreOf), worked out the same way from the same
     nights. Since December 19, 2026 it is built like Samsung Health's, from the five parts Samsung names, so it lines
     up with a Galaxy Watch worn the same night (Samsung doesn't publish its weights; these were fitted to one such
     night):
     - actual sleep time, 40 points: all of them from 7 h 45 m asleep, none at 4 hours or less;
     - deep sleep, 15: all of them at a fifth of the night or more;
     - REM sleep, 15: all of them at a fifth of the night or more;
     - awake after falling asleep, 10: all of them at 20 minutes or less, none at 1 h 20 m;
     - falling asleep (sleep latency), 20: all of them within 15 minutes, none at 1 h 15 m. Half of them when the ring's
       log is too sparse to tell (nightOf).
     Samsung's words: Excellent 90 and up, Good 80 to 89, Fair 70 to 79, Attention below 70. A steady bedtime is no
     longer in the score (Samsung's isn't); it is still shown beside it. */
  const scoreWord = v => (v >= 90 ? 'Excellent' : v >= 80 ? 'Good' : v >= 70 ? 'Fair' : 'Attention');
  const share = (most, f) => Math.round(most * Math.min(1, Math.max(0, f)));
  const clockAt = min => clockText(((Math.round(min) % 1440) + 1440) % 1440);
  function scoreOfNight(n) {
    const slept = n.slept, awake = Math.max(0, n.awake || 0);
    const hours = share(40, (slept - 240) / 225);
    const deep = n.deep == null ? 8 : share(15, n.deep / slept / 0.2);
    const rem = n.rem == null ? 8 : share(15, n.rem / slept / 0.2);
    const wake = share(10, 1 - (awake - 20) / 60);
    const fall = n.fall == null ? 10 : share(20, 1 - (n.fall - 15) / 60);
    return { score: hours + deep + rem + wake + fall, hours: hours, deep: deep, rem: rem, wake: wake, fall: fall, fallMin: n.fall };
  }
  const scoreParts = p => [['Sleep time', p.hours, 40], ['Falling asleep', p.fall, 20], ['Deep', p.deep, 15], ['REM', p.rem, 15], ['Awake', p.wake, 10]];
  const SCORE_BEFORE = 3;   // nights before one, to know when he usually falls asleep
  function sleepScore(s) {
    const m = nightOf(s);
    if (!m) return null;
    const out = scoreOfNight({ slept: m.actual, deep: m.deepA, rem: m.remA, awake: m.awake, fall: m.fall });
    const before = [];
    for (let i = 1; i <= 14; i++) { const n = nightOf(addDays(s, -i)); if (n) before.push(n.fellAt); }
    out.early = null;
    if (before.length >= SCORE_BEFORE) { out.usual = median(before); out.early = out.usual - m.fellAt; }
    return out;
  }
  /* how far the bedtimes of the seven nights up to this one spread, once there are three (the card says the same) */
  function bedWeek(s) {
    const v = [];
    for (let i = 0; i < 7; i++) { const n = nightOf(addDays(s, -i)); if (n) v.push(n.fellAt); }
    if (v.length < 3) return '';
    const lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
    return hi - lo < 10 ? 'Past 7 nights: you fell asleep at about ' + clockAt(lo) + ' each time.'
      : 'Past 7 nights: you fell asleep between ' + clockAt(lo) + ' and ' + clockAt(hi) + ', ' + durText(hi - lo) + ' apart.';
  }
  function drawSleep(m) {
    const svg = $('sleepChart'); svg.textContent = '';
    const w = W('sleepChart'), padL = 50, padR = 8, padT = 4, row = 22, padB = 22, h = padT + row * 4 + padB;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.parentElement.style.height = h + 'px';
    const span = Math.max(1, m.end - m.start);
    const X = min => padL + ((min - m.start) / span) * (w - padL - padR);
    const rowOf = k => STAGES.findIndex(st => st[0] === k);
    STAGES.forEach((st, i) => {
      const t = sv('text', { x: 0, y: padT + i * row + row / 2 + 4, class: 'chart-t' }); t.textContent = st[1]; svg.appendChild(t);
      svg.appendChild(sv('line', { x1: padL, x2: w - padR, y1: padT + i * row + row / 2 + 0.5, y2: padT + i * row + row / 2 + 0.5, class: 'chart-g' }));
    });
    // whole hours along the bottom, as many as fit
    const every = [60, 120, 180, 240].find(e => e / span * (w - padL - padR) >= 50) || 360;
    for (let t = Math.ceil(m.start / every) * every; t <= m.end; t += every) {
      const lx = X(t);
      if (lx < padL + 14 || lx > w - padR - 14) continue;
      const l = sv('text', { x: lx, y: h - 6, 'text-anchor': 'middle', class: 'chart-t' }); l.textContent = hourText(((t / 60) % 24 + 24) % 24); svg.appendChild(l);
    }
    // the stages, joined where the same stage follows itself
    const parts = [];
    m.parts.forEach(p => { const last = parts[parts.length - 1]; if (last && last[0] === p[0] && last[1] + last[2] === p[1]) last[2] += p[2]; else parts.push(p.slice()); });
    SL.parts = parts; SL.X = X; SL.w = w; SL.padL = padL; SL.padR = padR; SL.start = m.start; SL.span = span; SL.at = -1;
    parts.forEach(p => {
      const x0 = X(p[1]), x1 = X(p[1] + p[2]), y = padT + rowOf(p[0]) * row + 4;
      svg.appendChild(sv('rect', { x: x0.toFixed(1), y: y, width: Math.max(1.5, x1 - x0 - 1).toFixed(1), height: row - 8, rx: Math.min(3, Math.max(0, (x1 - x0 - 1) / 2)).toFixed(1), class: 'st-' + p[0] }));
    });
    svg.setAttribute('aria-label', 'Sleep stages from ' + clockText((m.start + 1440) % 1440) + ' to ' + clockText(m.end) + ': ' + STAGES.slice().reverse().map(st => st[1] + ' ' + durText(m[st[0]])).join(', ') + '.');
  }
  function sleepTip(i) {
    const tip = $('tipSleep');
    if (i == null || i < 0 || i >= SL.parts.length) { tip.hidden = true; SL.at = -1; return; }
    SL.at = i;
    const p = SL.parts[i], name = STAGES.find(st => st[0] === p[0])[1];
    tip.textContent = '';
    tip.appendChild(el('div', 'tip-h', clockText((p[1] + 1440) % 1440) + ' to ' + clockText((p[1] + p[2] + 1440) % 1440)));
    const r = el('div', 'tip-r'); r.appendChild(el('i', 'key k-' + p[0])); r.appendChild(el('b', null, durText(p[2]))); r.appendChild(el('span', null, name)); tip.appendChild(r);
    tip.hidden = false;
    const x = SL.X(p[1] + p[2] / 2), tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(SL.w - tw, x - tw / 2)) + 'px';
  }
  const sleepAt = px => { const min = SL.start + ((px - SL.padL) / (SL.w - SL.padL - SL.padR)) * SL.span; return SL.parts.findIndex(p => min >= p[1] && min < p[1] + p[2]); };

  /* The week side by side: a day to a row, one number to a column, each column under its icon, so a night or a number
     off the others stands out. A tap opens that day, where the rest of its numbers are. */
  const WEEK = [['moon', 'violet', 'Slept', m => (m.sleep ? durText(m.sleep.actual) : '')], ['star', 'violet', 'Score', (m, sc) => (sc ? String(sc.score) : '')],
    ['heart', 'rose', 'Resting', m => (m.rest != null ? String(m.rest) : '')], ['wave', 'violet', 'HRV', m => (m.hrv ? String(m.hrv.avg) : '')], ['steps', 'green', 'Steps', m => (m.steps ? comma(m.steps) : '')]];
  function renderWeek() {
    const box = $('days'), week = Array.from({ length: 7 }, (_, i) => addDays(todayS(), -i));
    if (!box.children.length) {
      const head = el('div', 'dhead');
      head.setAttribute('aria-hidden', 'true'); head.appendChild(el('span'));
      WEEK.forEach(c => { const h = el('span', 'hue-' + c[1]); h.appendChild(icon(c[0], 'i')); h.appendChild(document.createTextNode(c[2])); head.appendChild(h); });
      box.appendChild(head);
      week.forEach(() => {
        const b = el('button'); b.type = 'button';
        b.appendChild(el('span', 'dn')); WEEK.forEach(() => b.appendChild(el('span')));
        b.addEventListener('click', ev => {
          showDay(b.dataset.day);
          /* the day it shows is further up the page; the keyboard stays where it is */
          if (ev.detail) $('daySec').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        });
        box.appendChild(b);
      });
    }
    $('week7').hidden = $('weekSec').hidden = !week.some(s => summary(s).any);
    /* the same rows stay in place, so a tap never loses its row */
    box.querySelectorAll('button').forEach((b, i) => {
      const s = week[i], m = summary(s), sc = m.sleep ? sleepScore(s) : null, d = dateOf(s);
      const cells = WEEK.map(c => c[3](m, sc));
      b.dataset.day = s; b.className = 'drow' + (s === S.sel ? ' on' : ''); b.setAttribute('aria-pressed', s === S.sel ? 'true' : 'false');
      b.firstChild.textContent = i ? WD[d.getDay()] + ' ' + d.getDate() : 'Today';
      cells.forEach((v, k) => { const c = b.children[k + 1]; c.className = v ? '' : 'none'; c.textContent = v || '–'; });
      const said = [cells[0] && 'slept ' + cells[0], cells[1] && 'score ' + cells[1], cells[2] && 'resting ' + cells[2], cells[3] && 'HRV ' + cells[3], cells[4] && cells[4] + ' steps'].filter(Boolean);
      b.setAttribute('aria-label', dayName(s) + ': ' + (said.join(', ') || 'nothing from the ring'));
    });
  }

  function renderRing() {
    const h = S.hrSet;
    $('hrSetNote').textContent = !B.ready ? 'Connect your ring to see and change its settings.'
      : !h ? 'The ring didn\'t say whether it checks your heart rate on its own.'
      : h.enabled ? 'The ring checks your heart rate on its own every ' + h.minutes + ' minutes.'
      : 'The ring isn\'t checking your heart rate on its own, so the day\'s chart stays empty. Pick how often, then Save.';
    const sel = $('hrEvery');
    if (h && document.activeElement !== sel) {
      const want = h.enabled ? String(h.minutes) : '0';
      if (![...sel.options].some(o => o.value === want)) sel.appendChild(new Option('every ' + h.minutes + ' minutes', want));
      sel.value = want;
    }
    const o = S.o2Set;
    $('o2Auto').disabled = !B.ready || !o;
    if (document.activeElement !== $('o2Auto')) $('o2Auto').checked = !!(o ? o.enabled : H.prefs.o2Auto);
    $('o2Note').textContent = !B.ready ? '' : !o ? 'The ring didn\'t say whether it can check blood oxygen on its own.'
      : o.enabled ? 'On: the ring checks your blood oxygen by itself, mostly while you sleep, and the page reads it with the rest of the log.'
      : 'Off: blood oxygen comes only from the Blood oxygen button.';
    renderAuto('hrv', 'hrvAuto', 'hrvNote', {
      on: 'On: the ring measures your HRV every half hour. The night\'s readings matter most: higher than your usual usually means well rested.',
      off: 'Off: no HRV.', none: 'The ring didn\'t answer about HRV. Some of these rings need a newer firmware for it.' });
    renderAuto('stress', 'stressAuto', 'stressNote', {
      on: 'On: the ring scores your stress every half hour, from 0 to 100. Lower is calmer.',
      off: 'Off: no stress score.', none: 'The ring didn\'t answer about stress.' });
    renderAuto('temp', 'tempAuto', 'tempNote', {
      on: 'On: the ring measures the skin of your finger through the day and night. The change from your usual is what counts.',
      off: 'Off: no skin temperature.', none: 'This ring didn\'t answer about skin temperature, so it most likely has no temperature sensor.' });
    $('autoLive').checked = !!H.prefs.autoLive;
    const nick = $('nick');
    if (document.activeElement !== nick) nick.value = H.prefs.nick || '';
    nick.placeholder = H.device.name || 'Your ring';
    $('nickNote').textContent = H.device.name ? 'The Landing calls it this. Chrome\'s list of rings still shows the name it came with, "' + H.device.name + '".' : 'The Landing calls it this.';
    const kept = S.kept || (canLookUp() ? 'no' : 'off');
    const lost = kept !== 'yes' && kept !== 'off' && !!H.keep.lost;
    $('autoNote').textContent = kept === 'yes' ? (canWatch() ? 'Chrome remembers your ring: while The Landing is open, Health connects whenever the ring is in range.' : 'Chrome remembers your ring: Health connects by itself when it opens.')
      : lost ? 'Chrome isn\'t keeping your ring from one opening to the next (' + H.keep.lost + (H.keep.lost === 1 ? ' time' : ' times') + ' so far), so it asks once each time you open the app. The setting below is the one that makes Chrome keep it.'
      : kept === 'picked' ? 'Picked. With Chrome\'s setting for keeping rings on, Health finds it by itself from the next time on.'
      : kept === 'no' ? 'Pick your ring once more and Chrome keeps it from then on.'
      : EMBED ? 'Stays connected while The Landing is open, so Chrome asks you to pick the ring once each time you open the app, not each time you open Health.'
      : 'Chrome asks you to pick the ring each time this page opens. Open Health from The Landing (Check in, then Health) and it stays connected while the app is open.';
    $('flagsBox').hidden = !hasBt() || (kept !== 'off' && !lost);
  }
  function renderAuto(k, box, noteId, words) {
    const o = S[AUTO[k].state], c = $(box);
    c.disabled = !B.ready || !o;
    if (document.activeElement !== c) c.checked = !!(o ? o.enabled : H.prefs[AUTO[k].pref]);
    $(noteId).textContent = !B.ready ? '' : o === false ? words.none : !o ? '' : o.enabled ? words.on : words.off;
  }
  async function saveAuto(k, ev) {
    const want = !!ev.target.checked;
    if (!B.ready) { ev.target.checked = !want; return; }
    ev.target.disabled = true;
    const o = await autoSetting(k, want);
    const what = { hrv: 'HRV', stress: 'stress', temp: 'skin temperature' }[k];
    say(o && o.enabled === want ? (want ? 'The ring will check your ' + what + ' by itself.' : 'The ring won\'t check your ' + what + ' by itself.') : 'The ring didn\'t confirm the change. Try again in a moment.', !(o && o.enabled === want));
    render();
  }
  async function saveNick() {
    const v = $('nick').value.replace(/\s+/g, ' ').trim().slice(0, 30);
    if (v) H.prefs.nick = v; else delete H.prefs.nick;
    save(true); $('nick').blur(); render();
    toast(v ? 'Saved. Your ring is ' + v + ' now.' : 'Saved. Your ring goes by its own name again.');
  }
  async function saveO2(ev) {
    const want = !!ev.target.checked;
    if (!B.ready) { ev.target.checked = !want; return; }
    ev.target.disabled = true;
    const o = await oxygenSetting(want);
    say(o && o.enabled === want ? (want ? 'The ring will check your blood oxygen by itself, mostly while you sleep.' : 'The ring won\'t check blood oxygen by itself.') : 'The ring didn\'t confirm the change. Try again in a moment.', !(o && o.enabled === want));
    render();
  }

  function renderClaude() {
    const sent = Object.keys(H.sent).map(k => H.sent[k].at).sort((a, b) => b - a)[0];
    $('claudeNote').textContent = S.claude === 'unlinked'
      ? 'This phone isn\'t linked to The Landing yet, so the ring\'s numbers stay on this phone. Open The Landing here and link this phone to send them to Claude.'
      : 'Each day\'s numbers go to Claude, sealed, with the rest of The Landing: the heart-rate log, resting heart rate, steps, distance, calories, and any live or blood oxygen readings' +
        (LATER_FIELDS.every(k => S.ringFields.indexOf(k) >= 0) ? ', with sleep, HRV, stress and skin temperature. '
          : '. Sleep, HRV, stress and skin temperature stay on this phone until the morning run is ready for them. ') + (sent ? 'Last sent ' + whenText(sent) + '.' : 'Nothing sent yet.');
  }

  function renderDetails() {
    const box = $('details'); box.textContent = '';
    const line = (k, v) => { const p = el('div'); p.appendChild(el('b', null, k + ': ')); p.appendChild(document.createTextNode(v)); box.appendChild(p); };
    line('Ring', H.device.name ? (H.prefs.nick ? H.prefs.nick + ' (' + H.device.name + ')' : H.device.name) : 'not connected yet');
    if (H.device.fw) line('Firmware', H.device.fw);
    if (H.device.hw) line('Hardware', H.device.hw);
    if (S.services.length) line('Offers', S.services.join(', '));
    if (H.device.synced) line('Logs last read', whenText(H.device.synced));
    if (hasBt()) line('Remembering', rememberText());
    if (S.log.length) { const d = el('details', 'fold'); d.appendChild(el('summary', null, 'The last messages')); d.appendChild(el('pre', null, S.log.slice(-16).join('\n'))); box.appendChild(d); }
    const o = H.o2last;
    if (o && Array.isArray(o.lines)) { const d = el('details', 'fold'); d.appendChild(el('summary', null, 'The last blood oxygen try, ' + whenText(o.at))); d.appendChild(el('pre', null, o.lines.join('\n') || '(the ring sent nothing)')); box.appendChild(d); }
  }
  /* what Chrome did with the ring between openings, for the details and for Claude */
  function rememberText() {
    return 'Chrome ' + (canLookUp() ? 'can look rings up again' : 'can\'t look rings up again (test settings off)') +
      ' · at this opening: ' + ({ yes: 'Chrome had the ring', no: 'Chrome didn\'t have it', off: 'not asked', picked: 'Chrome didn\'t have it (picked since)' }[S.kept] || '?') +
      (S.lookedUp != null ? ' (Chrome remembered ' + S.lookedUp + (S.lookedUp === 1 ? ' ring' : ' rings') + ' for this app)' : '') +
      ' · last pick with lookups on: ' + (H.keep.at ? whenText(H.keep.at) : 'none') + ' · lost since a pick: ' + (H.keep.lost || 0) + ' · last found by itself: ' + (H.keep.ok ? whenText(H.keep.ok) : 'never');
  }
  function detailsText() {
    const c = S.checks;
    const yes = k => (c[k] === true ? 'yes' : c[k] === false ? 'NO' : 'not yet');
    const before = Array.from({ length: RING_DAYS - 1 }, (_, i) => addDays(todayS(), -1 - i));
    return ['The Landing · Health · ring details',
      'Ring: ' + (H.device.name || '(no name)') + (B.dev ? ' · id ' + String(B.dev.id).slice(0, 10) : ''),
      'Firmware: ' + (H.device.fw || '?') + ' · Hardware: ' + (H.device.hw || '?'),
      'Offers: ' + (S.services.join(', ') || '?'),
      'Checks: COLMI channel ' + yes('channel') + ' · clock ' + yes('clock') + ' · battery ' + yes('battery') + (S.battery ? ' (' + S.battery.level + '%)' : '')
        + ' · log setting ' + yes('setting') + (S.hrSet ? ' (' + (S.hrSet.enabled ? 'every ' + S.hrSet.minutes + ' min' : 'off') + ')' : '') + ' · logs ' + yes('logs')
        + ' (' + before.filter(s => H.full[s] === true).length + ' of the ' + before.length + ' days before today in full) · live ' + yes('live'),
      'Browser: ' + (navigator.userAgent || '').replace(/\s+/g, ' ').slice(0, 160),
      'Page build: ' + ((window.LandingApp && window.LandingApp.build) || '?') + (EMBED ? ' · opened over The Landing' : ''),
      'Remembering: ' + rememberText() + ' · watching for the ring: ' + (canWatch() || (typeof BluetoothDevice !== 'undefined' && 'watchAdvertisements' in BluetoothDevice.prototype) ? 'yes' : 'no'),
      'Large-data channel: ' + (B.big ? 'open' : B.ready ? 'not offered' : '?') + ' · blood oxygen by itself: ' + onOff(S.o2Set) + ' · last night: ' + (sleepOf(H.days[todayS()] || {}) ? durText(sleepOf(H.days[todayS()]).asleep) + ' asleep' : 'none'),
      'By itself: HRV ' + onOff(S.hrvSet) + ' · stress ' + onOff(S.stressSet) + (S.stressPast.length ? ' (days ago: ' + S.stressPast.join(', ') + ')' : '') + ' · skin temperature ' + onOff(S.tempSet) + (S.tempRead ? ' (last temperature log ' + S.tempRead.bytes + ' bytes in ' + S.tempRead.answers + ' answers, ' + S.tempRead.days + ' days read' + (S.tempRead.head ? ', begins ' + S.tempRead.head : '') + ')' : '') +
        ' · today: ' + counts(todayS()) + ' · sent to Claude: ' + (S.ringFields.length ? S.ringFields.join(', ') : 'not the newer ones yet'),
      'Last blood oxygen try: ' + (H.o2last ? whenText(H.o2last.at) + ', ' + (H.o2last.got && H.o2last.got.length ? 'readings ' + H.o2last.got.join(' ') : 'no reading' + (H.o2last.err ? ' (ring said not sitting right)' : '')) : 'none yet'),
      (H.o2last && H.o2last.lines ? H.o2last.lines.join('\n') : ''),
      'Large-data messages:', S.big.join('\n') || '(none)',
      'Last messages:', S.log.slice(-24).join('\n') || '(none)'].join('\n');
  }
  const onOff = o => (o === false ? 'no answer' : o ? (o.enabled ? 'on' : 'off') : '?');
  function counts(s) {
    const x = H.days[s] || {}, n = a => (Array.isArray(a) ? a.filter(v => v > 0).length : 0);
    return n(x.hrv) + ' HRV, ' + n(x.stress) + ' stress, ' + (Array.isArray(x.temp) ? x.temp.length : 0) + ' skin readings';
  }
  async function copyDetails() {
    const text = detailsText();
    try { await navigator.clipboard.writeText(text); toast('Copied. Paste it to Claude.'); $('copyBox').hidden = true; }
    catch (e) { const b = $('copyBox'); b.value = text; b.hidden = false; b.focus(); b.select(); toast('Select all and copy, then paste it to Claude.'); }
  }

  /* ---------- charts ---------- */
  const W = (id, least) => Math.max(least || 200, Math.round($(id).parentElement.getBoundingClientRect().width));
  function niceTicks(lo, hi) {
    const span = hi - lo, step = span > 120 ? 40 : span > 50 ? 20 : 10;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
    return out;
  }

  function drawTrace() {
    const svg = $('trace'); svg.textContent = '';
    const pts = L.trace;
    const w = W('trace', 60), h = 72;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    if (pts.length < 2) return;
    const t1 = pts[pts.length - 1][0], span = Math.min(90000, Math.max(20000, t1 - pts[0][0])), t0 = t1 - span;
    let lo = Math.min.apply(null, pts.map(p => p[1])) - 4, hi = Math.max.apply(null, pts.map(p => p[1])) + 4;
    if (hi - lo < 16) { const mid = (hi + lo) / 2; lo = mid - 8; hi = mid + 8; }
    const X = t => ((t - t0) / span) * (w - 12) + 2, Y = v => 6 + (1 - (v - lo) / (hi - lo)) * (h - 14);
    svg.appendChild(sv('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(''), class: 'chart-l s1' }));
    const e = pts[pts.length - 1];
    svg.appendChild(sv('circle', { cx: X(e[0]), cy: Y(e[1]), r: 4, class: 'chart-dot s1' }));
    svg.setAttribute('aria-label', 'Heart rate over the last ' + Math.round((t1 - pts[0][0]) / 1000) + ' seconds, from ' + Math.min.apply(null, pts.map(p => p[1])) + ' to ' + Math.max.apply(null, pts.map(p => p[1])) + ' beats a minute');
  }

  /* The day's heart rate: the ring's log as a line, live readings as dots. */
  const DC = { x: null, pts: [], spot: [], X: null, Y: null };
  /* The hours under a day's chart, in the same places on both of them. */
  function dayHours(svg, X, y) {
    (X(6) - X(0) < 60 ? [0, 12, 24] : [0, 6, 12, 18, 24]).forEach(hr => {
      const t = sv('text', { x: X(hr), y: y, 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle', class: 'chart-t' });
      t.textContent = hr === 12 ? 'noon' : hourText(hr); svg.appendChild(t);
    });
  }
  function drawDay() {
    const svg = $('dayChart'); svg.textContent = '';
    const m = summary(S.sel);
    const w = W('dayChart'), h = 210, padL = 34, padR = 8, padT = 10, padB = 24;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    const vals = m.pts.map(p => p[1]).concat(m.spot.map(p => p[1]));
    let lo = vals.length ? Math.min.apply(null, vals) : 50, hi = vals.length ? Math.max.apply(null, vals) : 100;
    lo = Math.floor((lo - 5) / 10) * 10; hi = Math.ceil((hi + 5) / 10) * 10; if (hi - lo < 30) hi = lo + 30;
    const X = min => padL + (min / 1440) * (w - padL - padR), Y = v => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
    DC.X = X; DC.Y = Y; DC.pts = m.pts; DC.spot = m.spot; DC.every = m.every; DC.padL = padL; DC.w = w; DC.h = h; DC.padB = padB; DC.padT = padT;
    niceTicks(lo, hi).forEach(v => {
      svg.appendChild(sv('line', { x1: padL, x2: w - padR, y1: Y(v), y2: Y(v), class: 'chart-g' }));
      const t = sv('text', { x: padL - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'chart-t' }); t.textContent = v; svg.appendChild(t);
    });
    dayHours(svg, hr => X(hr * 60), h - 6);
    if (S.sel === todayS()) { const nx = X(minuteOf(new Date())); svg.appendChild(sv('line', { x1: nx, x2: nx, y1: padT, y2: h - padB, class: 'chart-now' })); }
    // the log, broken where readings are missing (three times as long without one as this ring usually goes)
    const far = m.every * 3;
    let d = '', prev = null;
    m.pts.forEach(p => { d += (prev !== null && p[0] - prev <= far ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1); prev = p[0]; });
    if (d) svg.appendChild(sv('path', { d: d, class: 'chart-l s1' }));
    m.pts.forEach((p, i) => {        // lone readings would be invisible as a line
      const before = m.pts[i - 1], after = m.pts[i + 1];
      if ((!before || p[0] - before[0] > far) && (!after || after[0] - p[0] > far)) svg.appendChild(sv('circle', { cx: X(p[0]), cy: Y(p[1]), r: 2.5, class: 'chart-pt s1' }));
    });
    m.spot.forEach(p => svg.appendChild(sv('circle', { cx: X(p[0]), cy: Y(p[1]), r: 4, class: 'chart-dot s2' })));
    DC.cross = sv('line', { x1: 0, x2: 0, y1: padT, y2: h - padB, class: 'chart-x', visibility: 'hidden' }); svg.appendChild(DC.cross);
    svg.setAttribute('aria-label', vals.length ? 'Heart rate through ' + dayName(S.sel).toLowerCase() + ': from ' + m.low + ' to ' + m.high + ' beats a minute' + (m.rest != null ? ', resting ' + m.rest : '') + '. The table below has every hour.' : 'No heart rate for this day yet.');
    $('legend').hidden = !(m.pts.length && m.spot.length);
  }
  function dayTip(min) {
    const tip = $('tipDay');
    if (min == null || (!DC.pts.length && !DC.spot.length)) { tip.hidden = true; DC.at = null; if (DC.cross) DC.cross.setAttribute('visibility', 'hidden'); return; }
    const near = (list, span) => { let best = null; list.forEach(p => { if (Math.abs(p[0] - min) <= span && (!best || Math.abs(p[0] - min) < Math.abs(best[0] - min))) best = p; }); return best; };
    const a = near(DC.pts, Math.max(DC.every, 10)), b = near(DC.spot, 10);
    const at = a && b ? (Math.abs(a[0] - min) <= Math.abs(b[0] - min) ? a[0] : b[0]) : a ? a[0] : b ? b[0] : min;
    DC.at = at;
    DC.cross.setAttribute('x1', DC.X(at)); DC.cross.setAttribute('x2', DC.X(at)); DC.cross.setAttribute('visibility', 'visible');
    tip.textContent = '';
    tip.appendChild(el('div', 'tip-h', clockText(at)));
    const row = (cls, v, label) => { const r = el('div', 'tip-r'); r.appendChild(el('i', 'key ' + cls)); r.appendChild(el('b', null, v)); r.appendChild(el('span', null, label)); tip.appendChild(r); };
    if (a) row('k-line', a[1] + ' bpm', 'ring\'s log, ' + clockText(a[0]));
    if (b) row('k-dot', b[1] + ' bpm', 'live, ' + clockText(b[0]));
    if (!a && !b) row('k-none', '–', 'no reading near here');
    tip.hidden = false;
    const x = DC.X(at), tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(DC.w - tw, x - tw / 2)) + 'px';
    tip.style.top = '0px';
  }

  /* Steps by the hour, one bar each. */
  const SC = {};
  function drawSteps() {
    const svg = $('stepChart'); svg.textContent = '';
    const x = H.days[S.sel] || {};
    const steps = Array.isArray(x.steps) ? x.steps : new Array(24).fill(0);
    const w = W('stepChart'), h = 96, padL = 34, padR = 8, padT = 16, padB = 22;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    const max = Math.max(100, Math.max.apply(null, steps));
    const top = max > 4000 ? Math.ceil(max / 2000) * 2000 : max > 1000 ? Math.ceil(max / 500) * 500 : Math.ceil(max / 100) * 100;
    const slot = (w - padL - padR) / 24, bw = Math.max(2, Math.min(24, slot - 2));
    const Y = v => padT + (1 - v / top) * (h - padT - padB);
    Object.assign(SC, { slot: slot, padL: padL, w: w, steps: steps, bars: [] });
    svg.appendChild(sv('line', { x1: padL, x2: w - padR, y1: Y(0) + 0.5, y2: Y(0) + 0.5, class: 'chart-g' }));
    const t = sv('text', { x: padL - 6, y: Y(top) + 4, 'text-anchor': 'end', class: 'chart-t' }); t.textContent = top >= 10000 ? (top / 1000) + 'K' : comma(top); svg.appendChild(t);
    svg.appendChild(sv('line', { x1: padL, x2: w - padR, y1: Y(top), y2: Y(top), class: 'chart-g' }));
    dayHours(svg, hr => padL + hr * slot, h - 6);
    steps.forEach((v, i) => {
      if (!v) { SC.bars.push(null); return; }
      const x0 = padL + i * slot + (slot - bw) / 2, y0 = Y(v), y1 = Y(0), r = Math.min(4, bw / 2, y1 - y0);
      const d = 'M' + x0 + ' ' + y1 + 'V' + (y0 + r) + 'Q' + x0 + ' ' + y0 + ' ' + (x0 + r) + ' ' + y0 + 'H' + (x0 + bw - r) + 'Q' + (x0 + bw) + ' ' + y0 + ' ' + (x0 + bw) + ' ' + (y0 + r) + 'V' + y1 + 'Z';
      const bar = sv('path', { d: d, class: 'chart-b s1' }); svg.appendChild(bar); SC.bars.push(bar);
    });
    const best = steps.indexOf(Math.max.apply(null, steps));
    if (steps[best] > 0) { const l = sv('text', { x: padL + best * slot + slot / 2, y: Y(steps[best]) - 4, 'text-anchor': 'middle', class: 'chart-t chart-v' }); l.textContent = comma(steps[best]); svg.appendChild(l); }
    svg.setAttribute('aria-label', 'Steps by hour' + (sum(steps) ? ', most at ' + hourText(best) + ' with ' + comma(steps[best]) : ', none yet') + '. The table below has every hour.');
  }
  function stepTip(i) {
    const tip = $('tipSteps');
    SC.bars.forEach((b, j) => { if (b) b.classList.toggle('hot', j === i); });
    if (i == null || i < 0 || i > 23) { tip.hidden = true; SC.at = null; return; }
    SC.at = i;
    tip.textContent = '';
    tip.appendChild(el('div', 'tip-h', hourText(i) + ' to ' + hourText(i + 1)));
    const r = el('div', 'tip-r'); r.appendChild(el('i', 'key k-bar')); r.appendChild(el('b', null, comma(SC.steps[i] || 0))); r.appendChild(el('span', null, 'steps')); tip.appendChild(r);
    tip.hidden = false;
    const x = SC.padL + i * SC.slot + SC.slot / 2, tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(SC.w - tw, x - tw / 2)) + 'px';
  }
  function wireChart(id, toTip, fromX, step) {
    const svg = $(id);
    const pos = ev => { const r = svg.getBoundingClientRect(); return ev.clientX - r.left; };
    svg.addEventListener('pointermove', ev => toTip(fromX(pos(ev))));
    svg.addEventListener('pointerdown', ev => toTip(fromX(pos(ev))));
    svg.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') toTip(null); });
    svg.addEventListener('blur', () => toTip(null));
    svg.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); toTip(step(ev.key === 'ArrowRight' ? 1 : -1)); }
      else if (ev.key === 'Escape') toTip(null);
    });
    svg.addEventListener('focus', () => toTip(step(0)));
  }

  /* The same day as a table, for reading every number without the charts. */
  function renderTable() {
    const body = $('dayRows'); body.textContent = '';
    const m = summary(S.sel), x = H.days[S.sel] || {};
    const steps = Array.isArray(x.steps) ? x.steps : [];
    /* the hour's half-hour readings (stress, HRV), as one number */
    const hourOf = (a, lo, hi, hr) => { const v = (Array.isArray(a) ? a : []).slice(hr * 2, hr * 2 + 2).filter(n => n >= lo && n <= hi); return v.length ? Math.round(sum(v) / v.length) : null; };
    const temps = Array.isArray(x.temp) ? x.temp : [];
    const cols = [['Heart rate, bpm', true], ['Steps', true], ['Stress', !!m.stress], ['HRV, ms', !!halfHours(x.hrv, 5, 250, 0, 1440)], ['Skin, °F', temps.length > 0]];
    const head = $('dayHead'); head.textContent = ''; head.appendChild(el('th', null, 'Hour'));
    cols.forEach(c => { if (c[1]) { const th = el('th', null, c[0]); th.scope = 'col'; head.appendChild(th); } });
    head.firstChild.scope = 'col';
    let any = false;
    for (let hr = 0; hr < 24; hr++) {
      const v = m.pts.filter(p => p[0] >= hr * 60 && p[0] < hr * 60 + 60).map(p => p[1]).concat(m.spot.filter(p => p[0] >= hr * 60 && p[0] < hr * 60 + 60).map(p => p[1]));
      const st = steps[hr] || 0;
      const sc = hourOf(x.stress, 1, 100, hr), hv = hourOf(x.hrv, 5, 250, hr);
      const tv = temps.filter(q => Math.floor(q[0] / 2) === hr).map(q => q[1]);
      if (!v.length && !st && sc == null && hv == null && !tv.length) continue;
      any = true;
      const tr = el('tr');
      tr.appendChild(el('th', null, hourText(hr)));
      const hc = el('td', null, v.length ? String(Math.round(sum(v) / v.length)) : '–'), lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
      if (lo < hi) { hc.appendChild(document.createTextNode(' ')); hc.appendChild(el('small', null, lo + '–' + hi)); }
      tr.appendChild(hc);
      tr.appendChild(el('td', null, st ? comma(st) : '–'));
      if (cols[2][1]) tr.appendChild(el('td', null, sc == null ? '–' : String(sc)));
      if (cols[3][1]) tr.appendChild(el('td', null, hv == null ? '–' : String(hv)));
      if (cols[4][1]) tr.appendChild(el('td', null, tv.length ? toF(sum(tv) / tv.length).toFixed(1) : '–'));
      body.appendChild(tr);
    }
    $('tableWrap').hidden = !any;
  }

  function noBluetooth() {
    const box = $('noBt');
    const w = window.LandingApp && window.LandingApp.where ? window.LandingApp.where() : {};
    box.textContent = w.browser && w.browser !== 'Chrome' ? w.browser + ' can\'t talk to Bluetooth rings. Open The Landing in Chrome on this phone, then come back to Health.'
      : 'This browser can\'t talk to Bluetooth rings. On your phone, open The Landing in Chrome, then come back to Health.';
    box.hidden = false;
    $('bConnect').disabled = true; $('bAll').hidden = true;
  }

  /* ---------- start ---------- */
  function wire() {
    $('bConnect').addEventListener('click', () => (B.dev && S.state === 'off' && H.device.id === B.dev.id && !S.viaList ? connect() : pick(false)));
    $('bAll').addEventListener('click', () => pick(true));
    $('bLive').addEventListener('click', () => (L.on ? liveStop('') : liveStart()));
    $('bSpo2').addEventListener('click', oxygen);
    $('bFind').addEventListener('click', () => { write(R.build.find()).then(() => toast('Look for the green light on your ring.')).catch(e => say(explain(e), true)); });
    $('bHrSet').addEventListener('click', saveSetting);
    $('bWeek').addEventListener('click', () => sync(7));
    $('autoLive').addEventListener('change', e => { H.prefs.autoLive = !!e.target.checked; save(true); });
    $('o2Auto').addEventListener('change', saveO2);
    ['hrv', 'stress', 'temp'].forEach(k => $(k + 'Auto').addEventListener('change', ev => saveAuto(k, ev)));
    $('bNick').addEventListener('click', saveNick);
    $('nick').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveNick(); } });
    $('bCopy').addEventListener('click', copyDetails);
    wireChart('dayChart', dayTip, px => Math.max(0, Math.min(1439, ((px - DC.padL) / (DC.w - DC.padL - 8)) * 1440)),
      dir => {
        const all = Array.from(new Set(DC.pts.map(p => p[0]).concat(DC.spot.map(p => p[0])))).sort((a, b) => a - b);
        if (!all.length) return null;
        if (DC.at == null || !dir) return DC.at == null ? all[all.length - 1] : DC.at;
        let i = all.indexOf(DC.at); if (i < 0) i = all.findIndex(m => m > DC.at) - (dir > 0 ? 1 : 0);
        return all[Math.max(0, Math.min(all.length - 1, i + dir))];
      });
    wireChart('stepChart', stepTip, px => Math.floor((px - SC.padL) / SC.slot),
      dir => { const at = SC.at == null ? new Date().getHours() : SC.at + dir; return Math.max(0, Math.min(23, at)); });
    wireChart('sleepChart', sleepTip, sleepAt, dir => (!SL.parts.length ? null : SL.at < 0 ? 0 : Math.max(0, Math.min(SL.parts.length - 1, SL.at + dir))));
    if ('ResizeObserver' in window) { let last = 0; new ResizeObserver(() => { const w = document.body.clientWidth; if (w !== last) { last = w; renderDay(); drawTrace(); } }).observe(document.body); }
    document.addEventListener('visibilitychange', () => { if (!away()) backInSight(); else { outOfSight(); quietly(); } });
    if (EMBED) {
      /* Over The Landing's page: it says when Health is opened and closed, and the back link closes it there */
      window.addEventListener('message', e => {
        if (e.origin !== location.origin || !e.data || e.data.type !== 'landing-health') return;
        const was = away(); S.away = !e.data.shown;
        if (away() && !was) outOfSight(); else if (!away() && was) backInSight();
      });
      const back = document.querySelector('.back');
      if (back) back.addEventListener('click', ev => { ev.preventDefault(); try { window.parent.postMessage({ type: 'landing-health-close' }, location.origin); } catch (e) { /* the page went away */ } });
    }
    window.addEventListener('pagehide', () => { if (L.on && B.tx) { try { B.tx.writeValueWithoutResponse(R.build.liveStop(R.LIVE.HEART_RATE)); } catch (e) { /* closing */ } } });
    window.addEventListener('landing-sync', () => { if (S.claude !== 'linked') send(); });
  }

  /* Out of sight, live heart rate stops (the ring stays connected); back in sight, it picks up where it was. */
  function outOfSight() { stopWatching(); if (L.on) liveStop('', true); }
  function backInSight() {
    if (S.locked) return;
    if (!S.pinned) S.sel = todayS();
    if (B.ready) (Date.now() - S.lastSync > 10 * 60000 ? sync(2, true) : Promise.resolve()).then(() => { if (H.prefs.autoLive && !away() && !O.on) liveStart(); });
    else if (B.dev && S.state === 'off') { S.autoFails = 0; if (canWatch()) comeBack(false); else connect(true); }
    render();
  }

  /* On a device that isn't linked to The Landing, Health shows nothing and never touches Bluetooth. */
  function locked() {
    S.locked = true;
    document.querySelectorAll('main > section.sec').forEach(sec => { sec.hidden = true; });
    $('trace').parentElement.hidden = true;
    const box = $('noBt');
    box.textContent = 'Health opens only on your own devices, the ones linked to The Landing. To use it here, open The Landing on this device and link it, then come back.';
    box.hidden = false;
    renderTop();
  }

  async function start() {
    wire();
    let db = null;
    try { db = window.claude ? await window.claude.use('db') : null; } catch (e) { db = null; }
    if (!db) { locked(); return; }
    S.claude = 'linked';
    render();
    if (!hasBt()) { noBluetooth(); send(); return; }
    send();
    const dev = await remembered();
    S.kept = dev ? 'yes' : canLookUp() ? 'no' : 'off';
    if (dev) { H.keep.ok = Date.now(); save(); adopt(dev); if (S.away) quietly(); else if (canWatch()) comeBack(true); else { say('Connecting to your ring…'); connect(true); } }
    else if (H.device.id || H.keep.at) {
      const lost = S.kept === 'no' && H.keep.at && !(H.keep.lostAt > H.keep.at);
      if (lost) { H.keep.lost = (H.keep.lost || 0) + 1; H.keep.lostAt = Date.now(); save(); }
      say(S.kept === 'off' ? 'Tap Connect your ring to pick it up again.'
        : H.keep.at ? 'Chrome didn\'t keep your ring since you last picked it. Tap Connect your ring to pick it, and check the setting under Never pick the ring again, below.'
        : 'Tap Connect your ring and pick it. With Chrome\'s setting for keeping rings on, that is the last time: Chrome keeps it after that.');
    }
    render();
  }
  start();

  /* for the page's own checks; nothing here is needed by The Landing */
  window.LandingHealth = { summary: summary, docFor: docFor, signals: signals, history: () => H, state: () => S };
})();
