/* The Landing — Health.

   This page talks to a COLMI smart ring over Bluetooth, straight from Chrome, with no app of the ring maker's.
   It shows the heart rate live, reads the ring's own logs (heart rate through the day, steps by the quarter hour),
   keeps 30 days of them on this phone, and sends each day's numbers to Claude as a sealed tap, the same way every
   other tap on The Landing travels (app.js). If this phone isn't linked to The Landing, the numbers stay here.

   It opens only on a device linked to The Landing (the owner's own phone and computer): anywhere else it shows a
   short notice and never touches Bluetooth. Where Chrome allows it (its experimental web features turned on), it
   finds a ring it already knows by itself and reconnects whenever the ring comes back in range.

   The ring's language is in ring.js. Nothing personal is written in this file: what it learns stays on the phone,
   under "tl.ring", until it is sealed and sent. */
(() => {
  'use strict';
  const R = window.Ring;
  const $ = id => document.getElementById(id);
  const LS = 'tl.';
  const KEEP_DAYS = 30;
  const LIVE_LIMIT = 15 * 60000;   // a live session pauses itself after this long, to spare the ring's battery
  const QUIET = 6000;              // no word from the ring this long while live: its reading ended, start another
  const SPO2_MAX = 60000;          // blood oxygen: give up after this long (the ring warms up for about 25 seconds)
  const SEND_EVERY = 2 * 3600e3;   // today's numbers go to Claude at most this often (finished days go once)
  const SVG = 'http://www.w3.org/2000/svg';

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
  const toMiles = m => m / 1609.344;
  const sum = a => a.reduce((x, y) => x + (y || 0), 0);
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  /* a heart rate the page believes: the ring's sensor can glitch, and a glitch must not stand in for a reading */
  const plausible = v => v >= 25 && v <= 230;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sv = (tag, attrs) => { const e = document.createElementNS(SVG, tag); Object.keys(attrs || {}).forEach(k => e.setAttribute(k, attrs[k])); return e; };
  let toastT = 0;
  function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

  /* ---------- what this phone keeps ---------- */
  function load() {
    const h = store.get('ring', null);
    const out = h && typeof h === 'object' && h.v === 1 && h.days && typeof h.days === 'object' ? h : { v: 1, days: {} };
    out.device = out.device && typeof out.device === 'object' ? out.device : {};
    out.sent = out.sent && typeof out.sent === 'object' ? out.sent : {};
    out.prefs = Object.assign({ autoLive: true }, out.prefs && typeof out.prefs === 'object' ? out.prefs : {});
    return out;
  }
  const H = load();
  let saveT = 0;
  function save(now) {
    clearTimeout(saveT);
    const go = () => {
      const cut = addDays(todayS(), -(KEEP_DAYS - 1));
      Object.keys(H.days).forEach(k => { if (k < cut) delete H.days[k]; });
      Object.keys(H.sent).forEach(k => { if (k < cut) delete H.sent[k]; });
      // a short summary of the last week, for The Landing's own Health card
      for (let i = 0; i < 7; i++) {
        const k = addDays(todayS(), -i);
        if (!H.days[k]) continue;
        const m = summary(k);
        H.days[k].sum = { rest: m.rest, low: m.low, high: m.high, steps: m.steps, meters: Math.round(m.meters) };
      }
      if (!store.set('ring', H)) say('This phone is out of room to keep the ring\'s history.', true);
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
    const w = Math.max(1, Math.round(30 / range));
    let rest = null;
    for (let i = 0; i + w <= log.length; i++) {
      let t = 0, ok = true;
      for (let j = i; j < i + w; j++) { if (!plausible(log[j])) { ok = false; break; } t += log[j]; }
      if (ok && (rest === null || t / w < rest)) rest = t / w;
    }
    const tot = s === todayS() && r.tot && ymd(new Date(r.tot.at)) === s ? r.tot : null;
    const steps = Math.max(Array.isArray(r.steps) ? sum(r.steps) : 0, tot ? tot.steps : 0);
    const meters = Math.max(Array.isArray(r.meters) ? sum(r.meters) : 0, tot ? tot.meters : 0);
    const kcal = Math.max(Array.isArray(r.kcal) ? sum(r.kcal) : 0, tot ? tot.kcal : 0);
    return {
      pts: pts, spot: spot, range: range, n: all.length,
      rest: rest === null ? null : Math.round(rest),
      low: all.length ? Math.min.apply(null, all) : null, high: all.length ? Math.max.apply(null, all) : null,
      avg: all.length ? Math.round(sum(all) / all.length) : null,
      steps: steps, meters: meters, kcal: Math.round(kcal), any: all.length > 0 || steps > 0
    };
  }

  /* ---------- the page's state ---------- */
  const S = {
    state: 'off',          // off, connecting, ready, unsupported
    sel: todayS(), pinned: false,
    battery: null,         // { level, charging, at }
    hrSet: null,           // { enabled, minutes }
    services: [],
    checks: {},            // name -> true / false / undefined
    syncing: false, lastSync: 0,
    claude: '',            // linked, unlinked
    locked: false,         // this device isn't linked to The Landing
    autoFails: 0,          // connections tried by the page itself that failed in a row
    missed: false,         // the last chooser closed with no ring picked
    log: []                // the last messages, for "Copy the details"
  };
  const L = { on: false, since: 0, heard: 0, value: 0, valueAt: 0, err: 0, trace: [], acc: null, timer: 0 };
  let sayT = 0;
  function say(text, bad) { const e = $('say'); e.textContent = text || ''; e.classList.toggle('bad', !!bad); clearTimeout(sayT); if (text && !bad) sayT = setTimeout(() => { if (e.textContent === text) e.textContent = ''; }, 12000); }
  function note(dir, p) {
    S.log.push((dir === 'in' ? 'in  ' : 'out ') + R.hex(p));
    if (S.log.length > 40) S.log.splice(0, S.log.length - 40);
  }

  /* ---------- Bluetooth ---------- */
  const B = { dev: null, server: null, tx: null, rx: null, ready: false, wq: Promise.resolve(), cq: Promise.resolve(), waiters: [] };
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
    adopt(dev);
    await connect();
  }
  function adopt(dev) {
    if (B.dev && B.dev !== dev) { try { B.dev.removeEventListener('gattserverdisconnected', gone); } catch (e) { /* old ring */ } }
    B.dev = dev;
    dev.addEventListener('gattserverdisconnected', gone);
    if (H.device.id !== dev.id) { H.device = { id: dev.id, name: dev.name || '' }; S.checks = {}; }
    H.device.name = dev.name || H.device.name || '';
    save();
  }
  /* A ring this phone has met before can be reached without the chooser, where Chrome allows it. */
  async function remembered() {
    if (!hasBt() || !navigator.bluetooth.getDevices || !H.device.id) return null;
    try { return (await navigator.bluetooth.getDevices()).find(d => d.id === H.device.id) || null; } catch (e) { return null; }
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
    if (S.locked || !B.dev || B.ready || S.state === 'connecting' || document.hidden) return;
    if (first) say('Looking for your ring…');
    const r = await watchFor(B.dev, first ? 12000 : 0);
    if (r === 'seen' || r === 'unsupported') { if (!B.ready && S.state !== 'connecting' && !document.hidden) connect(true); return; }
    if (r === 'quiet') { say('Your ring isn\'t in range right now. It connects by itself when it is, while this page is open.'); renderTop(); comeBack(false); }
  }
  const canWatch = () => !!(B.dev && typeof B.dev.watchAdvertisements === 'function');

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
      B.ready = true; S.state = 'ready'; S.autoFails = 0; S.missed = false; render();
      await details();
      await firstWords();
      await sync(3);
      if (H.prefs.autoLive && !document.hidden) liveStart();
    } catch (e) {
      B.ready = false; S.state = 'off'; render();
      try { if (B.dev.gatt.connected) B.dev.gatt.disconnect(); } catch (err) { /* already gone */ }
      if (auto && canWatch() && ++S.autoFails < 3) { say('Couldn\'t reach your ring just now. Trying again when it\'s in range…'); setTimeout(() => comeBack(false), 3000); }
      else if (auto) say('Couldn\'t find your ring nearby. Put it on, then tap Connect your ring.');
      else say(explain(e), true);
    }
  }
  function gone() {
    const was = B.ready;
    B.ready = false; S.state = 'off';
    if (L.on) { L.on = false; clearInterval(L.timer); keepMinute(); }
    if (O.done) O.done();                       // a blood oxygen reading under way ends with what it has
    B.waiters.splice(0).forEach(w => { clearTimeout(w.timer); w.done(w.partial ? w.partial() : null); });
    render();
    if (!was || document.hidden) return;
    if (canWatch()) { say('The ring dropped the connection. It reconnects by itself when it\'s back in range.'); setTimeout(() => comeBack(false), 1000); }
    else { say('The ring dropped the connection. Trying again…'); setTimeout(() => { if (!B.ready && B.dev && !document.hidden) connect(true); }, 2000); }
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
      save(); if (S.sel === todayS()) renderStats();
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
    H.device.seen = Date.now(); save();
    render();
  }

  /* ---------- reading the ring's logs ---------- */
  async function readHeart(s) {
    const r = R.hrLogReader(); let any = false;
    const out = await ask(R.build.hrLog(Math.floor(R.clock(dateOf(s)) / 1000)), p => { any = true; return r.feed(p); }, 3000, () => (any ? r.partial() : null));
    if (!out) return false;          // no answer at all
    if (out.none) return true;       // it answered: nothing logged that day
    const day = out.start ? ymd(R.fromClock(out.start * 1000)) : s;
    const v = out.values.slice();
    while (v.length && !v[v.length - 1]) v.pop();
    if (!v.length && !(H.days[day] && H.days[day].hr)) return true;
    rec(day).hr = { range: out.range, v: v };
    rec(day).read = Date.now();
    return true;
  }
  async function readSteps(offset) {
    const r = R.stepsReader(); let any = false;
    const out = await ask(R.build.steps(offset), p => { any = true; return r.feed(p); }, 3000, () => (any ? r.partial() : null));
    if (!out) return false;
    const fresh = {};
    out.rows.forEach(row => {
      const d = R.fromClock(row.clock); const s = ymd(d); const h = d.getHours();
      const x = rec(s);
      if (!fresh[s]) { fresh[s] = 1; x.steps = new Array(24).fill(0); x.meters = new Array(24).fill(0); x.kcal = new Array(24).fill(0); }
      x.steps[h] += row.steps; x.meters[h] += row.meters; x.kcal[h] = Math.round((x.kcal[h] + row.cal / 1000) * 10) / 10;
    });
    return true;
  }
  async function sync(days, quiet) {
    if (!B.ready || S.syncing) return;
    S.syncing = true; renderTop();
    const wasLive = L.on;
    if (wasLive) await liveStop('', true);
    if (!quiet) say(days > 3 ? 'Reading the past week from the ring…' : 'Reading the ring\'s log…');
    let got = false;
    try {
      const t = todayS();
      for (let i = 0; i < days && B.ready; i++) {
        if (await readHeart(addDays(t, -i))) got = true;
        if (await readSteps(i)) got = true;
      }
      S.checks.logs = got;
      S.lastSync = Date.now(); H.device.synced = S.lastSync;
      save(true);
      if (!quiet) say(got ? '' : 'The ring didn\'t send its log this time. It will try again next time the page opens.');
    } finally {
      S.syncing = false;
      render();
      if (wasLive && B.ready && !document.hidden) liveStart();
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
     few, about four seconds' worth, and never interrupts the warm-up. */
  const O = { on: false, vals: [], done: null, heard: 0, err: 0, run: 0 };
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
  async function oxygen() {
    if (!B.ready || O.on) return;
    const wasLive = L.on;
    if (wasLive) await liveStop('', true);
    O.on = true; O.vals = []; O.err = 0; O.heard = Date.now(); O.run++; renderTop();
    say('Measuring blood oxygen. Rest your hand and keep it still, about 30 seconds…');
    await write(R.build.liveStart(R.LIVE.SPO2)).catch(() => {});
    await new Promise(res => {
      let over = false, asked = 1;
      const finish = () => { if (over) return; over = true; clearInterval(watch); clearTimeout(cap); O.done = null; res(); };
      // a ring that says nothing at all didn't hear the start: ask once more
      const watch = setInterval(() => { if (Date.now() - O.heard > 8000 && asked < 2) { asked++; O.heard = Date.now(); write(R.build.liveStart(R.LIVE.SPO2)).catch(() => {}); } }, 1000);
      const cap = setTimeout(finish, SPO2_MAX);
      O.done = finish;
    });
    O.on = false;
    await write(R.build.liveStop(R.LIVE.SPO2)).catch(() => {});
    if (O.vals.length) {
      const v = O.vals.slice().sort((a, b) => a - b)[Math.floor(O.vals.length / 2)];
      const d = new Date(); const x = rec(ymd(d));
      x.spo2 = (x.spo2 || []).concat([[minuteOf(d), v]]).slice(-48);
      save(true);
      say('Blood oxygen ' + v + '%.');
    } else say(O.err ? 'The ring wasn\'t sitting right for a reading. Snug it on your finger, rest your hand on something, and try again.'
      : 'The ring couldn\'t get a blood oxygen reading. Snug it on your finger, rest your hand, and try again.', true);
    render(); send();
    if (wasLive && B.ready && !document.hidden) liveStart();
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
    if (!m.any) return null;
    const d = { day: s, by: 'ring', at: new Date().toISOString() };
    if (x.hr && Array.isArray(x.hr.v) && x.hr.v.length) { d.range = x.hr.range; d.hr = x.hr.v.slice(0, 288); }
    if (m.rest != null) d.rest = m.rest;
    if (m.low != null) { d.low = m.low; d.high = m.high; d.avg = m.avg; }
    d.steps = m.steps; d.meters = m.meters;
    if (m.kcal) d.kcal = m.kcal;
    if (Array.isArray(x.steps)) d.stepsByHour = x.steps.slice(0, 24);
    if (x.spot && x.spot.length) d.spot = x.spot.slice(-96);
    if (x.spo2 && x.spo2.length) d.spo2 = x.spo2.slice(-24);
    if (s === todayS() && S.battery) d.battery = S.battery.level;
    if (H.device.fw) d.fw = String(H.device.fw).slice(0, 40);
    while (JSON.stringify(d).length > 8500 && d.spot && d.spot.length > 4) d.spot = d.spot.filter((_, i) => i % 2 === 0);
    return d;
  }
  let sending = false;
  async function send(force) {
    if (sending || S.locked) return;
    sending = true;
    try {
      const db = window.claude ? await window.claude.use('db') : null;
      S.claude = db ? 'linked' : 'unlinked';
      if (!db) return;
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
  function render() { renderTop(); renderPrep(); renderChecks(); renderDay(); renderWeek(); renderRing(); renderClaude(); renderDetails(); }

  /* Before a ring's first good connection, and whenever the chooser closes with no ring: the three things that keep
     a ring out of Chrome's list. */
  function renderPrep() {
    const sec = $('prepSec'); if (!sec) return;
    sec.hidden = S.locked || !hasBt() || B.ready || S.state === 'connecting' || S.state === 'unsupported' || (!!H.device.ok && !S.missed);
  }

  function renderTop() {
    const ready = B.ready, now = Date.now();
    $('ringName').textContent = H.device.name || 'your ring';
    const fresh = L.on && L.value && now - L.valueAt < 5000;
    const n = $('num');
    const big = fresh ? L.value : (L.value && now - L.valueAt < (L.on ? 60000 : 600000) ? L.value : null);
    n.firstChild.nodeValue = big ? String(big) : '--';
    n.classList.toggle('stale', !fresh);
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
    const b = S.battery;
    $('batt').textContent = b && ready ? 'Ring battery ' + b.level + '%' + (b.charging ? ', charging' : '') : '';
    $('bConnect').hidden = S.locked || ready || S.state === 'connecting';
    $('bConnect').disabled = S.state === 'connecting';
    $('bAll').hidden = S.locked || ready || S.state === 'connecting' || !hasBt();
    ['bLive', 'bSpo2', 'bFind'].forEach(id => { $(id).hidden = !ready; $(id).disabled = S.syncing || O.on; });
    $('bLive').textContent = L.on ? 'Stop live' : 'Live heart rate';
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

  function stat(label, value, unit) { const d = el('div', 'stat'); const b = el('b', null, value); if (unit) b.appendChild(el('small', null, ' ' + unit)); d.appendChild(b); d.appendChild(el('span', null, label)); return d; }
  function renderStats() {
    const m = summary(S.sel);
    const box = $('stats'); box.textContent = '';
    box.appendChild(stat('Resting', m.rest != null ? String(m.rest) : '–', m.rest != null ? 'bpm' : ''));
    box.appendChild(stat('Low to high', m.low != null ? m.low + '–' + m.high : '–', m.low != null ? 'bpm' : ''));
    box.appendChild(stat('Steps', comma(m.steps)));
    box.appendChild(stat('Miles', m.meters ? toMiles(m.meters).toFixed(1) : '0'));
  }
  function renderDay() {
    const s = S.sel, m = summary(s), x = H.days[s] || {};
    $('dayH').textContent = dayName(s);
    renderStats();
    const bits = [];
    if (x.hr) bits.push('Heart rate logged every ' + m.range + ' minutes');
    if (x.read) bits.push('read from the ring ' + whenText(x.read));
    if (m.rest != null) bits.push('resting is the lowest half hour of the log');
    if (!x.hr && s === todayS() && S.hrSet && S.hrSet.enabled === false) bits.push('The ring isn\'t logging heart rate on its own. Turn it on under The ring, below');
    if (!m.any) bits.push(B.ready ? 'Nothing from the ring for this day yet' : 'Connect your ring to fill this in');
    $('dayNote').textContent = bits.length ? bits.join(' · ') + '.' : '';
    drawDay(); drawSteps(); renderTable();
  }

  function renderWeek() {
    const box = $('days');
    if (box.contains(document.activeElement) && box.dataset.day === todayS()) { box.dataset.later = '1'; return; }   // not under a finger
    box.dataset.day = todayS(); box.dataset.later = ''; box.textContent = '';
    const t = todayS();
    for (let i = 0; i < 7; i++) {
      const s = addDays(t, -i), m = summary(s);
      const b = el('button', 'drow' + (s === S.sel ? ' on' : ''));
      b.type = 'button'; b.setAttribute('aria-pressed', s === S.sel ? 'true' : 'false');
      b.appendChild(el('span', 'dn', dayName(s)));
      b.appendChild(el('span', 'dv', m.n ? (m.rest != null ? 'Resting ' + m.rest + ' · ' : '') + m.low + '–' + m.high + ' bpm' : 'No heart rate'));
      b.appendChild(el('span', 'ds', m.steps ? comma(m.steps) + ' steps' : ''));
      b.addEventListener('click', ev => {
        S.sel = s; S.pinned = s !== todayS(); renderDay(); b.blur(); renderWeek();
        if (ev.detail === 0) { const on = $('days').querySelector('.drow.on'); if (on) on.focus(); }   // chosen with the keyboard: keep its place
      });
      box.appendChild(b);
    }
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
    $('autoLive').checked = !!H.prefs.autoLive;
    const auto = hasBt() && typeof navigator.bluetooth.getDevices === 'function' && (!B.dev || canWatch());
    $('autoNote').textContent = auto ? 'Reconnects by itself: on. While this page is open, it finds your ring whenever it\'s in range.'
      : 'Reconnects by itself: off. Chrome can do it once its Experimental Web Platform features are turned on.';
  }

  function renderClaude() {
    const sent = Object.keys(H.sent).map(k => H.sent[k].at).sort((a, b) => b - a)[0];
    $('claudeNote').textContent = S.claude === 'unlinked'
      ? 'This phone isn\'t linked to The Landing yet, so the ring\'s numbers stay on this phone. Open The Landing here and link this phone to send them to Claude.'
      : 'Each day\'s numbers go to Claude, sealed, with the rest of The Landing: the heart-rate log, resting heart rate, steps, and any live or blood oxygen readings. ' + (sent ? 'Last sent ' + whenText(sent) + '.' : 'Nothing sent yet.');
  }

  function renderDetails() {
    const box = $('details'); box.textContent = '';
    const line = (k, v) => { const p = el('div'); p.appendChild(el('b', null, k + ': ')); p.appendChild(document.createTextNode(v)); box.appendChild(p); };
    line('Ring', H.device.name || 'not connected yet');
    if (H.device.fw) line('Firmware', H.device.fw);
    if (H.device.hw) line('Hardware', H.device.hw);
    if (S.services.length) line('Offers', S.services.join(', '));
    if (H.device.synced) line('Logs last read', whenText(H.device.synced));
    if (S.log.length) { const d = el('details'); d.appendChild(el('summary', null, 'The last messages')); d.appendChild(el('pre', null, S.log.slice(-16).join('\n'))); box.appendChild(d); }
  }
  function detailsText() {
    const c = S.checks;
    const yes = k => (c[k] === true ? 'yes' : c[k] === false ? 'NO' : 'not yet');
    return ['The Landing · Health · ring details',
      'Ring: ' + (H.device.name || '(no name)') + (B.dev ? ' · id ' + String(B.dev.id).slice(0, 10) : ''),
      'Firmware: ' + (H.device.fw || '?') + ' · Hardware: ' + (H.device.hw || '?'),
      'Offers: ' + (S.services.join(', ') || '?'),
      'Checks: COLMI channel ' + yes('channel') + ' · clock ' + yes('clock') + ' · battery ' + yes('battery') + (S.battery ? ' (' + S.battery.level + '%)' : '')
        + ' · log setting ' + yes('setting') + (S.hrSet ? ' (' + (S.hrSet.enabled ? 'every ' + S.hrSet.minutes + ' min' : 'off') + ')' : '') + ' · logs ' + yes('logs') + ' · live ' + yes('live'),
      'Browser: ' + (navigator.userAgent || '').replace(/\s+/g, ' ').slice(0, 160),
      'Page build: ' + ((window.LandingApp && window.LandingApp.build) || '?'),
      'Last messages:', S.log.slice(-24).join('\n') || '(none)'].join('\n');
  }
  async function copyDetails() {
    const text = detailsText();
    try { await navigator.clipboard.writeText(text); toast('Copied. Paste it to Claude.'); $('copyBox').hidden = true; }
    catch (e) { const b = $('copyBox'); b.value = text; b.hidden = false; b.focus(); b.select(); toast('Select all and copy, then paste it to Claude.'); }
  }

  /* ---------- charts ---------- */
  const W = id => Math.max(200, Math.round($(id).parentElement.getBoundingClientRect().width));
  function niceTicks(lo, hi) {
    const span = hi - lo, step = span > 80 ? 20 : span > 40 ? 10 : 5;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
    return out;
  }

  function drawTrace() {
    const svg = $('trace'); svg.textContent = '';
    const pts = L.trace;
    const w = W('trace'), h = 84;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.appendChild(sv('line', { x1: 0, x2: w, y1: h - 0.5, y2: h - 0.5, class: 'chart-g' }));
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
  function drawDay() {
    const svg = $('dayChart'); svg.textContent = '';
    const m = summary(S.sel);
    const w = W('dayChart'), h = 210, padL = 34, padR = 8, padT = 10, padB = 24;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    const vals = m.pts.map(p => p[1]).concat(m.spot.map(p => p[1]));
    let lo = vals.length ? Math.min.apply(null, vals) : 50, hi = vals.length ? Math.max.apply(null, vals) : 100;
    lo = Math.floor((lo - 5) / 10) * 10; hi = Math.ceil((hi + 5) / 10) * 10; if (hi - lo < 30) hi = lo + 30;
    const X = min => padL + (min / 1440) * (w - padL - padR), Y = v => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
    DC.X = X; DC.Y = Y; DC.pts = m.pts; DC.spot = m.spot; DC.range = m.range; DC.padL = padL; DC.w = w; DC.h = h; DC.padB = padB; DC.padT = padT;
    niceTicks(lo, hi).forEach(v => {
      svg.appendChild(sv('line', { x1: padL, x2: w - padR, y1: Y(v), y2: Y(v), class: 'chart-g' }));
      const t = sv('text', { x: padL - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'chart-t' }); t.textContent = v; svg.appendChild(t);
    });
    [0, 6, 12, 18, 24].forEach(hr => {
      const t = sv('text', { x: X(hr * 60), y: h - 6, 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle', class: 'chart-t' });
      t.textContent = hr === 12 ? 'noon' : hourText(hr); svg.appendChild(t);
    });
    if (S.sel === todayS()) { const nx = X(minuteOf(new Date())); svg.appendChild(sv('line', { x1: nx, x2: nx, y1: padT, y2: h - padB, class: 'chart-now' })); }
    // the log, broken where readings are missing
    let d = '', prev = null;
    m.pts.forEach(p => { d += (prev !== null && p[0] - prev <= m.range * 3 ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1); prev = p[0]; });
    if (d) svg.appendChild(sv('path', { d: d, class: 'chart-l s1' }));
    m.pts.forEach((p, i) => {        // lone readings would be invisible as a line
      const before = m.pts[i - 1], after = m.pts[i + 1];
      if ((!before || p[0] - before[0] > m.range * 3) && (!after || after[0] - p[0] > m.range * 3)) svg.appendChild(sv('circle', { cx: X(p[0]), cy: Y(p[1]), r: 2.5, class: 'chart-pt s1' }));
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
    const a = near(DC.pts, Math.max(DC.range, 10)), b = near(DC.spot, 10);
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
    [0, 6, 12, 18].forEach(hr => { const l = sv('text', { x: padL + hr * slot + slot / 2, y: h - 6, 'text-anchor': 'middle', class: 'chart-t' }); l.textContent = hr === 12 ? 'noon' : hourText(hr); svg.appendChild(l); });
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
    let any = false;
    for (let hr = 0; hr < 24; hr++) {
      const v = m.pts.filter(p => p[0] >= hr * 60 && p[0] < hr * 60 + 60).map(p => p[1]).concat(m.spot.filter(p => p[0] >= hr * 60 && p[0] < hr * 60 + 60).map(p => p[1]));
      const st = steps[hr] || 0;
      if (!v.length && !st) continue;
      any = true;
      const tr = el('tr');
      tr.appendChild(el('th', null, hourText(hr)));
      tr.appendChild(el('td', null, v.length ? Math.min.apply(null, v) + '–' + Math.max.apply(null, v) + ' (avg ' + Math.round(sum(v) / v.length) + ')' : '–'));
      tr.appendChild(el('td', null, st ? comma(st) : '–'));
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
    $('bConnect').addEventListener('click', () => (B.dev && S.state === 'off' && H.device.id === B.dev.id ? connect() : pick(false)));
    $('bAll').addEventListener('click', () => pick(true));
    $('bLive').addEventListener('click', () => (L.on ? liveStop('') : liveStart()));
    $('bSpo2').addEventListener('click', oxygen);
    $('bFind').addEventListener('click', () => { write(R.build.find()).then(() => toast('Look for the green light on your ring.')).catch(e => say(explain(e), true)); });
    $('bHrSet').addEventListener('click', saveSetting);
    $('bWeek').addEventListener('click', () => sync(7));
    $('autoLive').addEventListener('change', e => { H.prefs.autoLive = !!e.target.checked; save(true); });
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
    if ('ResizeObserver' in window) { let last = 0; new ResizeObserver(() => { const w = document.body.clientWidth; if (w !== last) { last = w; renderDay(); drawTrace(); } }).observe(document.body); }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stopWatching(); if (L.on) liveStop('', true); return; }
      if (S.locked) return;
      if (!S.pinned) S.sel = todayS();
      if (B.ready) (Date.now() - S.lastSync > 10 * 60000 ? sync(2, true) : Promise.resolve()).then(() => { if (H.prefs.autoLive && !document.hidden) liveStart(); });
      else if (B.dev && S.state === 'off') { S.autoFails = 0; if (canWatch()) comeBack(false); else connect(true); }
      render();
    });
    window.addEventListener('pagehide', () => { if (L.on && B.tx) { try { B.tx.writeValueWithoutResponse(R.build.liveStop(R.LIVE.HEART_RATE)); } catch (e) { /* closing */ } } });
    window.addEventListener('landing-sync', () => { if (S.claude !== 'linked') send(); });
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
    if (dev) { adopt(dev); if (canWatch()) comeBack(true); else { say('Connecting to your ring…'); connect(true); } }
    else if (H.device.id) say('Tap Connect your ring to pick it up again.');
  }
  start();

  /* for the page's own checks; nothing here is needed by The Landing */
  window.LandingHealth = { summary: summary, docFor: docFor, history: () => H, state: () => S };
})();
