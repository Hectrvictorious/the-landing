/* The Landing — the phone app's engine.

   Inside Claude, the page keeps its notes in a private database. Out here it can't reach that, so this file gives
   the page the same kind of database, kept on this device: the last edition that arrived (the "base") plus
   everything tapped since (the "ops"). Taps show at once and are saved here first.

   Editions and taps travel as sealed envelopes: AES-GCM with a key that exists only on the owner's devices and in
   the owner's private Claude page. The key comes in the link that set this device up, after the #, and that part of a
   link never reaches a server. GitHub carries both ways. Each edition is read straight from the repository's
   "editions" branch, where the agent puts it. Taps are handed to the site's own workflow, which keeps them and puts
   them in the site's sealed copy, where the agent collects them (see "sending taps"). The public relay (ntfy.sh) is
   only read: an edition comes that way when GitHub can't take it, and another of the owner's apps sends its taps
   there. GitHub and the relay hold only ciphertext.

   Nothing personal is written in this file. */
(() => {
  'use strict';
  /* Health opened over The Landing's own page (page.js) uses that page's engine, so the two never sync at once. */
  try {
    const up = window.parent !== window ? window.parent : null;
    if (up && up.LandingHealthLayer && up.LandingApp && up.claude && up.location.origin === location.origin) {
      window.LandingApp = up.LandingApp; window.claude = up.claude;
      return;
    }
  } catch (e) { /* not inside the app's own page: run as usual */ }
  const TEST = window.__LANDING_TEST__ || null;
  const RELAY = (TEST && TEST.relay) || 'https://ntfy.sh/';
  const ARCHIVE = (TEST && TEST.archive) || 'data/sync.json';
  const EDITION = (TEST && TEST.edition) || 'https://raw.githubusercontent.com/Hectrvictorious/the-landing/editions/edition.json';
  const HANDOVER = 'https://api.github.com/repos/Hectrvictorious/the-landing/actions/workflows/site.yml/dispatches';
  const KEY_FORM = 'https://github.com/settings/personal-access-tokens/new?description=Lets%20the%20phone%20app%20hand%20over%20its%20sealed%20taps&target_name=Hectrvictorious&expires_in=none&actions=write&name=';
  const LS = 'tl.';
  const CHUNK = 2700;                 // payload bytes per envelope, so each relay message stays under 4 KB
  const ROOM = 60000;                 // characters of sealed taps in one handover (GitHub takes 65,535)
  const MIN = 6e4, HOUR = 36e5, DAY = 864e5;
  const enc = new TextEncoder(), dec = new TextDecoder();

  /* ---------- small helpers ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(LS + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(LS + k); } catch (e) { /* nothing to remove */ } }
  };
  const b64e = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const b64d = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const rid = n => b64e(crypto.getRandomValues(new Uint8Array(n || 12)));
  const clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  async function sha256hex(bytes) { const h = await crypto.subtle.digest('SHA-256', bytes); return Array.from(new Uint8Array(h), x => x.toString(16).padStart(2, '0')).join(''); }
  async function fetchT(url, opts, ms) { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 12000); try { return await fetch(url, Object.assign({ signal: ctl.signal }, opts || {})); } finally { clearTimeout(t); } }
  function concat(list) { let n = 0; list.forEach(b => { n += b.length; }); const out = new Uint8Array(n); let at = 0; list.forEach(b => { out.set(b, at); at += b.length; }); return out; }
  async function gunzip(u8) { const r = new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))); return new Uint8Array(await r.arrayBuffer()); }

  /* ---------- the key ---------- */
  const K = { raw: null, key: null, fp: '', topic: '', topic2: '' };
  async function setKey(raw) {
    const bytes = b64d(raw); if (bytes.length !== 32) throw new Error('bad key');
    K.key = await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    K.raw = raw;
    K.fp = (await sha256hex(bytes)).slice(0, 8);
    /* The two relay addresses this app reads. The first was once written in the site's public settings, and another of
       the owner's apps still sends its taps there. The second (December 2026) exists only where the key does and in the
       site's locked GitHub secret; an edition that GitHub can't take comes there. */
    K.topic = 'tl' + (await sha256hex(enc.encode('topic:' + raw))).slice(0, 22);
    K.topic2 = 'tl' + (await sha256hex(enc.encode('relay2:' + raw))).slice(0, 30);
  }
  /* What an envelope says in the clear is bound to its contents, so nobody can relabel or reorder the parts. */
  const aadOf = e => enc.encode(['L1', e.fp, e.id, e.k, e.ts, e.g, e.i, e.n].join('|'));
  async function sealPart(k, bytes, g, i, n, ts) {
    const env = { v: 1, fp: K.fp, id: g + '.' + i, k: k, ts: ts, g: g, i: i, n: n };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: aadOf(env) }, K.key, bytes);
    env.iv = b64e(iv); env.ct = b64e(new Uint8Array(ct));
    return env;
  }
  async function openPart(env) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(env.iv), additionalData: aadOf(env) }, K.key, b64d(env.ct))); }
  async function sealGroup(k, bytes, g, ts) {
    const n = Math.max(1, Math.ceil(bytes.length / CHUNK)); const out = [];
    for (let i = 0; i < n; i++) out.push(await sealPart(k, bytes.subarray(i * CHUNK, (i + 1) * CHUNK), g, i, n, ts));
    return out;
  }

  /* ---------- what this device holds ---------- */
  let BASE = null;       // the last edition that arrived: { sid, asOf, folded: [op ids], docs: { 'collection/id': {...} } }
  let OPS = [];          // taps not yet folded into an edition: { id, ts, w: set|upd|del, p: path, d: data }, and for this device's own: mine, sent (when GitHub last took it), n (how many times), here (when the site's copy first showed it)
  let GH = null;         // this device's GitHub key: { key, ok: when it last worked, no: { at, code } since GitHub turned it away }
  let SEEN = {};         // groups already opened: id -> when
  let DOCS = {};         // BASE.docs with OPS applied: what the page reads
  const PARTS = {};      // groups still arriving
  const BAD = {};        // groups that wouldn't open (kept for this visit only)
  const SEALED = {};     // own taps sealed ahead of time, so they can leave the moment the app is put away
  const GONE = {};       // taps let go since the app was opened
  const SY = { lastOk: 0, polling: false, sending: false, tapped: 0, sentAt: 0, backoff: 0, refused: 0, heard: 0, copy: {}, copyAt: 0, trouble: null, noRoom: false, err: '' };
  const listeners = new Set();

  function merge(a, b) { Object.keys(b).forEach(k => { const v = b[k]; if (isObj(v) && isObj(a[k])) merge(a[k], v); else a[k] = clone(v); }); return a; }
  function applyOp(docs, o) {
    if (o.w === 'set') docs[o.p] = clone(o.d) || {};
    else if (o.w === 'upd') { if (docs[o.p]) merge(docs[o.p], o.d || {}); }
    else if (o.w === 'del') delete docs[o.p];
  }
  /* Which taps this device still holds on to. A tap is let go when an edition says it is in, and one from another
     device after two weeks in any case. One of this device's own never goes just for being old, sent or not: only when
     the site's copy has shown it and an edition made at least a day after that is here, so a run has had it and only
     the word of it was missed. A ring day is always sent whole, so the newest one replaces those before it. */
  const wholeDay = o => o.mine && o.w === 'set' && o.p.lastIndexOf('ring/', 0) === 0;
  function tidy() {
    const folded = new Set((BASE && BASE.folded) || []), asOf = Date.parse((BASE && BASE.asOf) || '') || 0, now = Date.now(), newest = {};
    OPS.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
    OPS.forEach(o => { if (wholeDay(o)) newest[o.p] = o.id; });
    OPS = OPS.filter(o => {
      const past = now - o.ts > 14 * DAY && (!o.mine || (o.here && asOf > o.here + DAY));
      if (!folded.has(o.id) && !past && (!wholeDay(o) || newest[o.p] === o.id)) return true;
      GONE[o.id] = 1; delete SEALED[o.id]; return false;
    });
  }
  function rebuild() {
    const docs = clone((BASE && BASE.docs) || {});
    tidy();
    OPS.forEach(o => { try { applyOp(docs, o); } catch (e) { /* skip one bad op */ } });
    DOCS = docs;
  }
  /* The app can be open twice on one device (its own window and a browser tab), each with the list in memory. So
     before the list is written back, whatever the other one added is taken in. */
  function saveOps() {
    const have = new Set(OPS.map(o => o.id)), there = store.get('ops', []);
    const more = Array.isArray(there) ? there.filter(o => isObj(o) && !have.has(o.id) && !GONE[o.id]) : [];
    if (more.length) { OPS = OPS.concat(more); rebuild(); }
    SY.noRoom = !store.set('ops', OPS);
  }
  function save(what) {
    if (!what || what === 'base') { if (!store.set('base', BASE)) SY.err = 'This device is out of room to save the page.'; }
    if (!what || what === 'ops') saveOps();
    if (!what || what === 'seen') store.set('seen', SEEN);
  }
  let noteT = 0;
  function notify() { clearTimeout(noteT); noteT = setTimeout(() => { listeners.forEach(fn => { try { fn(); } catch (e) { /* one listener must not stop the rest */ } }); try { window.dispatchEvent(new Event('landing-sync')); } catch (e) { /* older browsers */ } }, 0); }

  /* ---------- the database the page talks to (same shape as the one inside Claude) ---------- */
  const META = { fromCache: false, hasPendingWrites: false };
  const snapDoc = path => { const v = DOCS[path]; const data = v === undefined ? undefined : Object.freeze(clone(v)); return { id: path.split('/').pop(), exists: v !== undefined, data: () => data, metadata: META }; };
  const PATH_OK = /^[A-Za-z0-9_.~:@+-]{1,200}$/;
  function checkPath(path, even) {
    const seg = String(path).split('/');
    if ((seg.length % 2 === 0) !== even || !seg.every(s => PATH_OK.test(s) && s !== '.' && s !== '..')) throw new TypeError((even ? 'document' : 'collection') + ' path is not valid: ' + path);
  }
  let lastTs = 0;
  function write(w, path, data) {
    lastTs = Math.max(Date.now(), lastTs + 1);       // no two alike, because taps are put in order by it, here and at the agent
    const o = { id: rid(12), ts: lastTs, w: w, p: path, mine: true };
    if (w !== 'del') o.d = clone(data);
    applyOp(DOCS, o); OPS.push(o); tidy(); save('ops'); notify();
    seal(o).then(sendSoon, sendSoon);
  }
  function docRef(path) {
    checkPath(path, true);
    return {
      id: path.split('/').pop(), path: path,
      get: async () => snapDoc(path),
      set: async data => { if (!isObj(data)) throw { code: 'invalid_argument', message: 'a document is an object' }; write('set', path, data); },
      update: async data => { if (!isObj(data) || DOCS[path] === undefined) throw { code: 'invalid_argument', message: 'no such document' }; write('upd', path, data); },
      delete: async () => { if (DOCS[path] !== undefined) write('del', path); },
      onSnapshot: next => { const fn = () => next(snapDoc(path)); listeners.add(fn); setTimeout(fn, 0); return () => listeners.delete(fn); },
      collection: p => colRef(path + '/' + p)
    };
  }
  function colRef(path, q) {
    checkPath(path, false);
    q = q || { where: [], order: null, limit: 0 };
    const depth = path.split('/').length + 1;
    const cmp = (x, op, v) => (op === '==' ? x === v : op === '!=' ? x !== v : op === '<' ? x < v : op === '<=' ? x <= v : op === '>' ? x > v : op === '>=' ? x >= v
      : op === 'in' ? Array.isArray(v) && v.indexOf(x) >= 0 : op === 'not-in' ? Array.isArray(v) && v.indexOf(x) < 0 : op === 'array-contains' ? Array.isArray(x) && x.indexOf(v) >= 0 : false);
    const run = () => {
      let rows = Object.keys(DOCS).filter(p => p.lastIndexOf(path + '/', 0) === 0 && p.split('/').length === depth).sort().map(p => ({ p: p, d: DOCS[p] }));
      q.where.forEach(w => { rows = rows.filter(r => cmp(r.d[w[0]], w[1], w[2])); });
      if (q.order) {
        const f = q.order[0], dir = q.order[1] === 'desc' ? -1 : 1;
        rows.sort((a, b) => { const x = a.d[f], y = b.d[f]; if (x === undefined && y === undefined) return 0; if (x === undefined) return 1; if (y === undefined) return -1; return (x < y ? -1 : x > y ? 1 : 0) * dir; });
      }
      if (q.limit) rows = rows.slice(0, q.limit);
      const docs = rows.map(r => snapDoc(r.p));
      return { docs: docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: META };
    };
    return {
      path: path,
      where: (f, op, v) => colRef(path, { where: q.where.concat([[f, op, v]]), order: q.order, limit: q.limit }),
      orderBy: (f, dir) => colRef(path, { where: q.where, order: [f, dir || 'asc'], limit: q.limit }),
      limit: n => colRef(path, { where: q.where, order: q.order, limit: n }),
      get: async () => run(),
      onSnapshot: next => { const fn = () => next(run()); listeners.add(fn); setTimeout(fn, 0); return () => listeners.delete(fn); },
      doc: id => docRef(path + '/' + (id || rid(15))),
      add: async data => { const r = docRef(path + '/' + rid(15)); await r.set(data); return r; }
    };
  }
  const db = { doc: docRef, collection: p => colRef(p) };

  /* ---------- sending taps ----------
     Since December 16, 2026 the relay turns away anything a web page posts, so taps go through GitHub, whose interface
     answers any page that brings a key. Starting the site's workflow with the sealed taps as its input hands them over:
     that job keeps them on the "taps" branch (tools/take_taps.py) and publishes them in the site's sealed copy. GitHub
     says at once whether it took them, and a few minutes later the copy shows that they arrived. A tap stays in OPS
     until an edition says the agent has it, so whatever goes wrong on the way, it is still here to go again. */
  async function seal(o) {
    if (!SEALED[o.id]) SEALED[o.id] = await sealGroup('o', enc.encode(JSON.stringify({ id: o.id, ts: o.ts, w: o.w, p: o.p, d: o.d })), o.id, o.ts);
    return SEALED[o.id];
  }
  const AGAIN = [20 * MIN, HOUR, 3 * HOUR];           // how long a tap GitHub took may be missing from the copy before it goes again
  const HOLD_OFF = [MIN, 5 * MIN, 15 * MIN, HOUR];    // how long to wait when GitHub says not now
  const APART = 2 * MIN;                              // while the app is in use, one handover at most in this time
  const QUIET = 15000;                                // and only this long after the last tap, so a run of taps goes together
  /* The agent turns away a tap older than so many days (15, unless the edition says otherwise), and it may miss a day.
     Handing over one that is nearly that old could lose it, so it waits here until the agent takes older ones. So do
     the taps on a document that only such a tap creates: without it they would be turned away as well. */
  function tooOld(o, now) {
    const old = x => now - x.ts > (((BASE && BASE.tapDays) || 15) - 2) * DAY;
    return old(o) || OPS.some(x => x.mine && x.w === 'set' && x.p === o.p && x.ts < o.ts && old(x));
  }
  function due(o, now) {
    if (!o.mine || tooOld(o, now) || SY.copy[o.id]) return false;
    return !o.sent || SY.copyAt > o.sent + AGAIN[Math.min(o.n || 1, AGAIN.length) - 1];
  }
  const lost = o => o.mine && !o.here && o.n > AGAIN.length && SY.copyAt > o.sent + AGAIN[0];      // GitHub took it time and again, and the copy never showed it
  const waiting = () => { const now = Date.now(); return OPS.filter(o => o.mine && (!o.sent || due(o, now) || lost(o))); };
  const refused = () => !!(GH && GH.no && (!GH.ok || Date.now() - GH.no.at > HOUR));      // a key that worked before gets an hour's doubt
  function trouble(code) { SY.trouble = { at: SY.trouble ? SY.trouble.at : Date.now(), last: Date.now(), code: code }; store.set('trouble', SY.trouble); }
  function calm() { SY.trouble = null; SY.refused = 0; SY.backoff = 0; store.del('trouble'); }
  let sendT = 0;
  const sendAt = () => Math.max(SY.tapped + QUIET, SY.sentAt + APART);
  function sendSoon() {
    clearTimeout(sendT); SY.tapped = Date.now();
    if (document.hidden) deliver(); else sendT = setTimeout(deliver, sendAt() - Date.now());
  }
  async function deliver() {
    if (SY.sending || !K.key || !GH) return;
    if (Date.now() >= SY.backoff) {
      SY.sending = true;
      try { while (await handOver()) notify(); }
      catch (e) { if (Date.now() - SY.heard < APART) trouble('silent'); }      // no signal, unless GitHub's other pages do answer
      SY.sending = false; notify();
    }
    if (Date.now() < SY.backoff) { clearTimeout(sendT); sendT = setTimeout(deliver, SY.backoff - Date.now() + 300); }
  }
  /* One handover: as many due taps as fit, oldest first. True means there may be more to hand over. Nothing here waits
     before the request when the taps are sealed already, so it still gets out as the app is being put away. */
  async function handOver() {
    const now = Date.now(), ids = new Set(), envs = [], gh = GH; let room = ROOM;
    for (const o of OPS.slice()) {
      if (!due(o, now)) continue;
      const mine = SEALED[o.id] || await seal(o), size = JSON.stringify(JSON.stringify(mine)).length;
      if (size > ROOM) continue;                      // too big to hand over at all; the agent would turn it away as well
      if (size > room) break;
      room -= size; ids.add(o.id); envs.push(...mine);
    }
    if (!ids.size) return false;
    SY.sentAt = now;
    const r = await fetchT(HANDOVER, {
      method: 'POST', keepalive: document.hidden, credentials: 'omit',
      headers: { Authorization: 'Bearer ' + gh.key, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main', inputs: { taps: JSON.stringify(envs) } })
    }, 20000);
    if (!GH || GH.key !== gh.key) return !!GH;        // the key was changed meanwhile: what this one said no longer counts
    if (r.ok) {
      OPS.forEach(o => { if (ids.has(o.id)) { o.sent = Date.now(); o.n = (o.n || 0) + 1; delete SEALED[o.id]; } });
      save('ops'); GH = { key: gh.key, ok: Date.now() }; store.set('gh', GH); calm();
      return true;
    }
    let said = ''; try { said = String((await r.json()).message || ''); } catch (e) { /* no reason given */ }
    const rest = (Number(r.headers.get('retry-after')) || 0) * 1000;
    const busy = r.status === 429 || (r.status === 403 && (rest > 0 || r.headers.get('x-ratelimit-remaining') === '0' || /rate limit|abuse/i.test(said)));
    const no = !busy && (r.status === 401 || r.status === 403 || r.status === 404);
    if (no) { GH.no = { at: GH.no ? GH.no.at : Date.now(), code: r.status }; store.set('gh', GH); }
    trouble(r.status);
    SY.backoff = Date.now() + Math.max(rest, no ? HOUR : HOLD_OFF[Math.min(SY.refused, HOLD_OFF.length - 1)]); SY.refused++;
    return false;
  }
  /* The GitHub key is pasted in once and stays on this device. Only the kind made for one repository is taken: the
     older kind opens everything its owner has. Says what was wrong with it, or nothing. */
  function takeKey(text) {
    const m = /github_pat_[A-Za-z0-9_]{20,250}/.exec(String(text || ''));
    if (!m) return /\bgh[a-z]_[A-Za-z0-9]{20,}/.test(String(text || '')) ? 'wide' : String(text || '').trim() ? 'other' : 'none';
    GH = { key: m[0] }; store.set('gh', GH); store.del('later'); calm(); deliver();
    return '';
  }
  /* Until December 2026 sealed taps also waited in an outbox of their own, and the app let go of its own taps after
     two weeks, sent or not. Any that only the outbox still has, from the day the relay stopped taking them, come back. */
  async function rescue() {
    const out = store.get('out', null), groups = {};
    if (Array.isArray(out)) out.forEach(e => { if (validEnv(e) && e.k === 'o' && e.ts > Date.UTC(2026, 11, 16, 16)) (groups[e.g] = groups[e.g] || {})[e.i] = e; });
    for (const g of Object.keys(groups)) {
      const parts = groups[g], n = Object.keys(parts).length;
      if (n !== parts[Object.keys(parts)[0]].n || OPS.some(o => o.id === g)) continue;
      try {
        const bufs = []; for (let i = 0; i < n; i++) bufs.push(await openPart(parts[i]));
        const o = JSON.parse(dec.decode(concat(bufs)));
        if (validOp(o) && o.id === g) OPS.push({ id: o.id, ts: o.ts, w: o.w, p: o.p, d: o.d, mine: true });
      } catch (e) { /* not one of ours */ }
    }
  }

  /* ---------- receiving ---------- */
  const VALID_W = { set: 1, upd: 1, del: 1 };
  const validOp = o => isObj(o) && typeof o.id === 'string' && o.id.length <= 40 && Number.isFinite(o.ts) && VALID_W[o.w] === 1 && typeof o.p === 'string' && o.p.length < 300 && (o.w === 'del' || isObj(o.d));
  const validBase = b => isObj(b) && typeof b.sid === 'string' && typeof b.asOf === 'string' && isObj(b.docs) && (b.folded === undefined || Array.isArray(b.folded));
  const validEnv = e => isObj(e) && e.v === 1 && e.fp === K.fp && (e.k === 'o' || e.k === 's') && typeof e.g === 'string' && e.g.length >= 8 && e.g.length <= 40 && e.id === e.g + '.' + e.i
    && Number.isInteger(e.ts) && Number.isInteger(e.i) && Number.isInteger(e.n) && e.n >= 1 && e.n <= 400 && e.i >= 0 && e.i < e.n && typeof e.iv === 'string' && typeof e.ct === 'string' && e.ct.length <= 8000;
  async function ingest(list) {
    let baseNew = false, opsNew = false;
    for (const e of list || []) {
      if (!validEnv(e) || SEEN[e.g] || BAD[e.g]) continue;
      const grp = PARTS[e.g] || (PARTS[e.g] = { k: e.k, n: e.n, ts: e.ts, parts: {} });
      if (grp.n !== e.n || grp.k !== e.k || grp.ts !== e.ts) continue;
      grp.parts[e.i] = e;
      if (Object.keys(grp.parts).length < grp.n) continue;
      delete PARTS[e.g];
      try {
        const bufs = []; for (let i = 0; i < grp.n; i++) bufs.push(await openPart(grp.parts[i]));
        if (grp.k === 's') {
          const base = JSON.parse(dec.decode(await gunzip(concat(bufs))));
          if (validBase(base) && (!BASE || base.asOf > BASE.asOf)) { BASE = base; baseNew = true; }
        } else {
          const o = JSON.parse(dec.decode(concat(bufs)));
          if (validOp(o) && o.id === e.g && !OPS.some(x => x.id === o.id) && !(BASE && (BASE.folded || []).indexOf(o.id) >= 0)) { OPS.push({ id: o.id, ts: o.ts, w: o.w, p: o.p, d: o.d }); opsNew = true; }
        }
        SEEN[e.g] = Date.now();
      } catch (err) { BAD[e.g] = 1; }
    }
    if (baseNew || opsNew) {
      const cut = Date.now() - 12 * DAY; Object.keys(SEEN).forEach(g => { if (SEEN[g] < cut) delete SEEN[g]; });
      rebuild(); if (baseNew) save('base'); save('ops'); save('seen'); notify();
    }
    return baseNew || opsNew;
  }
  async function poll() {
    if (!K.key || SY.polling) return;
    SY.polling = true;
    const envs = []; let heard = false;
    for (const topic of [K.topic2, K.topic]) {
      try {
        const r = await fetchT(RELAY + topic + '/json?poll=1&since=12h', { cache: 'no-store' }, 15000);
        if (!r.ok) continue;
        heard = true;
        (await r.text()).split('\n').forEach(line => { if (!line.trim()) return; try { const m = JSON.parse(line); if (m.event === 'message' && m.message) envs.push(JSON.parse(m.message)); } catch (e) { /* not ours */ } });
      } catch (e) { /* offline */ }
    }
    try { if (heard) { await ingest(envs); SY.lastOk = Date.now(); store.set('ok', SY.lastOk); } } catch (e) { /* keep what we have */ }
    SY.polling = false; notify();
  }
  /* The agent puts each new edition, sealed, on the repository's "editions" branch, and GitHub serves that file to
     anyone within about five minutes. Reading it there needs nothing else to happen first: not the site being
     published again, and not the relay. Only editions are taken from it. */
  async function loadEdition() {
    if (!K.key) return;
    try {
      const r = await fetchT(EDITION, { cache: 'no-cache' }, 15000);
      SY.heard = Date.now();                          // there is a connection, whatever the answer was
      if (!r.ok) return;
      const j = await r.json();
      await ingest(Array.isArray(j && j.events) ? j.events.filter(e => isObj(e) && e.k === 's') : []);
    } catch (e) { /* offline, or no edition yet */ }
  }
  /* The site's sealed copy of the newest editions and the recent taps. The agent collects taps from it, so a tap of
     ours that it shows has arrived. (With no signal the service worker answers with the copy it kept, and that one
     says nothing about what is missing: hence copyAt only when the edition was reached a moment ago.) */
  async function loadArchive() {
    if (!K.key) return;
    try {
      const r = await fetchT(ARCHIVE, { cache: 'no-store' }, 15000);
      if (!r.ok) return;
      const j = await r.json(); const evs = Array.isArray(j && j.events) ? j.events : [];
      const parts = {}, copy = {}; let news = false;
      evs.forEach(e => { if (validEnv(e) && e.k === 'o') { (parts[e.g] = parts[e.g] || {})[e.i] = 1; if (Object.keys(parts[e.g]).length === e.n) copy[e.g] = 1; } });
      SY.copy = copy; if (Date.now() - SY.heard < MIN) SY.copyAt = Date.now();
      OPS.forEach(o => { if (o.mine && !o.here && copy[o.id]) { o.here = Date.now(); news = true; } });
      if (news) { save('ops'); notify(); }
      await ingest(evs);
    } catch (e) { /* offline, or no copy yet */ }
  }
  let syncing = null;
  function sync() {
    if (!syncing) syncing = (async () => {
      await loadEdition(); await loadArchive();
      if (Date.now() >= sendAt()) await deliver();
      await poll();
    })().catch(() => {}).then(() => { syncing = null; });
    return syncing;
  }

  /* ---------- reading aloud and speaking a note, with the phone's own voices ---------- */
  const tts = ('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window) ? (() => {
    let cb = null, run = 0;
    const emit = s => { if (cb) { try { cb({ state: s }); } catch (e) { /* listener's problem */ } } };
    return {
      speak(text) {
        return new Promise(resolve => {
          const mine = ++run;
          try { speechSynthesis.cancel(); } catch (e) { /* nothing was playing */ }
          const bits = String(text || '').match(/[^.!?]+[.!?]*\s*/g) || [];
          if (!bits.length) { resolve(); return; }
          emit('speaking');
          const next = i => {
            if (mine !== run) { resolve(); return; }
            if (i >= bits.length) { emit('idle'); resolve(); return; }
            const u = new SpeechSynthesisUtterance(bits[i]); u.lang = 'en-US';
            u.onend = () => next(i + 1); u.onerror = () => { if (mine === run) emit('idle'); resolve(); };
            speechSynthesis.speak(u);
          };
          next(0);
        });
      },
      stop() { run++; try { speechSynthesis.cancel(); } catch (e) { /* already quiet */ } emit('idle'); },
      onState(fn) { cb = fn; }
    };
  })() : null;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const dictation = SR ? (() => {
    let rec = null, onFinal = null, onState = null;
    const st = s => { if (onState) { try { onState({ state: s }); } catch (e) { /* listener's problem */ } } };
    return {
      start() {
        return new Promise((resolve, reject) => {
          try {
            rec = new SR(); rec.lang = 'en-US'; rec.continuous = true; rec.interimResults = false;
            rec.onresult = ev => { for (let i = ev.resultIndex; i < ev.results.length; i++) { if (ev.results[i].isFinal && onFinal) onFinal({ text: String(ev.results[i][0].transcript || '').trim() }); } };
            rec.onstart = () => { st('listening'); resolve(); };
            rec.onend = () => st('idle');
            rec.onerror = e => { st('idle'); reject({ code: e && (e.error === 'not-allowed' || e.error === 'service-not-allowed') ? 'not_granted' : 'unavailable' }); };
            rec.start();
          } catch (e) { reject({ code: 'unavailable' }); }
        });
      },
      stop() { return new Promise(resolve => { try { if (rec) rec.stop(); } catch (e) { /* not running */ } resolve(); }); },
      onFinal(fn) { onFinal = fn; }, onPartial() {}, onState(fn) { onState = fn; }
    };
  })() : null;

  /* ---------- the card at the top of Today ----------
     Shows up only when taps can't leave: until this device has its GitHub key, when GitHub turns the key away, and when
     something has kept them here for a day. The page itself (page.js) is left alone; this is one element above it. */
  const CARD = { batch: null, asked: false, said: '', html: '', typed: 0 };       // batch: the taps that were waiting when a key was pasted
  const fDay = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), fNow = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const taps = n => n + (n === 1 ? ' tap' : ' taps');
  const here = () => (WHERE.android ? 'this phone' : 'this device');
  const OPENED = Date.now();
  /* What keeps taps from leaving, in words that say where to look; and whether that has gone on for a day. */
  const reason = () => (SY.trouble.code === 'silent' ? 'GitHub gives no answer when the app hands taps over, though editions still arrive.' : 'GitHub answers "' + SY.trouble.code + '" when the app hands taps over.');
  function stuck() {
    const t = SY.trouble;
    if (OPS.some(lost)) return 'GitHub takes the taps, but they never show up in the site\'s sealed copy.';
    return t && t.last > OPENED && Date.now() - t.at > DAY ? reason() : '';
  }
  function problem() {
    if (SY.noRoom) return 'This device is out of room to save your taps.';
    if (SY.err || !waiting().length) return SY.err;
    return !GH || refused() ? 'Your taps need one step on GitHub before they can leave. It\'s at the top of Today.' : stuck() ? 'Your taps can\'t leave right now. The top of Today says why.' : '';
  }
  function cardHtml() {
    const wait = waiting(), n = wait.length, p = t => '<p>' + t + '</p>', btn = (what, text, cls) => '<button class="btn small ' + (cls || '') + '" type="button" data-tap="' + what + '">' + text + '</button>';
    const safe = () => (n === 1 ? 'One tap is safe on ' + here() + ', from ' : 'All ' + taps(n) + ' are safe on ' + here() + ', the oldest from ') + fDay.format(new Date(wait[0].ts)) + '.';
    if (CARD.batch && GH && !refused()) {
      const now = Date.now(), mine = OPS.filter(o => CARD.batch.has(o.id)), able = mine.filter(o => !tooOld(o, now)), all = CARD.batch.size - (mine.length - able.length);
      const kept = all < CARD.batch.size ? p('Kept here for now, because the morning run can\'t take any that old yet: ' + taps(CARD.batch.size - all) + '.') : '', ok = '<div class="row">' + btn('done', 'OK') + '</div>';
      if (able.some(o => !o.sent)) return SY.sending ? p('<b>Sending ' + taps(all) + '…</b>')
        : SY.trouble ? p('<b>Your taps are still here.</b>') + p('GitHub didn\'t take them yet, and the app keeps trying. ' + reason()) + '<div class="row">' + btn('again', 'Try again now') + '</div>'
        : p('<b>The key is saved.</b>') + p('Your taps go as soon as there\'s a signal.');
      if (able.some(o => !o.here)) return p('<b>GitHub has ' + (all === 1 ? 'your tap' : 'all ' + taps(all)) + '.</b>') + p('In a few minutes Claude can pick them up. You can close the app.') + kept + ok;
      return p('<b>' + (all === 1 ? 'Your tap' : all ? 'All ' + taps(all) : 'The key') + (all ? ' arrived.' : ' is saved.') + '</b>') + p('Claude reads your taps at the next pass. From now on they go by themselves.') + kept + ok;
    }
    if (!n) return '';
    if (!GH || refused()) {
      if (Date.now() - store.get('later', 0) < 20 * HOUR) return p('<b>' + taps(n) + ' can\'t leave ' + here() + ' yet.</b>') + '<div class="row">' + btn('show', 'Show me the step') + '</div>';
      const why = !GH ? p('<b>Your taps need one step on GitHub.</b>') + p('The service that carried them stopped taking messages from web apps on December 16. GitHub can carry them, the way it already brings your editions. ' + safe())
        : p('<b>GitHub turned the key away.</b>') + p((GH.no.code === 401 ? 'It was deleted, or it has run out. A new one fixes it. ' : 'It isn\'t allowed to start this app\'s jobs. Most likely the-landing wasn\'t picked in step 2. If it was, look further down that form: Actions should say Read and write. ') + safe());
      return why + '<ol class="howto"><li>Tap <b>Open GitHub</b>, and sign in if it asks. The form comes mostly filled in.</li><li>Under Repository access, choose <b>Only select repositories</b>, then pick <b>the-landing</b>.</li><li>Tap <b>Generate token</b>, and once more if it asks. Copy the key it shows.</li><li>Come back here and tap <b>Paste the key</b>.</li></ol>' +
        '<div class="row"><a class="btn small' + (CARD.asked ? '' : ' primary') + '" href="' + KEY_FORM.replace(/&/g, '&amp;') + 'The%20Landing%20taps" target="_blank" rel="noopener" data-tap="open">Open GitHub</a>' + btn('paste', 'Paste the key', CARD.asked ? 'primary' : '') + btn('later', 'Later', 'quiet') + '</div>' +
        (CARD.said ? '<div class="linkbox"><input type="text" id="tapKey" placeholder="Paste the key here" aria-label="Paste the key here" autocomplete="off" autocapitalize="off" spellcheck="false"></div>' + p(CARD.said === 'wide' ? 'That\'s the older kind of key, which opens much more than this needs. Make one with the Open GitHub button.' : CARD.said === 'other' ? 'That isn\'t the key. The right one starts with github_pat_. On GitHub, tap the copy button beside it, then paste again.' : 'Press and hold the box, then choose Paste.') : '') +
        '<p class="meta">You do this once. The key can only start and stop this app\'s own jobs on GitHub. It can\'t change any code or open anything private, and only ' + here() + ' keeps it.</p>';
    }
    if (!stuck()) return '';
    return p('<b>Your taps can\'t leave ' + here() + ' right now.</b>') + p(safe() + ' The app keeps trying.') + p('Tell Claude this, so it can find what broke: ' + stuck()) + '<div class="row">' + btn('again', 'Try again now') + '</div>';
  }
  function drawCard() {
    const home = document.getElementById('view-today'); if (!home) return;
    const html = cardHtml(); let el = document.getElementById('tapCard');
    if (html === CARD.html && !!el === !!html) return;
    CARD.html = html;
    if (!html) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'tapCard'; el.className = 'notice'; el.setAttribute('role', 'status');
      el.addEventListener('click', onCard); el.addEventListener('change', e => give(e.target.value));
      el.addEventListener('input', e => { const n = e.target.value.length, pasted = n - CARD.typed > 15; CARD.typed = n; if (pasted) give(e.target.value); });
      home.insertBefore(el, home.firstChild);
    }
    el.innerHTML = html; CARD.typed = 0;
  }
  async function onCard(ev) {
    const b = ev.target.closest('[data-tap]'), what = b ? b.dataset.tap : '';
    if (what === 'open') {                            // the link opens by itself, and pasting is next. GitHub wants every key to have a name of its own
      b.href = KEY_FORM + encodeURIComponent('The Landing taps, ' + fNow.format(new Date()).replace(/\s/g, ' '));
      CARD.asked = true; setTimeout(drawCard, 300); return;
    }
    else if (what === 'later') store.set('later', Date.now());
    else if (what === 'show') store.del('later');
    else if (what === 'done') CARD.batch = null;
    else if (what === 'again') { CARD.batch = new Set(waiting().map(o => o.id)); OPS.forEach(o => { if (lost(o)) o.sent = 0; }); SY.backoff = 0; deliver(); }
    else if (what === 'paste') { let text = ''; try { text = await navigator.clipboard.readText(); } catch (e) { /* not allowed: the box is for pasting by hand */ } give(text); return; }
    else return;
    drawCard();
  }
  function give(text) {
    const batch = new Set(waiting().map(o => o.id));
    CARD.said = takeKey(text); if (!CARD.said) { CARD.batch = batch; CARD.asked = false; }
    drawCard();
  }

  /* ---------- linking this device ----------
     The key normally arrives in the address, after "#join=". It can also arrive late: the address changes while the
     page is already open, another tab or window on this phone gets linked, or the owner pastes the link into the page. */
  function keyIn(text) {
    let s = String(text || ''); try { s = decodeURIComponent(s); } catch (e) { /* use it as it came */ }
    const m = /join=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(s) || /^\s*([A-Za-z0-9_-]{43})\s*$/.exec(s);
    return m ? m[1] : null;
  }
  function adopt(raw) { if (store.get('key', null) !== raw) { wipe(); store.set('key', raw); } }
  function cleanAddress() { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* the link stays in the bar; harmless */ } }
  function linkFrom(text) {
    const k = keyIn(text); if (!k) return false;
    cleanAddress();
    if (k !== K.raw) { adopt(k); location.reload(); }
    return true;
  }

  /* ---------- start ---------- */
  function wipe() { ['base', 'ops', 'out', 'seen', 'ok', 'moved', 'trouble', 'later'].forEach(k => store.del(k)); BASE = null; OPS = []; SEEN = {}; DOCS = {}; }
  async function boot() {
    if (!(window.crypto && crypto.subtle && crypto.getRandomValues && window.DecompressionStream)) return null;
    const fromLink = keyIn(location.hash);
    if (fromLink) { adopt(fromLink); cleanAddress(); }
    const raw = store.get('key', null);
    if (!raw) return null;
    try { await setKey(raw); } catch (e) { store.del('key'); return null; }
    BASE = store.get('base', null); OPS = store.get('ops', []); SEEN = store.get('seen', {}); SY.lastOk = store.get('ok', 0);
    GH = store.get('gh', null); SY.trouble = store.get('trouble', null);
    if (!validBase(BASE)) BASE = null;
    if (!Array.isArray(OPS)) OPS = []; if (!isObj(SEEN)) SEEN = {};
    if (!isObj(GH) || typeof GH.key !== 'string') GH = null; if (!isObj(SY.trouble)) SY.trouble = null;
    await rescue(); rebuild(); store.del('out'); store.del('moved'); save('ops');
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* the browser decides what to clear when the phone is full */ }
    listeners.add(drawCard); drawCard();
    setTimeout(sync, 50);
    document.addEventListener('visibilitychange', () => { if (document.hidden) deliver(); else sync(); });
    window.addEventListener('online', sync);
    setInterval(() => { if (!document.hidden) sync(); }, 60000);
    return db;
  }
  const ready = boot().catch(() => null);
  ready.then(() => {
    window.addEventListener('hashchange', () => { linkFrom(location.hash); });
    window.addEventListener('storage', e => {
      if (e.key === LS + 'gh') { GH = store.get('gh', null); notify(); return; }      // the GitHub key was pasted in another window of the app
      if (e.key !== LS + 'key') return;
      let v = null; try { v = JSON.parse(e.newValue); } catch (err) { /* removed */ }
      if (v !== K.raw) location.reload();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && store.get('key', null) !== K.raw) location.reload(); });
  });
  const UA = navigator.userAgent || '';
  const WHERE = {
    android: /Android/i.test(UA),
    browser: /EdgA\//.test(UA) ? 'Edge' : /SamsungBrowser\//.test(UA) ? 'Samsung Internet' : /Firefox\//.test(UA) ? 'Firefox' : /OPR\//.test(UA) ? 'Opera' : /Chrome\//.test(UA) ? 'Chrome' : '',
    installed: !!((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone)
  };
  const HOME = () => location.pathname.replace(/index\.html$/, '');
  const BUILD = ((document.querySelector('meta[name="landing-build"]') || {}).content || '').trim();

  /* New versions arrive by themselves: the service worker fetches the new build, then this page reloads once
     (never in the middle of typing, and at most twice in two minutes). */
  if ('serviceWorker' in navigator && !(TEST && TEST.noSW)) {
    const mine = 'landing-' + BUILD; let reloading = false;
    const reload = () => {
      if (reloading) return;
      const now = Date.now(); const recent = store.get('swReloads', []).filter(t => now - t < 120000);
      if (recent.length >= 2) return;
      recent.push(now); store.set('swReloads', recent); reloading = true; location.reload();
    };
    const consider = v => {
      if (!v || !BUILD || v === mine) return;
      const el = document.activeElement; const typing = !!(el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && el.value);
      if (document.hidden || !typing) reload();
    };
    const hello = () => { try { const c = navigator.serviceWorker.controller; if (c) c.postMessage({ type: 'landing-hello' }); } catch (e) { /* no worker yet */ } };
    navigator.serviceWorker.addEventListener('message', e => {
      const d = e.data || {};
      if (d.type === 'landing-updated') { try { if (e.source) e.source.postMessage({ type: 'landing-ack' }); } catch (err) { /* worker went away */ } consider(d.version); }
      else if (d.type === 'landing-version') consider(d.version);
    });
    navigator.serviceWorker.addEventListener('controllerchange', hello);
    hello();
    try {
      navigator.serviceWorker.register('./sw.js').then(reg => {
        let last = Date.now();
        document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 10 * 60000) { last = Date.now(); reg.update().catch(() => {}); } });
      }).catch(() => {});
    } catch (e) { /* no service worker here; the app still works online */ }
  }

  window.LandingApp = {
    build: BUILD,
    status: () => ({ linked: !!K.key, baseAt: BASE ? BASE.asOf : '', waiting: waiting().length, lastOk: SY.lastOk, taps: OPS.length, err: problem(), canLink: !!(window.crypto && crypto.subtle && window.DecompressionStream), address: 'github' }),
    sync: () => sync(),
    unlink: () => { wipe(); store.del('key'); store.del('gh'); store.del('ring'); K.key = null; K.raw = null; GH = null; location.reload(); },   // the GitHub key and the Health page's history go too
    /* Linking by hand, and moving the link to another browser on the same phone. The link holds the key: it is only
       ever shown to, or handed on by, a device that already has it. */
    link: text => linkFrom(text),
    joinLink: () => (K.raw ? location.origin + HOME() + '#join=' + K.raw : ''),
    chromeLink: () => (K.raw ? 'intent://' + location.host + HOME() + '#join=' + K.raw + '#Intent;scheme=https;package=com.android.chrome;end' : ''),
    where: () => WHERE
  };
  window.claude = { use: async name => { const d = await ready; if (!d) return null; return name === 'db' ? d : name === 'tts' ? tts : name === 'dictation' ? dictation : null; } };
})();
