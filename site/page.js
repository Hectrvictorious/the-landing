(() => {
  'use strict';
  const TZ = 'America/New_York';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hex = c => (/^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? c : '#8a96a0');
  const safeUrl = u => (/^https:\/\//i.test(String(u || '')) ? u : '');

  const VIEWS = ['today', 'checkin', 'social', 'life', 'loops', 'horizon'];
  const isView = v => VIEWS.indexOf(v) >= 0;

  const S = {
    db: null, nodb: false, got: false, slow: false, err: null,
    days: [], dayIdx: 0, loops: {}, gotLoops: false, areas: [], areaMap: {}, stars: [], feeds: [], inbox: [], status: null,
    asks: {}, gotAsks: false, checkins: {}, readings: [], ring: [], hDay: '', learned: {}, week: null, weekId: '', config: {}, next: null,
    view: 'today', openLoops: {}, openAreas: {}, help: {}, dropArm: null,
    multi: {}, askAll: false, knowAll: false, readAll: false, scriptOpen: false, appInfo: null, unlinkArm: false, linkMiss: false, showLink: false, prefs: {}, handNote: {}, handOpen: {}, handFix: {}, handTell: {}, itemTell: '', pickAgain: false, cSkip: '',
    habits: {}, gotHabits: false, hEdit: null, hArm: null, hWhy: false,
    add: '', addR: { due: '', time: '', repeat: '' }, addC: { ans: 'yesno', freq: 'daily', days: [] }, addO: '', remAll: false, mArm: null,
    tts: null, speaking: false, dict: null, listening: false, sample: null,
    social: null, gotSocial: false, soDays: {}, gotSoDays: false, soWord: { id: '', n: 0 }, soWho: '', soOpen: {}, soNote: '', soAdd: null,
    notes: {}, n2c: '', n2cMeta: {}, n2cSeen: {}
  };

  /* ---------- dates (always the owner's clock, Eastern) ---------- */
  const fYMD = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const todayYMD = () => fYMD.format(new Date());
  const asDate = ymd => { const p = String(ymd).split('-').map(Number); return new Date(Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1, 12)); };
  const dayDiff = (a, b) => Math.round((asDate(a) - asDate(b)) / 86400000);
  const addDays = (ymd, n) => { const d = asDate(ymd); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fShort = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
  const fLong = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
  const fWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' });
  const fClock = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const fStamp = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const fDayTime = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fDow = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' });
  const fMon = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' });
  const fHour = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' });
  const hourNow = () => Number(fHour.format(new Date())) || 0;
  const fHM = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
  /* The owner's clock as a number: 13.25 is a quarter past one in the afternoon. */
  const clockNow = () => { const p = fHM.formatToParts(new Date()); const g = t => Number((p.find(x => x.type === t) || {}).value) || 0; return (g('hour') % 24) + g('minute') / 60; };
  /* "10:00 AM" -> 10, "2:30 PM" -> 14.5. Words like "Evening" or "By tonight" -> null. */
  function clockOf(text) { const m = /(\d{1,2})(?::(\d{2}))?\s*([AP])\.?M/i.exec(String(text || '')); if (!m) return null; let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12; return h + (Number(m[2]) || 0) / 60; }
  const validYMD = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const mondayOf = ymd => { const d = asDate(ymd); return addDays(ymd, -((d.getUTCDay() + 6) % 7)); };
  function inDays(ymd) {
    if (!validYMD(ymd)) return '';
    const n = dayDiff(ymd, todayYMD());
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n === -1) return 'yesterday';
    if (n < 0) return Math.abs(n) + ' days ago';
    return 'in ' + n + ' days';
  }
  function dueText(ymd) {
    if (!validYMD(ymd)) return '';
    const n = dayDiff(ymd, todayYMD());
    if (n < 0) return 'was due ' + fShort.format(asDate(ymd));
    if (n === 0) return 'due today';
    if (n === 1) return 'due tomorrow';
    if (n < 7) return 'due ' + fWeekday.format(asDate(ymd));
    return 'due ' + fShort.format(asDate(ymd));
  }
  function ago(iso) {
    const t = Date.parse(iso || ''); if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 2) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 60 * 20) return Math.round(m / 60) + ' h ago';
    return fStamp.format(new Date(t));
  }

  /* ---------- small drawings ---------- */
  function buoy(a, b, w) {
    w = w || 18; const h = Math.round(w * 1.7);
    return '<svg viewBox="0 0 20 34" width="' + w + '" height="' + h + '" aria-hidden="true">' +
      '<rect x="9.2" y="0.5" width="1.6" height="9" rx=".8" fill="var(--ink-2)"/>' +
      '<path d="M4 13.5C4 9.900 6.700 8 10 8s6 1.900 6 5.500V20H4z" fill="' + hex(a) + '"/>' +
      '<path d="M4 20h12l-1.300 9.200c-.3 2.300-2.300 3.800-4.700 3.800s-4.400-1.500-4.700-3.800z" fill="' + hex(b) + '"/>' +
      '<path d="M4 13.5C4 9.900 6.700 8 10 8s6 1.900 6 5.500V20l-1.300 9.200c-.3 2.300-2.300 3.800-4.700 3.800s-4.400-1.500-4.700-3.800L4 20z" fill="none" stroke="var(--ink)" stroke-opacity=".5" stroke-width=".8"/></svg>';
  }
  const areaOf = id => S.areaMap[id] || { id: id || '', name: id || '', buoy: ['#8a96a0', '#cfd6da'] };
  const dot = id => { const a = areaOf(id); return '<span class="adot" title="' + esc(a.name) + '" style="--a:' + hex(a.buoy && a.buoy[0]) + ';--b:' + hex(a.buoy && a.buoy[1]) + '"></span>'; };
  const STATUS = { needs: 'Needs you', moving: 'Under way', steady: 'On course', quiet: 'Quiet' };
  const stKey = s => (STATUS[s] ? s : 'quiet');

  /* ---------- derived ---------- */
  const day = () => S.days[S.dayIdx] || null;
  const latest = () => S.days[0] || null;
  const loopList = () => Object.keys(S.loops).map(k => S.loops[k]);
  const isSnoozed = L => validYMD(L.snoozeUntil) && dayDiff(L.snoozeUntil, todayYMD()) > 0;
  const openLoops = () => loopList().filter(L => L.status === 'open');
  const byDue = (a, b) => {
    const da = validYMD(a.due) ? a.due : '9999-99-99', dbb = validYMD(b.due) ? b.due : '9999-99-99';
    if (da !== dbb) return da < dbb ? -1 : 1;
    return (b.weight || 0) - (a.weight || 0) || String(a.title).localeCompare(String(b.title));
  };
  const askList = () => Object.keys(S.asks).map(k => S.asks[k]);
  const openAsks = () => askList().filter(A => A.status === 'open' && A.text && (!validYMD(A.showOn) || A.showOn <= todayYMD()))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id)));
  const checkin = () => S.checkins[todayYMD()] || {};
  const cfgList = k => (Array.isArray(S.config[k]) ? S.config[k] : []);
  const DEF_CHECKS = [{ id: 'energy', label: 'Energy right now', options: [{ v: 'low', t: 'Low' }, { v: 'ok', t: 'OK' }, { v: 'good', t: 'Good' }] }];
  /* The day's checks: the ones in his settings, plus check-ins he has just added and the next pass hasn't filed yet,
     less the ones he asked to stop, and only on the days each one is for. */
  const checks = () => {
    const stop = {}; pend('stopcheck').forEach(x => { stop[String(x.value || '')] = true; });
    const c = cfgList('checkin').filter(x => x && x.id && Array.isArray(x.options) && x.options.length);
    const have = {}; c.forEach(x => { have[x.id] = true; });
    const mine = pendChecks().filter(x => !have[x.id]);
    if (!c.length && !mine.length) return DEF_CHECKS;
    return c.concat(mine).filter(x => !stop[x.id] && onToday(x));
  };
  const weekItems = () => { const w = S.week; return ((w && Array.isArray(w.items) && w.items.length) ? w.items : cfgList('weekly')).filter(x => x && x.id && x.label); };
  const BLOCKS = [['time', 'Ran out of time'], ['energy', 'Low energy'], ['start', 'Not sure how to start'], ['dread', 'Dreading it'], ['waiting', 'Waiting on someone'], ['unneeded', 'Not needed now']];
  const CHIP_RE = /^(I finished|Don't let me forget|An idea:|For Sunday:|About this page:)\s*/i;
  /* What he sees when something lands follows his own answer to the "when something lands" question. */
  function landedMsg() {
    const A = S.asks['a-wins']; const v = A && A.status === 'answered' ? String(A.answer || '') : '';
    if (/checkmark/i.test(v)) return 'Landed.';
    if (/count/i.test(v)) {
      const wk = Date.now() - 7 * 86400000;
      const n = loopList().filter(L => L.status === 'done' && Date.parse(L.doneAt || '') > wk).length + 1;
      return 'Landed. That makes ' + n + ' in the last seven days.';
    }
    return 'Landed. Nicely done.';
  }

  /* ---------- render ---------- */
  let raf = 0;
  function schedule() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; render(); }); }

  /* Put html into el only when it changed, and keep whatever he is typing (and where the cursor is) across the repaint. */
  function paint(el, html) {
    html = dress(withNotes(el, html));
    if (el.__html === html) return;
    const keep = {}; el.querySelectorAll('input[id], textarea[id], select[id]').forEach(i => { keep[i.id] = i.value; });
    const act = document.activeElement; const actId = act && act.id && el.contains(act) ? act.id : '';
    const sel = actId && typeof act.selectionStart === 'number' ? [act.selectionStart, act.selectionEnd] : null;
    el.innerHTML = html; el.__html = html;
    Object.keys(keep).forEach(id => { const i = $(id); if (i && el.contains(i) && keep[id] && i.value !== keep[id]) i.value = keep[id]; });
    if (actId) { const i = $(actId); if (i && el.contains(i)) { try { i.focus({ preventScroll: true }); if (sel && i.setSelectionRange) i.setSelectionRange(sel[0], sel[1]); } catch (e) { /* focus is a nicety */ } } }
  }

  /* ---------- Note to Claude: a small box at the foot of every section ----------
     Josh asked for it on December 4, 2026: a way to send Claude a thought about whatever he is reading. paint() runs every
     section and every Life or Horizon card through withNotes(), which adds the box to the outermost one, so a section added
     later gets it by itself. A note goes into the inbox as a capture with ref "note/<view>/<section>", text
     'About "<section>" on <view>: <his words>' and value: what the section was showing (the one thing's title, say).
     The next pass acts on it like any inbox note and writes its answer into meta/notes {items [{id (the note's inbox id),
     key, title, said, reply, at}]}. The answer shows under the section it was about and, until he taps Got it, at the top
     of Today. Got it adds an inbox answer with ref "seen/<id>"; the next pass then takes that answer out of meta/notes.
     Every write here is one the phone app may make. */
  const VIEW_NAME = { today: 'Today', checkin: 'Check in', social: 'Social', life: 'Life', loops: 'Loops', horizon: 'Horizon' };
  const unesc = s => String(s).replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const n2cSlug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'section';
  const n2cId = k => 'n2c-' + String(k).replace(/[^A-Za-z0-9_-]/g, '-');
  const N2C_HEAD = /^About ".*?" on [A-Za-z ]+: /;
  function n2cReplies() {
    const items = Array.isArray(S.notes.items) ? S.notes.items : [];
    return items.filter(r => r && r.id && r.reply && !S.n2cSeen[r.id] && !S.inbox.some(n => n.ref === 'seen/' + r.id))
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  }
  function n2cReplyHtml(r, withTitle) {
    const said = String(r.said || '').slice(0, 300);
    return '<div class="n2c-reply"><p class="meta">' + (withTitle && r.title ? esc(r.title) + ' · ' : '') + (r.at ? esc(ago(r.at)) : '') +
      (said ? (r.at || (withTitle && r.title) ? ' · ' : '') + 'you said “' + esc(said) + '”' : '') + '</p>' +
      '<p><b>Claude:</b> ' + esc(r.reply) + '</p><button class="link" type="button" data-act="n2cseen" data-id="' + esc(r.id) + '">Got it</button></div>';
  }
  function n2cBox(key, view) {
    const replies = view === 'today' ? [] : n2cReplies().filter(r => r.key === key);
    const waiting = S.inbox.filter(n => n.kind === 'capture' && n.ref === 'note/' + key).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    let h = '<div class="n2c">' + replies.map(r => n2cReplyHtml(r, false)).join('') +
      waiting.map(n => '<p class="n2c-wait">Sent to Claude: “' + esc(String(n.text || '').replace(N2C_HEAD, '').slice(0, 300)) + '” It gets read at the next pass.' +
        '<button class="link" type="button" data-act="uncap" data-id="' + esc(n.id) + '">Take it back</button></p>').join('');
    if (S.n2c === key) {
      const id = n2cId(key);
      h += '<label for="' + id + '" hidden>Note to Claude</label><textarea id="' + id + '" rows="2" maxlength="4000" placeholder="A thought, a question, a correction. Claude reads it at the next pass and answers here."></textarea>' +
        '<div class="row"><button class="btn small primary" type="button" data-act="n2csend" data-id="' + esc(key) + '">Send to Claude</button>' +
        '<button class="btn small quiet" type="button" data-act="n2c" data-id="">Cancel</button></div>';
    } else if (S.db) {
      h += '<button class="link" type="button" data-act="n2c" data-id="' + esc(key) + '">Note to Claude</button>';
    }
    return h + '</div>';
  }
  function withNotes(el, html) {
    if (!/<(section|article class="(area|star))\b/.test(html)) return html;
    const main = el.closest ? el.closest('main.view') : null;
    const view = main && /^view-/.test(main.id) ? main.id.slice(5) : S.view;
    const re = /<(section|article)\b([^>]*)>|<\/(section|article)>/g;
    const stack = []; let out = ''; let last = 0; let m;
    while ((m = re.exec(html))) {
      if (m[1]) {
        const eligible = m[1] === 'section' || /class="(area|star)\b/.test(m[2]);
        stack.push({ tag: m[1], start: re.lastIndex, attrs: m[2], take: eligible && !stack.some(x => x.take) });
        continue;
      }
      const top = stack.pop(); if (!top || top.tag !== m[3]) return html;   // not well formed: leave it as it is
      if (!top.take) continue;
      const inner = html.slice(top.start, m.index);
      const h2 = /<h2 class="h"[^>]*>([\s\S]*?)<\/h2>/.exec(inner); const h3 = /<h3>([\s\S]*?)<\/h3>/.exec(inner);
      const label = /aria-label="([^"]*)"/.exec(top.attrs);
      let title = h2 ? unesc(h2[1]).split(' · ')[0] : top.tag === 'article' && h3 ? unesc(h3[1]) : label ? unesc(label[1]) : '';
      if (!title) continue;
      let subject = '';
      if (!h2 && top.tag === 'section') { const s = /<h2[^>]*>([\s\S]*?)<\/h2>|<p class="(?:q|plan)">([\s\S]*?)<\/p>/.exec(inner); if (s) subject = unesc(s[1] || s[2] || ''); }
      const key = view + '/' + n2cSlug(title);
      S.n2cMeta[key] = { title, subject: subject.slice(0, 200), view };
      out += html.slice(last, m.index) + n2cBox(key, view);
      last = m.index;
    }
    return out + html.slice(last);
  }
  /* At the top of Today: every answer he hasn't tapped Got it on, wherever the note was written. */
  function answersBlock() {
    const list = n2cReplies(); if (!list.length) return '';
    return '<section class="sec" aria-labelledby="n2cH"><h2 class="h" id="n2cH">Claude answered your notes · ' + list.length + '</h2><div>' +
      list.map(r => n2cReplyHtml(r, true)).join('') + '</div></section>';
  }

  /* ---------- icons and small dressings (December 12, 2026) ----------
     The ask was a fresher look: "things get lost with so much plain text". paint() runs every section through dress()
     after withNotes(): each section title gets a coloured icon in a tile and its count a small badge, and the hour, the
     one thing, the habit, the weather, the four kinds under Add to The Landing and Note to Claude get an icon too. It only
     adds drawings. No words, names or buttons change, so Note to Claude's keys and every tap stay exactly as they were.
     The colour says what a section holds: violet is Claude's, blue the calendar, coral a question, amber a nudge, green
     what landed or is growing, rose the body. A title it doesn't know gets a plain dot. Icons are 24 by 24, in the line of
     the tab bar's own. */
  const ICO = {
    dot: '<circle cx="12" cy="12" r="3"/>',
    bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2.1 2.1 0 0 0 4 0"/>',
    list: '<path d="M4 6.5l1.8 1.8L9 5M4 12.5l1.8 1.8L9 11M4 18.5l1.8 1.8L9 17M12.5 7H20M12.5 13H20M12.5 19H20"/>',
    cal: '<rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
    calok: '<rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M9 15l2 2 4-4"/>',
    spark: '<path d="M11 3.5l1.7 4.8 4.8 1.7-4.8 1.7L11 16.5l-1.7-4.8L4.5 10l4.8-1.7z"/><path d="M18 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    chat: '<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5V15a1.5 1.5 0 0 1-1.5 1.5h-8.5L6 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V6.5A1.5 1.5 0 0 1 5 5z"/>',
    back: '<path d="M4 13.5l2.6-7h2.6M14.8 6.5h2.6l2.6 7v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M4 13.5h4.2l1.6 2.5h4.4l1.6-2.5H20M12 3.5v8M9.2 8.8L12 11.6l2.8-2.8"/>',
    ask: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 0 1 4.9.7c0 1.7-2.5 2.1-2.5 3.7M12 16.9v.1"/>',
    trophy: '<path d="M8 4.5h8V9a4 4 0 0 1-8 0z"/><path d="M8 6.5H5.5A2.5 2.5 0 0 0 8 10M16 6.5h2.5A2.5 2.5 0 0 1 16 10M12 13v3.5M9 20h6M10 16.5h4"/>',
    pencil: '<path d="M4.5 19.5l1-4.3L15.8 4.9a2 2 0 0 1 2.9 2.9L8.4 18.1z"/><path d="M13.8 6.9l2.9 2.9"/>',
    heart: '<path d="M12 19.5s-7-4.3-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.3-7 9.6-7 9.6z"/>',
    people: '<circle cx="9" cy="8.5" r="3.3"/><path d="M3.2 19c.4-3.4 2.7-5.200 5.800-5.200s5.400 1.800 5.800 5.200M15.300 5.500a3.100 3.100 0 0 1 0 6M17.200 14.300c2 .6 3.300 2.200 3.600 4.700"/>',
    plus: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
    bolt: '<path d="M13 3.5L5.5 13.5H11l-1 7 7.5-10H12z"/>',
    habit: '<path d="M18.5 9A7 7 0 0 0 6 7.5M5.5 15A7 7 0 0 0 18 16.5"/><path d="M6 4v3.8h3.8M18 20v-3.8h-3.8"/>',
    toggle: '<rect x="3.5" y="7" width="17" height="10" rx="5"/><circle cx="15.5" cy="12" r="2.6"/>',
    pulse: '<path d="M3.5 12.5h4l2-5.5 4 11 2-5.5h5"/>',
    moon: '<path d="M18.5 14.8A7.2 7.2 0 0 1 9.2 5.5a7.3 7.3 0 1 0 9.3 9.3z"/>',
    dots: '<circle cx="6.5" cy="8" r="1.4"/><circle cx="12" cy="8" r="1.4"/><circle cx="17.5" cy="8" r="1.4"/><circle cx="6.5" cy="13.5" r="1.4"/><circle cx="12" cy="13.5" r="1.4"/><circle cx="6.5" cy="19" r="1.4"/>',
    bulb: '<path d="M9.5 17.5h5M10.3 20.5h3.4M12 3.5a5.5 5.5 0 0 0-3.2 10c.6.4.9 1 .9 1.7v.3h4.6v-.3c0-.7.3-1.3.9-1.7A5.5 5.5 0 0 0 12 3.5z"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 17.5h2"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.9v.1"/>',
    wait: '<path d="M7 3.5h10M7 20.5h10M8 3.5v3a4 4 0 0 0 1.7 3.3L12 11.5l2.3-1.7A4 4 0 0 0 16 6.5v-3M8 20.5v-3a4 4 0 0 1 1.7-3.3l2.3-1.7 2.3 1.7a4 4 0 0 1 1.7 3.3v3"/>',
    stack: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>',
    check: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.3l2.5 2.5 5-5.3"/>',
    pause: '<circle cx="12" cy="12" r="8.5"/><path d="M10 9v6M14 9v6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
    cloud: '<path d="M7.5 18.5H17a3.8 3.8 0 0 0 .5-7.6A5.3 5.3 0 0 0 7.3 10a4.3 4.3 0 0 0 .2 8.5z"/>',
    rain: '<path d="M7.5 15H17a3.6 3.6 0 0 0 .5-7.2A5 5 0 0 0 7.8 7a4 4 0 0 0-.3 8z"/><path d="M9 18l-1 2.5M13 18l-1 2.5M17 18l-1 2.5"/>',
    snow: '<path d="M7.5 15H17a3.6 3.6 0 0 0 .5-7.2A5 5 0 0 0 7.8 7a4 4 0 0 0-.3 8z"/><path d="M8.5 19v.1M12 18.5v.1M15.5 19v.1M10.3 21.3v.1M13.8 21.3v.1"/>'
  };
  const svgI = (n, cls) => '<svg' + (cls === '' ? '' : ' class="' + (cls || 'i') + '"') + ' viewBox="0 0 24 24" aria-hidden="true">' + (ICO[n] || ICO.dot) + '</svg>';
  const tile = (n, hue) => '<span class="ico ' + hue + '" aria-hidden="true">' + svgI(n, '') + '</span>';
  /* each section title's icon and colour, by its id; the ones without an id, by how the title begins */
  const HEADS = { soM: 'people teal', soL: 'list spruce', soW: 'calok blue', soP: 'people teal',
    rmH: 'bell amber', bkH: 'back violet', tH: 'list spruce', qH: 'ask coral', n2cH: 'chat violet', fH: 'spark teal', cH: 'cal blue',
    capH: 'pencil spruce', wH: 'trophy green', ciRg: 'heart rose', ciA: 'plus spruce', ciN: 'bolt amber', ciH: 'habit green', ciQ: 'ask coral',
    ciU: 'toggle coral', ciW: 'calok blue', ciR: 'pulse rose', ciC: 'moon violet', ciD: 'dots green', ciK: 'bulb amber', ciF: 'star slate', apH: 'phone slate' };
  const HEAD_TITLES = [[/^Needs a yes or no/, 'toggle coral'], [/^This week/, 'cal blue'], [/^Later/, 'cal slate'], [/^No date/, 'stack slate'],
    [/^Waiting/, 'wait amber'], [/^Add something/, 'plus spruce'], [/^Landed/, 'trophy green'], [/^How this page works/, 'info slate']];
  const KIND_ICON = { reminder: 'bell amber', check: 'ask coral', habit: 'habit green', other: 'pencil spruce' };
  const tileOf = k => { const p = String(k || 'dot slate').split(' '); return tile(p[0], p[1]); };
  function headTile(id, title) {
    const t = HEADS[id] ? null : HEAD_TITLES.find(x => x[0].test(title));
    return tileOf(HEADS[id] || (t && t[1]));
  }
  const nowIcon = t => (/hard thing/i.test(t) ? 'bolt' : /evening|done/i.test(t) ? 'moon' : 'sun');
  const weatherIcon = t => (/snow|flurr|sleet/i.test(t) ? 'snow' : /rain|shower|drizzle|storm/i.test(t) ? 'rain' : /sun|clear/i.test(t) ? 'sun' : 'cloud');
  function dress(html) {
    return html
      .replace(/<h2 class="h"((?: id="[A-Za-z0-9]+")?)>([^<]*)<\/h2>/g, (m, idAttr, text) => {
        const id = (/id="([^"]+)"/.exec(idAttr) || [])[1] || '';
        const cut = text.indexOf(' · '); const title = cut < 0 ? text : text.slice(0, cut); const count = cut < 0 ? '' : text.slice(cut + 3);
        return '<h2 class="h"' + idAttr + '>' + headTile(id, unesc(title)) + '<span class="ht">' + title + '</span>' + (count ? '<span class="hn">' + count + '</span>' : '') + '</h2>';
      })
      .replace(/(<section class="now"[^>]*>)<div class="eyebrow">([^<]*)<\/div>/g, (m, open, t) => open + '<div class="eyebrow">' + tile(nowIcon(t), 'green') + '<span>' + t + '</span></div>')
      .replace(/(<section class="one( landed| set)?"[^>]*>)<div class="eyebrow">/g, (m, open, k) => open + '<div class="eyebrow">' + (k === ' landed' ? tile('check', 'green') : k === ' set' ? tile('pause', 'slate') : tile('target', 'red')))
      .replace(/(<section class="habit"[^>]*>)<div class="eyebrow">/g, (m, open) => open + '<div class="eyebrow">' + tile('habit', 'green'))
      .replace(/<p class="weather">([^<]*)<\/p>/g, (m, t) => '<p class="weather">' + svgI(weatherIcon(t)) + '<span>' + t + '</span></p>')
      .replace(/(<button class="kind" type="button" data-act="addopen" data-id="(reminder|check|habit|other)"[^>]*>)/g, (m, open, k) => open + tileOf(KIND_ICON[k]))
      .replace(/(<button class="mread"[^>]*>)/g, (m, open) => open + tile('heart', 'rose'))
      .replace(/(<button class="link" type="button" data-act="n2c" data-id="[^"]*">)Note to Claude<\/button>/g, (m, open) => open + svgI('pencil') + 'Note to Claude</button>');
  }

  function render() {
    renderMast(); renderStrip(); renderTabs();
    VIEWS.forEach(v => { $('view-' + v).hidden = S.view !== v; });
    if (S.view === 'today') renderToday();
    else if (S.view === 'checkin') renderCheckin();
    else if (S.view === 'social') renderSocial();
    else if (S.view === 'life') renderLife();
    else if (S.view === 'loops') renderLoops();
    else renderHorizon();
  }

  function renderMast() {
    $('mastDate').textContent = fLong.format(asDate(todayYMD()));
    $('mastSub').textContent = S.config.owner ? String(S.config.owner) + '\u2019s day' : '';
    /* the harbor up top follows the hour and the season, so the page doesn't look the same all year (December 12, 2026);
       in the app the phone's status bar takes the sky's colour */
    const c = clockNow(), mo = Number(todayYMD().slice(5, 7)), root = document.documentElement;
    const tod = c < 5 || c >= 20 ? 'night' : c < 11 ? 'morning' : c < 16.5 ? 'day' : 'evening';
    const season = mo === 12 || mo <= 2 ? 'winter' : mo <= 5 ? 'spring' : mo <= 8 ? 'summer' : 'fall';
    if (root.dataset.tod !== tod || root.dataset.season !== season) {
      root.dataset.tod = tod; root.dataset.season = season;
      const meta = document.querySelector('meta[name="theme-color"]'), sky = getComputedStyle(root).getPropertyValue('--sky-a').trim();
      if (meta && sky) meta.setAttribute('content', sky);
    }
  }

  function renderStrip() {
    const d = latest(); const st = (d && d.areas) || {};
    let needs = 0;
    $('stripBuoys').innerHTML = S.areas.map(a => {
      const k = stKey(st[a.id] && st[a.id].status); if (k === 'needs') needs++;
      return '<button class="sb" type="button" data-act="area" data-id="' + esc(a.id) + '" aria-label="' + esc(a.name + ': ' + STATUS[k]) + '">' + buoy(a.buoy && a.buoy[0], a.buoy && a.buoy[1], 16) + '<span class="lamp ' + k + '"></span></button>';
    }).join('');
    $('stripNote').innerHTML = S.areas.length ? (needs ? '<b>' + needs + '</b> need' + (needs === 1 ? 's' : '') + '\u00a0you' : 'All\u00a0on course') : '';
  }

  function renderTabs() {
    document.querySelectorAll('.tab').forEach(t => { if (t.dataset.id === S.view) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
    const n = loopList().filter(L => L.status === 'unsure').length;
    const c = $('loopCount'); c.hidden = !n; c.textContent = n;
    const q = openAsks().length;
    const a = $('askCount'); a.hidden = !q; a.textContent = q > 9 ? '9+' : q;
    $('socialCount').hidden = !soWaits();
  }

  function stateNotice() {
    if (S.nodb) {
      if (!window.LandingApp) return '<p class="notice">Your notes live in your Claude account. Open this page signed in as yourself to see your day.</p>';
      if (!window.LandingApp.status().canLink) return '<p class="notice">This browser is too old to run the app. Try it in Chrome.</p>';
      return '<div class="notice"><p><b>This app isn\'t linked to your notes yet.</b></p>' +
        '<p>In Claude, open The Landing, go to Horizon, and tap Open the phone app. If that opens in a different browser than this one, tap Copy the link there instead and paste it here.</p>' +
        '<div class="linkbox"><input type="text" class="link-in" placeholder="Paste the link here" aria-label="Paste the link here" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn small primary" type="button" data-act="applink">Link it</button></div>' +
        (S.linkMiss ? '<p class="meta">That isn\'t the link. The right one ends with "join=" and a long run of letters.</p>' : '') + '</div>';
    }
    if (S.err) return '<p class="notice bad">Your notes can\'t be reached right now (' + esc(S.err) + '). Close and reopen the page in a minute.</p>';
    if (S.slow && !S.got) return '<p class="notice">Still reaching your notes. If you\'re on the boat with no signal, this fills in once you\'re back in range.</p>';
    return '';
  }

  /* ---------- handing a loop to Claude ----------
     One tap asks the next run to do the part Claude can do alone. The run writes its work back onto the loop:
     handoff { status asked|ready|cant|seen|cancelled, askedAt, note, changes, doneAt, result { summary, body, link, needs, finishes } }.
     The page only ever writes status, the times, note and changes. */
  const hand = L => ((L && L.handoff && typeof L.handoff === 'object') ? L.handoff : null);
  const handBack = L => { const h = hand(L); return !!(h && h.result && typeof h.result === 'object' && (h.status === 'ready' || h.status === 'cant')); };
  function richText(t) {
    return String(t == null ? '' : t).split(/(https:\/\/[^\s<>"')\]]+)/g).map((part, i) => {
      if (i % 2 === 0) return esc(part);
      const tail = (/[.,;:!?]+$/.exec(part) || [''])[0]; const url = tail ? part.slice(0, -tail.length) : part;
      return '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + '</a>' + esc(tail);
    }).join('');
  }
  /* "Edit and send to Claude": his own words about a task (what should change, or what he meant). They travel as a
     hand-off with `changes`, so the same pass that does handed-over work also rewrites the task and says what it changed. */
  const TELL_PH = 'What should change, or what did you mean?';
  const TELL_SENT = 'Sent to Claude. It comes back with the next edition.';
  const canTellLoop = L => !!L && (L.status === 'open' || L.status === 'unsure' || L.status === 'waiting');
  /* "Hand it to Claude" shows wherever he may look for it: on a task Claude has offered to take, without opening it, on
     that task's line of today's list, and above the box for his own words. Until December 23, 2026 a closed task had only
     Edit, and Edit's box took the button's place, so a first step that said "Tap Hand it to Claude, just below" pointed
     at nothing. */
  const canHandOver = L => !!L && (L.status === 'open' || L.status === 'unsure') && L.kind !== 'reminder';
  const offersHand = L => canHandOver(L) && L.status === 'open' && !!L.offer && (!hand(L) || hand(L).status === 'cancelled');
  const handButton = L => '<button class="btn small" type="button" data-act="handoff" data-id="' + esc(L.id) + '">Hand it to Claude</button>';
  const focusField = fid => requestAnimationFrame(() => requestAnimationFrame(() => { const el = $(fid); if (el && el.offsetParent !== null) { try { el.focus(); } catch (e) { /* focus is a nicety */ } } }));
  function handBlock(L, live) {
    const h = hand(L); const id = esc(L.id); const st = h ? String(h.status || '') : '';
    const field = (ph, act, label) => '<div class="linkbox"><input class="hand-in" id="hf-' + esc(S.view) + '-' + id + '" type="text" maxlength="600" placeholder="' + ph + '" aria-label="' + ph + '"><button class="btn small primary" type="button" data-act="' + act + '" data-id="' + id + '">' + label + '</button></div>';
    if (st === 'asked') {
      const again = !!(h.result && typeof h.result === 'object');   // it came back once already, and these are his changes to it
      return '<div class="hand"><p class="hand-h">' + (h.changes && !again ? 'Sent to Claude' : 'Handed to Claude') + '</p><p class="meta">' + (h.changes && again ? 'Sent back with your changes. ' : '') + 'It comes back with the next edition: about 1:15 in the afternoon, or before 9 in the morning.</p>' +
        (h.changes ? '<p class="meta">' + (again ? 'What you asked to change: ' : 'What you said: ') + esc(h.changes) + '</p>' : '') + (h.note ? '<p class="meta">Your note: ' + esc(h.note) + '</p>' : '') +
        (live ? (S.handNote[L.id] ? field('Anything Claude should know?', 'handnote', 'Save') :
          '<div class="row"><button class="link" type="button" data-act="handnoteopen" data-id="' + id + '">' + (h.note ? 'Change the note' : 'Add a note for Claude') + '</button><button class="link" type="button" data-act="handback" data-id="' + id + '">Take it back</button></div>') : '') + '</div>';
    }
    if ((st === 'ready' || st === 'cant' || st === 'seen') && h.result && typeof h.result === 'object') {
      const r = h.result; const open = !!S.handOpen[L.id]; const link = safeUrl(r.link);
      return '<div class="hand back"><p class="hand-h">' + (st === 'cant' ? 'Claude needs something from you' : 'Back from Claude') + (h.doneAt ? ' · ' + esc(ago(h.doneAt)) : '') + '</p>' +
        (r.summary ? '<p>' + esc(r.summary) + '</p>' : '') + (r.needs ? '<p class="soft">' + esc(r.needs) + '</p>' : '') +
        (r.body ? '<div class="row"><button class="link" type="button" data-act="handshow" data-id="' + id + '" aria-expanded="' + open + '">' + (open ? 'Hide it' : 'Show it') + '</button>' + (open ? '<button class="link" type="button" data-act="handcopy" data-id="' + id + '">Copy</button>' : '') + '</div>' + (open ? '<div class="body">' + richText(r.body) + '</div>' : '') : '') +
        (link ? '<div class="row"><a class="link" href="' + esc(link) + '" target="_blank" rel="noopener">Open the full version ↗</a></div>' : '') +
        (live ? (S.handFix[L.id] ? field(st === 'cant' ? 'Your answer' : 'What should change?', 'handfix', 'Send it back') :
          /* a finished task's answer needs a way off Today too: until December 23, 2026 it had only Change something, and stayed */
          '<div class="row">' + (st !== 'seen' ? '<button class="btn small primary" type="button" data-act="handseen" data-id="' + id + '">' + (L.status === 'done' ? 'Got it' : r.finishes ? 'Looks good. That\'s done.' : 'Looks good') + '</button>' : '') +
          '<button class="btn small" type="button" data-act="handfixopen" data-id="' + id + '">' + (st === 'cant' ? 'Answer Claude' : 'Change something') + '</button></div>') : '') + '</div>';
    }
    const canHand = canHandOver(L), telling = !!S.handTell[L.id];
    if (!live || !canTellLoop(L)) return '';
    return '<div class="hand offer">' + (L.offer && canHand ? '<p class="meta">Claude can take this: ' + esc(L.offer) + '</p>' : '') +
      (canHand || !telling ? '<div class="row">' + (canHand ? handButton(L) : '') +
        (telling ? '' : '<button class="btn small" type="button" data-act="handtellopen" data-id="' + id + '">Edit and send to Claude</button>') + '</div>' : '') +
      (telling ? field(TELL_PH, 'handtell', 'Send to Claude') + '<div class="row"><button class="link" type="button" data-act="handtellopen" data-id="' + id + '">Never mind</button></div>' : '') + '</div>';
  }
  /* What has come back and not been looked at yet, gathered at the top of Today. */
  function backBlock(live, skipId) {
    const list = loopList().filter(L => handBack(L) && L.id !== skipId).sort((a, b) => String(hand(b).doneAt || '').localeCompare(String(hand(a).doneAt || '')));
    if (!list.length) return '';
    return '<section class="sec" aria-labelledby="bkH"><h2 class="h" id="bkH">Back from Claude · ' + list.length + '</h2><div>' + list.map(L =>
      '<div class="backrow"><h3>' + esc(L.title) + '</h3>' + handBlock(L, live) + '</div>').join('') + '</div></section>';
  }

  /* ---------- one habit at a time ----------
     habits/<id>: { title, anchor, tiny, after, when, area, why, status idea|building|paused|kept|dropped, startedOn, keptOn,
     days { ymd: 'yes'|'no' }, miss { ymd: forgot|time|energy|skip }, feel { ymd: effort|easier|auto }, note, suggest { anchor, tiny, why, on },
     suggestAnswered, adjustOn, keepAskedOn, rhythmId, reading }. Only one is "building" at a time, and the page asks about it once a day.
     A day with no answer is a blank, never a miss. The run reads the answers and may leave a note or one suggestion. */
  const habitList = () => Object.keys(S.habits).map(k => S.habits[k]).filter(H => H && !H.deleted && (H.title || H.tiny));
  const building = () => habitList().filter(H => H.status === 'building').sort((a, b) => String(b.startedOn || '').localeCompare(String(a.startedOn || '')) || String(a.id).localeCompare(String(b.id)))[0] || null;
  const hSay = (H, d) => { const v = H && H.days && H.days[d]; return v === 'yes' || v === 'no' ? v : ''; };
  const trimEnd = s => String(s == null ? '' : s).trim().replace(/[.!\s]+$/, '');
  const cleanAnchor = s => trimEnd(s).replace(/^after\s+/i, '');
  const cleanTiny = s => trimEnd(s).replace(/^(and\s+|then\s+)?i(\s+will|['’]ll)\s+/i, '');
  const planHtml = H => { const a = cleanAnchor(H.anchor), t = cleanTiny(H.tiny) || trimEnd(H.title); return (a ? 'After ' + esc(a) + ', I will ' : 'I will ') + '<b>' + esc(t) + '</b>.'; };
  const planText = H => { const a = cleanAnchor(H.anchor), t = cleanTiny(H.tiny) || trimEnd(H.title); return (a ? 'After ' + a + ', I will ' : 'I will ') + t + '.'; };
  const FEELS = [['effort', 'I have to push'], ['easier', 'Getting easier'], ['auto', 'I just do it']];
  const MISSES = [['forgot', 'Forgot'], ['time', 'No time'], ['energy', 'Low energy'], ['skip', 'Didn’t want to']];
  const WHENS = [['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening']];
  const DEF_ANCHORS = [{ t: 'I sit down at my desk', w: 'morning' }, { t: 'I finish lunch', w: 'afternoon' }, { t: 'I finish dinner', w: 'evening' }, { t: 'I get out of the shower', w: 'evening' }];
  const anchorChips = () => { const c = cfgList('anchors').filter(x => x && x.t); return c.length ? c : DEF_ANCHORS; };
  const hSug = H => { const g = H && H.suggest; return g && typeof g === 'object' && g.on && H.suggestAnswered !== g.on && (g.anchor || g.tiny) ? g : null; };
  function hQuiet() { try { const v = localStorage.getItem('tl.hquiet') || ''; return validYMD(v) && dayDiff(todayYMD(), v) < 7; } catch (e) { return false; } }
  function hStats(H) {
    const t = todayYMD(); const start = validYMD(H.startedOn) && H.startedOn <= t ? H.startedOn : t;
    const n = dayDiff(t, start) + 1;                        // which day of building this is, today included
    const span = Math.min(n, 14); let yes = 0, yes21 = 0, off = 0, total = 0;
    for (let i = 0; i < n; i++) { const v = hSay(H, addDays(t, -i)); if (v !== 'yes') continue; total++; if (i < span) yes++; if (i < 21) yes21++; }
    for (let i = 1; i < n && i <= 7; i++) { if (hSay(H, addDays(t, -i)) === 'no') off++; else break; }   // "not done" days in a row, ending yesterday
    const fd = Object.keys(H.feel || {}).filter(d => validYMD(d) && H.feel[d] && d >= start).sort(); const lastFeelOn = fd[fd.length - 1] || '';
    return { t: t, start: start, n: n, span: span, yes: yes, yes21: yes21, off: off, total: total, lastFeelOn: lastFeelOn, lastFeel: lastFeelOn ? H.feel[lastFeelOn] : '' };
  }
  const hCount = st => (st.n < 14 ? st.yes + ' of ' + st.n + ' day' + (st.n === 1 ? '' : 's') + ' so far' : st.yes + ' of the last 14 days');
  function hDots(H, st) {
    let h = '';
    for (let i = st.span - 1; i >= 0; i--) h += '<i class="' + (hSay(H, addDays(st.t, -i)) || 'blank') + (i === 0 ? ' tod' : '') + '"></i>';
    return '<div class="hdots" role="img" aria-label="' + esc(hCount(st)) + '">' + h + '</div>';
  }
  /* Four weeks, a square a day. Tapping a square fixes that day: done, not done, or back to blank. */
  function hCal(H, st) {
    const first = addDays(st.t, -27); let h = '';
    for (let i = 0; i < 7; i++) h += '<span>' + esc(fDow.format(asDate(addDays(first, i))).slice(0, 2)) + '</span>';
    for (let i = 0; i < 28; i++) {
      const d = addDays(first, i); const v = hSay(H, d); const off = d < st.start;
      h += '<button type="button" class="' + v + (d === st.t ? ' tod' : '') + '"' + (off ? ' disabled' : ' data-act="hdot" data-id="' + esc(H.id) + '" data-day="' + d + '"') +
        ' aria-label="' + esc(fShort.format(asDate(d)) + ': ' + (off ? 'before you started' : v === 'yes' ? 'done' : v === 'no' ? 'not done' : 'no answer')) + '">' + Number(d.slice(8)) + '</button>';
    }
    return '<div class="hcal">' + h + '</div>';
  }
  /* Today's question, yesterday's if it was left blank, and whatever follows from the answers. */
  function habitAsk(H, st) {
    const id = esc(H.id); const t = st.t; const y = addDays(t, -1); const today = hSay(H, t);
    const btn = (label, val, d, cls) => '<button class="btn small' + (cls || '') + '" type="button" data-act="hday" data-id="' + id + '" data-val="' + val + '" data-day="' + d + '">' + label + '</button>';
    const redo = label => ' <button class="link inline" type="button" data-act="hday" data-id="' + id + '" data-val="" data-day="' + t + '">' + label + '</button>';
    let h = ''; const g = hSug(H);
    if (g) {
      h += '<div class="soft"><p>' + esc(g.why || 'A suggestion from Claude, from how the last days went:') + '</p><p class="plan">' + planHtml({ anchor: g.anchor || H.anchor, tiny: g.tiny || H.tiny, title: H.title }) + '</p>' +
        '<div class="row"><button class="btn small primary" type="button" data-act="hsugyes" data-id="' + id + '">Use that</button><button class="btn small quiet" type="button" data-act="hsugno" data-id="' + id + '">Keep mine</button></div></div>';
    } else if (H.note) h += '<p class="soft">' + esc(H.note) + '</p>';
    if (!today) h += '<div class="row">' + btn('Done today', 'yes', t, ' primary') + btn('Not today', 'no', t) + '</div>';
    else if (today === 'yes') {
      h += '<p><b>Done today.</b>' + (st.total === 1 ? ' That is the first one, and the early days do the most.' : '') + redo('undo') + '</p>' + (H.after ? '<p class="meta">Now: ' + esc(trimEnd(H.after)) + '.</p>' : '');
    } else {
      const lab = (MISSES.find(m => m[0] === (H.miss && H.miss[t])) || [])[1];
      h += '<p class="soft">Not today. One missed day doesn’t set a habit back; the research is clear on that. Tomorrow is the one that counts.' + redo('change') + '</p>' +
        (lab ? '<p class="meta">In the way: ' + esc(lab.toLowerCase()) + '. Noted.</p>' :
          '<div class="seg"><span class="meta">What got in the way? One tap, and only if you feel like it.</span><div class="chips">' + MISSES.map(m => '<button class="chip" type="button" data-act="hmiss" data-id="' + id + '" data-val="' + m[0] + '">' + m[1] + '</button>').join('') + '</div></div>');
    }
    if (st.n > 1 && !hSay(H, y)) h += '<div class="seg"><span class="meta">And yesterday?</span><div class="row">' + btn('Yes, did it', 'yes', y) + btn('No', 'no', y) + '</div></div>';
    const adjusted = validYMD(H.adjustOn) && dayDiff(t, H.adjustOn) < 3;
    if (st.off >= 2 && today !== 'yes' && !adjusted && !g) {
      h += '<div class="soft"><p>Two days off in a row. That usually means the step is too big or the cue is in the wrong spot. It says nothing about you.</p>' +
        '<div class="row"><button class="btn small" type="button" data-act="hsmaller" data-id="' + id + '">Make it smaller</button><button class="btn small" type="button" data-act="hmove" data-id="' + id + '">Move it</button><button class="btn small quiet" type="button" data-act="hfine" data-id="' + id + '">It’s fine as it is</button></div></div>';
    }
    if (today && st.n >= 7 && (!st.lastFeelOn || dayDiff(t, st.lastFeelOn) >= 7)) {
      h += '<div class="seg"><span class="meta">Once a week: how automatic is it by now?</span><div class="row">' + FEELS.map(f => '<button class="btn small" type="button" data-act="hfeel" data-id="' + id + '" data-val="' + f[0] + '">' + f[1] + '</button>').join('') + '</div></div>';
    }
    const asked = validYMD(H.keepAskedOn) && dayDiff(t, H.keepAskedOn) < 7;
    if (!asked && ((st.n >= 21 && st.yes21 >= 17 && st.lastFeel === 'auto') || (st.n >= 66 && st.yes21 >= 15))) {
      h += '<div class="soft"><p><b>This looks like a habit now.</b> ' + st.yes21 + ' of the last 21 days' + (st.lastFeel === 'auto' ? ', and you said you just do it' : '') + '.</p>' +
        '<div class="row"><button class="btn small primary" type="button" data-act="hkeep" data-id="' + id + '">Call it built</button><button class="btn small quiet" type="button" data-act="hwait" data-id="' + id + '">Keep building</button></div></div>';
    }
    return h;
  }
  /* The card near the top of Today. */
  function habitCard() {
    if (!S.gotHabits || !S.db) return '';
    const H = building();
    if (!H) {
      if (hQuiet()) return '';
      const n = habitList().filter(x => x.status === 'idea' || (x.status === 'paused' && !x.startedOn)).length; const kept = habitList().some(x => x.status === 'kept');
      return '<section class="habit" aria-label="One habit at a time"><div class="eyebrow">One habit at a time</div>' +
        '<p>' + (kept ? 'Nothing in the making right now. Ready for the next one?' : 'Build one small habit, tied to something you already do. The page asks once a day whether it happened.') + (n ? ' ' + n + (n === 1 ? ' is' : ' are') + ' ready to pick from.' : '') + '</p>' +
        '<div class="row"><button class="btn small primary" type="button" data-act="hgo">' + (n ? 'Pick one' : 'Write one') + '</button><button class="btn small quiet" type="button" data-act="hquiet">Not now</button></div></section>';
    }
    const st = hStats(H);
    return '<section class="habit" aria-label="Your one habit"><div class="eyebrow">One habit · day ' + st.n + '</div><p class="plan">' + planHtml(H) + '</p>' +
      habitAsk(H, st) + hDots(H, st) + '<p class="meta">' + hCount(st) + ' · <button class="link inline" type="button" data-act="hgo">more</button></p></section>';
  }
  /* The reasons, in plain words. These are the general ones; the owner's own notes may carry a fuller set
     (meta/config.habitWhy, a list of { b, t }, and habitWhyNote), written for him by the run. */
  const HWHY_DEF = [
    { b: 'Tied to something you already do.', t: 'Plans shaped like \u201cAfter this, I will do that\u201d gave a medium-to-large lift in follow-through across 94 studies and more than 8,000 people. A cue that happens anyway does the remembering for you.' },
    { b: 'Small on purpose.', t: 'What builds a habit is repeating it in the same spot, not how big it is. The two-minute version counts in full.' },
    { b: 'A missed day is only a missed day.', t: 'In the best-known study (96 people, twelve weeks), missing one day made no real difference to how the habit formed. People who were very inconsistent didn\u2019t get there. Hence: never miss twice.' },
    { b: 'It takes as long as it takes.', t: 'In that study it took about two months on average before the thing ran by itself, and the range was 18 days to 254. The three-week rule is a myth. The steepest gains come in the first weeks.' },
    { b: 'One question a day.', t: 'Across 138 experiments, people who kept a record of their progress got further, and more so when the record was written down where they could see it.' },
    { b: 'Something good right after.', t: 'A small reward straight after the habit does more to keep it going than a big one far off.' }];
  const HWHY_NOTE = 'Sources: Lally and colleagues, 2010; Gollwitzer and Sheeran, 2006; Keller and colleagues, 2021; Harkin and colleagues, 2016; Singh and colleagues, 2024; Woolley and Fishbach, 2017.';
  function hWhyHtml() {
    const own = cfgList('habitWhy').filter(x => x && x.t); const list = own.length ? own : HWHY_DEF;
    return '<div class="hwhy">' + list.map(x => '<p>' + (x.b ? '<b>' + esc(x.b) + '</b> ' : '') + esc(x.t) + '</p>').join('') + '<p class="meta">' + esc((own.length && S.config.habitWhyNote) || HWHY_NOTE) + '</p></div>';
  }
  function habitEditor() {
    const E = S.hEdit; const H = E.id ? S.habits[E.id] : null; const live = !!(H && H.status === 'building');
    const inp = (key, id, label, ph, max) => '<label>' + label + '<input class="field" id="' + id + '" data-h="' + key + '" type="text" maxlength="' + max + '" placeholder="' + ph + '" value="' + esc(E[key] || '') + '" autocomplete="off"></label>';
    return '<div class="card hedit">' +
      inp('title', 'hTitle', 'The habit, in a few words', 'A short walk', 120) +
      inp('anchor', 'hAnchor', 'After… (something that already happens every day)', 'I sit down at my desk', 160) +
      '<div class="chips" aria-label="Things already in your day">' + anchorChips().map(a => '<button class="chip" type="button" data-act="hanchor" data-id="' + esc(a.t) + '" data-val="' + esc(a.w || '') + '">' + esc(a.t) + '</button>').join('') + '</div>' +
      inp('tiny', 'hTiny', 'I will… (the two-minute version; it counts in full)', 'put my shoes on and walk to the mailbox', 200) +
      '<div class="seg"><span class="meta">Which part of the day is that?</span><div class="row">' + WHENS.map(w => '<button class="btn small" type="button" data-act="hwhen" data-id="' + w[0] + '" aria-pressed="' + (E.when === w[0] ? 'true' : 'false') + '">' + w[1] + '</button>').join('') + '</div></div>' +
      inp('after', 'hAfter', 'Something good right after (optional)', 'the first coffee', 120) +
      '<div class="row"><button class="btn primary" type="button" data-act="hsave">' + (live ? 'Save' : 'Start it now') + '</button>' +
      (live ? '' : '<button class="btn" type="button" data-act="hlater">Save it for later</button>') + '<button class="btn quiet" type="button" data-act="hcancel">Cancel</button></div>' +
      (live ? '' : '<p class="meta">' + (building() ? 'Starting it now pauses “' + esc(building().title || 'the one in the making') + '”. One at a time. Saved for later, it waits its turn under One habit at a time.' : 'Saved for later, it waits its turn under One habit at a time until you start it.') + '</p>') + '</div>';
  }
  /* The whole of it, under Check in: the habit in the making, the ones waiting, the ones built, and the reasons. */
  function habitSection() {
    if (!S.gotHabits) return '';
    const H = building(); const all = habitList();
    const ideas = all.filter(x => x.status === 'idea').sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id)));
    const paused = all.filter(x => x.status === 'paused');
    const kept = all.filter(x => x.status === 'kept').sort((a, b) => String(a.keptOn || '').localeCompare(String(b.keptOn || '')));
    let h = '<section class="sec" id="habitSec" aria-labelledby="ciH"><h2 class="h" id="ciH">One habit at a time</h2>';
    const ed = !!S.hEdit && S.hEdit.from !== 'add';   // a habit begun under Add to The Landing is written up there
    if (ed) h += habitEditor();
    else if (H) {
      const st = hStats(H); const id = esc(H.id);
      const feels = Object.keys(H.feel || {}).filter(d => validYMD(d) && H.feel[d] && d >= st.start).sort().slice(-4).map(d => esc(fShort.format(asDate(d))) + ', “' + esc(String((FEELS.find(f => f[0] === H.feel[d]) || [])[1] || '')) + '”').join(' · ');
      h += '<div class="habit"><div class="eyebrow">In the making · day ' + st.n + '</div>' + (H.title ? '<h3>' + esc(H.title) + '</h3>' : '') + '<p class="plan">' + planHtml(H) + '</p>' +
        (H.why ? '<p class="meta">' + esc(H.why) + '</p>' : '') + habitAsk(H, st) + hCal(H, st) +
        '<p class="meta">' + st.total + ' day' + (st.total === 1 ? '' : 's') + ' done since you started on ' + esc(fShort.format(asDate(st.start))) + '. Tap a day to fix it: done, not done, or blank. A blank is only a blank.</p>' +
        (feels ? '<p class="meta">How automatic it has felt: ' + feels + '.</p>' : '') +
        '<div class="row"><button class="link" type="button" data-act="hedit" data-id="' + id + '">Change the words</button><button class="link" type="button" data-act="hpause" data-id="' + id + '">Pause it</button>' +
        '<button class="link" type="button" data-act="hdrop" data-id="' + id + '">' + (S.hArm === 'drop:' + H.id ? 'Tap again to let it go' : 'Let it go') + '</button></div></div>';
    } else {
      h += '<p>' + (kept.length ? 'Ready for the next one? ' : '') + 'Pick one habit, tie it to something you already do, and make it small enough to do on a bad day. The page asks once a day whether it happened.</p>' +
        (ideas.length || paused.length ? '' : '<p class="meta">No suggestions are here yet. They arrive with the next edition. You can write your own now.</p>');
    }
    if (!ed) {
      const pick = ideas.concat(paused);
      if (pick.length) {
        h += '<div class="card">' + (H ? '<p class="meta">Waiting their turn, for when this one is built or set down:</p>' : '') + '<div>' + pick.map(x => {
          const xid = esc(x.id); const arm = S.hArm === 'start:' + x.id; const resumed = x.status === 'paused' && !!x.startedOn;   // paused with no start date: saved for later
          return '<div class="hidea"><h3>' + esc(x.title || 'A habit') + (x.status === 'paused' ? ' <span class="meta">' + (resumed ? 'paused' : 'saved for later') + '</span>' : '') + '</h3><p class="plan">' + planHtml(x) + '</p>' + (x.why ? '<p class="meta">' + esc(x.why) + '</p>' : '') +
            '<div class="row"><button class="btn small' + (H ? '' : ' primary') + '" type="button" data-act="hstart" data-id="' + xid + '">' + (arm ? 'Tap again: it pauses the current one' : resumed ? 'Pick it back up' : 'Start this one') + '</button>' +
            '<button class="link" type="button" data-act="hedit" data-id="' + xid + '">Change the words first</button></div></div>';
        }).join('') + '</div></div>';
      }
      h += '<div class="row"><button class="btn small" type="button" data-act="hedit" data-id="">Write your own</button></div>';
    }
    if (kept.length) h += '<div><p class="meta">Habits you’ve built:</p><ul class="wins">' + kept.map(x => '<li>' + esc(x.title || cleanTiny(x.tiny)) + (validYMD(x.keptOn) ? ' <span class="meta">since ' + esc(fShort.format(asDate(x.keptOn))) + '</span>' : '') + '</li>').join('') + '</ul></div>';
    return h + '<div class="row"><button class="link" type="button" data-act="hwhy" aria-expanded="' + (S.hWhy ? 'true' : 'false') + '">' + (S.hWhy ? 'Hide the reasons' : 'Why it works this way') + '</button></div>' + (S.hWhy ? hWhyHtml() : '') + '</section>';
  }

  /* ---------- Add to The Landing: a reminder, a check-in, a habit, or anything else ----------
     What he adds goes into the inbox as a capture whose ref says what it is, with a small JSON value:
     add/reminder {t, due, time, repeat}; add/check {id, label, options [{v, t}], days}; add/stopcheck (value: a check's id);
     add/other (his words; value: an optional hint); add/done/<inbox id> (he did a reminder the next pass hasn't filed).
     The next pass files each one: a reminder becomes a loop of kind "reminder" with due, time and repeat; a check-in joins
     meta/config.checkin under the id it was given. Until then the page shows it straight from the inbox, so nothing waits.
     A habit is written to habits directly, as the habit editor always has. Every write here is one the phone app may make. */
  const ADD_REF = /^add\//;
  const pend = kind => S.inbox.filter(x => x.ref === 'add/' + kind && !x.deleted);
  const addVal = x => { try { const v = JSON.parse(String((x && x.value) || '')); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dowOf = ymd => asDate(ymd).getUTCDay();
  const onToday = c => !Array.isArray(c.days) || !c.days.length || c.days.indexOf(dowOf(todayYMD())) >= 0;
  const pendChecks = () => pend('check').map(x => Object.assign({}, addVal(x), { pending: x.id, mine: true })).filter(x => x.id && x.label && Array.isArray(x.options) && x.options.length);
  const daysText = days => {
    const d = (Array.isArray(days) ? days : []).filter(n => n >= 0 && n <= 6).sort();
    if (!d.length || d.length === 7) return 'every day';
    if (d.join() === '1,2,3,4,5') return 'weekdays';
    if (d.join() === '0,6') return 'weekends';
    return d.map(n => DOW[n]).join(', ');
  };
  const REPEATS = [['', 'Just once'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Every week'], ['monthly', 'Every month']];
  const PARTS = [['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening']];
  const repeatText = r => (REPEATS.find(x => x[0] === r && r) || ['', ''])[1];
  /* "15:00" -> "3:00 PM"; "morning" -> "Morning"; a time the run wrote as "3:00 PM" stays as it is. */
  function timeText(t) {
    const s = String(t || ''); const m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (m) { const h = Number(m[1]) % 24; return ((h % 12) || 12) + ':' + m[2] + (h < 12 ? ' AM' : ' PM'); }
    const p = PARTS.find(x => x[0] === s.toLowerCase()); return p ? p[1] : s;
  }
  function timeSort(t) {
    const s = String(t || ''); const m = /^(\d{1,2}):(\d{2})$/.exec(s); if (m) return Number(m[1]) + Number(m[2]) / 60;
    const c = clockOf(s); if (c != null) return c;
    return /morn/i.test(s) ? 9 : /after/i.test(s) ? 14 : /even|night/i.test(s) ? 19 : 24;
  }
  /* The day a reminder next falls on, on or after `from`. A one-time reminder keeps its own day. */
  function nextOn(due, rep, from) {
    if (!validYMD(due)) return '';
    if (!rep || due >= from) return due;
    if (rep === 'daily') return from;
    if (rep === 'weekdays') { let d = from; while (dowOf(d) === 0 || dowOf(d) === 6) d = addDays(d, 1); return d; }
    if (rep === 'weekly') return addDays(due, Math.ceil(dayDiff(from, due) / 7) * 7);
    if (rep === 'monthly') {
      const want = Number(due.slice(8)); let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
      for (let i = 0; i < 3; i++) {
        const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const d = y + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(want, last)).padStart(2, '0');
        if (d >= from) return d;
        m++; if (m > 12) { m = 1; y++; }
      }
    }
    return due;
  }
  const dayOfIso = iso => (Date.parse(iso || '') ? fYMD.format(new Date(iso)) : '');
  /* Every reminder he has: the filed ones (loops of kind "reminder") and the ones still waiting in the inbox. `on` is the
     day it falls on now; a repeating one counts as done only when it was done on or after that day. */
  function reminders() {
    const t = todayYMD(); const out = [];
    loopList().filter(L => L.kind === 'reminder' && L.title && validYMD(L.due) && (L.status === 'open' || L.status === 'done')).forEach(L => {
      const rep = String(L.repeat || ''); const on = nextOn(L.due, rep, t); const doneDay = L.status === 'done' ? dayOfIso(L.doneAt) || t : '';
      out.push({ id: L.id, loop: L, title: L.title, on: on, time: L.time || '', repeat: rep, done: !!doneDay && (!rep || doneDay >= on) });
    });
    pend('reminder').forEach(x => {
      const v = addVal(x); const rep = REPEATS.some(r => r[0] === v.repeat) ? v.repeat : ''; const title = String(v.t || '').trim();
      if (!title || !validYMD(v.due)) return;
      const on = nextOn(v.due, rep, t);
      const doneDay = S.inbox.filter(n => n.ref === 'add/done/' + x.id).map(n => n.day || dayOfIso(n.at)).sort().pop() || '';
      out.push({ id: x.id, pending: true, title: title, on: on, time: String(v.time || ''), repeat: rep, done: !!doneDay && (!rep || doneDay >= on) });
    });
    return out.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0) || timeSort(a.time) - timeSort(b.time) || a.title.localeCompare(b.title));
  }
  /* Today's reminders that today's list doesn't already carry: due today, or a one-time one still open from an earlier day. */
  function todaysReminders(d) {
    const t = todayYMD(); const listed = {};
    if (d && d.date === t) (d.today || []).forEach(it => { if (it.loopId) listed[it.loopId] = true; });
    return reminders().filter(r => !(r.loop && listed[r.loop.id]) && (r.on === t || (r.on < t && !r.repeat && !r.done)));
  }
  /* In a sentence a part of the day reads "in the evening"; a clock time reads "3:00 PM". */
  const partSay = t => (PARTS.some(p => p[0] === t) ? 'in the ' + t : timeText(t));
  const whenText = (on, time) => { const n = dayDiff(on, todayYMD()); const day = n === 0 ? 'today' : n === 1 ? 'tomorrow' : fShort.format(asDate(on)); return day + (time ? ', ' + partSay(time) : ''); };
  function nextPassText() { const c = clockNow(); return c < 8 ? 'before 9 this morning' : c < 13 ? 'about 1:15 this afternoon' : 'before 9 tomorrow morning'; }
  /* Near the top of Today: the day's reminders, with a box to tick. */
  function remindersBlock(d) {
    const list = todaysReminders(d); if (!list.length) return '';
    const t = todayYMD();
    return '<section class="sec" aria-labelledby="rmH"><h2 class="h" id="rmH">Reminders</h2><ul class="tlist">' + list.map(r => {
      const when = [r.on < t ? 'From ' + fWeekday.format(asDate(r.on)) : '', timeText(r.time)].filter(Boolean).join(' · ');
      return '<li class="trow' + (r.done ? ' on' : '') + '"><button class="tick" type="button" data-act="remtick" data-id="' + esc(r.id) + '" aria-pressed="' + (r.done ? 'true' : 'false') + '" aria-label="' + esc((r.done ? 'Done: ' : 'Mark done: ') + r.title) + '"></button>' +
        '<div class="tmain">' + (when ? '<div class="ttime">' + esc(when) + '</div>' : '') + '<div class="ttitle">' + esc(r.title) + '</div>' +
        (r.repeat ? '<div class="tnote">' + esc(repeatText(r.repeat)) + (r.done ? '. Back ' + esc(whenText(nextOn(r.on, r.repeat, addDays(r.on, 1)), '')) + '.' : '') + '</div>' : '') + '</div></li>';
    }).join('') + '</ul></section>';
  }
  const chip = (act, id, label, on) => '<button class="chip" type="button" data-act="' + act + '" data-id="' + esc(id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(label) + '</button>';
  const formEnd = (act, label) => '<div class="row"><button class="btn primary" type="button" data-act="' + act + '">' + label + '</button><button class="btn quiet" type="button" data-act="addopen" data-id="">Cancel</button></div>';
  function remForm() {
    const R = S.addR; const t = todayYMD(); const clock = /^\d{1,2}:\d{2}$/.test(R.time) ? R.time : '';
    return '<div class="card addf">' +
      '<label>What should it say?<input class="field" id="arTitle" type="text" maxlength="150" placeholder="Call the pharmacy about the refill" autocomplete="off"></label>' +
      '<div class="seg"><span class="meta">Which day?</span><div class="chips">' + [['Today', t], ['Tomorrow', addDays(t, 1)], ['In a week', addDays(t, 7)]].map(c => chip('arday', c[1], c[0], R.due === c[1])).join('') + '</div>' +
      '<input class="field" id="arDue" data-r="due" type="date" min="' + t + '" value="' + esc(R.due) + '" aria-label="The day"></div>' +
      '<div class="seg"><span class="meta">What time? Leave it open for any time that day.</span><div class="chips">' + PARTS.map(p => chip('arpart', p[0], p[1], R.time === p[0])).join('') + '</div>' +
      '<input class="field" id="arTime" data-r="time" type="time" value="' + esc(clock) + '" aria-label="A time"></div>' +
      '<div class="seg"><span class="meta">Does it repeat?</span><div class="chips">' + REPEATS.map(p => chip('arrep', p[0] || 'once', p[1], R.repeat === p[0])).join('') + '</div></div>' +
      formEnd('remsave', 'Set the reminder') +
      '<p class="meta">On its day it sits at the top of Today, and it waits in Loops until then. The Landing can’t ring at the time itself; your phone’s alarm can.</p></div>';
  }
  const ANSWERS = [['yesno', 'Yes / No', ['Yes', 'No']], ['lev', 'Low / OK / Good', ['Low', 'OK', 'Good']], ['amt', 'None / Some / A lot', ['None', 'Some', 'A lot']], ['scale', '1 to 5', ['1', '2', '3', '4', '5']], ['own', 'My own words', null]];
  function checkForm() {
    const C = S.addC;
    return '<div class="card addf">' +
      '<label>The question<input class="field" id="acLabel" type="text" maxlength="60" placeholder="Took my vitamins?" autocomplete="off"></label>' +
      '<div class="seg"><span class="meta">The answers you tap</span><div class="chips">' + ANSWERS.map(a => chip('acans', a[0], a[1], C.ans === a[0])).join('') + '</div>' +
      (C.ans === 'own' ? '<input class="field" id="acOwn" type="text" maxlength="90" placeholder="Two to four, with commas: Skipped, Some, All of it" autocomplete="off" aria-label="Your own answers, with commas between">' : '') + '</div>' +
      '<div class="seg"><span class="meta">Which days?</span><div class="chips">' + chip('acfreq', 'daily', 'Every day', C.freq === 'daily') + chip('acfreq', 'weekdays', 'Weekdays', C.freq === 'weekdays') + chip('acfreq', 'pick', 'Pick the days', C.freq === 'pick') + '</div>' +
      (C.freq === 'pick' ? '<div class="chips" aria-label="Days of the week">' + DOW.map((n, i) => chip('acday', String(i), n, C.days.indexOf(i) >= 0)).join('') + '</div>' : '') + '</div>' +
      formEnd('checksave', 'Add the check-in') +
      '<p class="meta">It joins Right now, just below, on the days you pick. Each answer is saved with the day, like energy and sleep, and the editions take it into account.</p></div>';
  }
  const HINTS = [['daily', 'Every day on my list'], ['weekly', 'On my weekly checklist'], ['track', 'Something to keep track of'], ['ask', 'A question to ask me']];
  function otherForm() {
    return '<div class="card addf">' +
      '<label>What would you like The Landing to do?<textarea class="field" id="aoText" rows="3" maxlength="600" placeholder="Every Sunday night, a short checklist for the week ahead"></textarea></label>' +
      '<div class="seg"><span class="meta">Roughly what kind of thing? Only if it helps.</span><div class="chips">' + HINTS.map(x => chip('aohint', x[0], x[1], S.addO === x[0])).join('') + '</div></div>' +
      formEnd('othersave', 'Send it to Claude') +
      '<p class="meta">The next pass, ' + nextPassText() + ', builds it from what the page already has (a daily item, a weekly one, a list, a question) and tells you where it went. If it would take changing the page itself, it says so plainly instead.</p></div>';
  }
  /* What he has added: reminders still to come, his own check-ins, and anything still waiting for the next pass. */
  function mineBlock() {
    const t = todayYMD(); const arm = k => S.mArm === k;
    /* Still to come: every repeating one (at its next day, once today's is done) and each one-time one not yet done. */
    const rem = reminders().filter(r => r.repeat || !r.done).map(r => (r.repeat && r.done ? Object.assign({}, r, { on: nextOn(r.on, r.repeat, addDays(r.on, 1)) }) : r))
      .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0) || timeSort(a.time) - timeSort(b.time));
    const shown = S.remAll ? rem : rem.slice(0, 4);
    const stops = {}; pend('stopcheck').forEach(x => { stops[String(x.value || '')] = true; });
    const mine = cfgList('checkin').filter(x => x && x.id && x.mine && !stops[x.id]).concat(pendChecks().filter(x => !stops[x.id] && !cfgList('checkin').some(c => c && c.id === x.id)));
    const other = pend('other');
    const del = (act, id, label, k) => '<button class="link" type="button" data-act="' + act + '" data-id="' + esc(id) + '">' + (arm(k) ? 'Tap again' : label) + '</button>';
    let h = '';
    if (rem.length) h += '<div><p class="steps-h">Reminders · ' + rem.length + '</p><div>' + shown.map(r =>
      '<div class="mrow"><span><span class="mt">' + esc(r.title) + '</span> <span class="meta">' + esc(whenText(r.on, r.time)) + (r.repeat ? ' · ' + esc(repeatText(r.repeat).toLowerCase()) : '') + (r.pending ? ' · being filed' : '') + '</span></span>' +
      del('mrem', r.id, 'Remove', 'rem:' + r.id) + '</div>').join('') + '</div>' +
      (rem.length > 4 ? '<div class="row"><button class="link" type="button" data-act="remall">' + (S.remAll ? 'Show the next four' : 'Show all ' + rem.length) + '</button></div>' : '') + '</div>';
    if (mine.length) h += '<div><p class="steps-h">Your check-ins · ' + mine.length + '</p><div>' + mine.map(c =>
      '<div class="mrow"><span><span class="mt">' + esc(c.label) + '</span> <span class="meta">' + esc(c.options.map(o => o.t).join(' / ')) + ' · ' + esc(daysText(c.days)) + (c.pending ? ' · being filed' : '') + '</span></span>' +
      del('mstop', c.pending || c.id, 'Stop asking', 'chk:' + (c.pending || c.id)) + '</div>').join('') + '</div></div>';
    if (other.length) h += '<div><p class="steps-h">Waiting for the next pass</p><div>' + other.map(x =>
      '<div class="mrow"><span class="meta">' + esc(String(x.text || '').replace(/^New for The Landing[^:]*:\s*/, '')) + '</span>' + del('mdel', x.id, 'Remove', 'del:' + x.id) + '</div>').join('') + '</div></div>';
    return h ? '<div class="card mine">' + h + '</div>' : '<p class="meta">Pick one. What you add shows up here, and reaches the next edition ' + nextPassText() + '.</p>';
  }
  function addBlock() {
    const kinds = [['reminder', 'A reminder', 'on a day you pick'], ['check', 'A check-in', 'a one-tap question'], ['habit', 'A habit', 'one at a time'], ['other', 'Something else', 'in your own words']];
    const habitHere = S.add === 'habit' && !!S.hEdit && S.hEdit.from === 'add';
    return '<section class="sec" id="addSec" aria-labelledby="ciA"><h2 class="h" id="ciA">Add to The Landing</h2><div class="kinds">' +
      kinds.map(k => '<button class="kind" type="button" data-act="addopen" data-id="' + k[0] + '" aria-pressed="' + (S.add === k[0] ? 'true' : 'false') + '"><b>' + k[1] + '</b><span>' + k[2] + '</span></button>').join('') + '</div>' +
      (S.add === 'reminder' ? remForm() : S.add === 'check' ? checkForm() : S.add === 'other' ? otherForm() : habitHere ? habitEditor() : mineBlock()) + '</section>';
  }

  /* ---------- the hour ----------
     The top of Today changes through the day: the plan in the morning, the one thing in the hour he says hard things
     go best, what's left in the afternoon, the evening's items at night, with how the day went and tonight's bedtime. It reads the clock; no run needed. */
  function hardWindow() {
    const pref = S.prefs && S.prefs.hardThingTime; const A = askList().find(a => a.sets === 'hardThingTime' && a.status === 'answered');
    const v = String((pref && pref.value) || (A && A.answer) || '');
    if (/first thing/i.test(v)) return { from: 7, to: 10, said: 'first thing' };
    if (/late morning/i.test(v)) return { from: 10, to: 12, said: 'late in the morning' };
    if (/evening/i.test(v)) return { from: 18, to: 21, said: 'in the evening' };
    if (/after lunch/i.test(v)) return { from: 12.5, to: 15.5, said: 'after lunch' };
    return { from: 12.5, to: 15.5, said: '' };
  }
  function nowCard(d) {
    const t = clockNow(); const ticks = d.ticks || {}; const c = checkin();
    const items = (Array.isArray(d.today) ? d.today : []).filter(it => it && it.title);
    const isDone = it => { const L = it.loopId && S.loops[it.loopId]; return L ? L.status === 'done' : !!ticks[it.id]; };
    const left = items.filter(it => it.kind !== 'event' && it.kind !== 'holiday' && !isDone(it));
    const next = items.map(it => ({ it: it, c: clockOf(it.time) })).filter(x => x.c != null && x.c > t - 0.25 && !isDone(x.it)).sort((a, b) => a.c - b.c)[0];
    const ch = oneChoice(d, true); const o = ch.o && ch.o.title ? ch.o : null;
    const L = (o && o.loopId && S.loops[o.loopId]) || null;
    const oneOpen = !!o && (!L || (L.status === 'open' && !isSnoozed(L)));
    const oneLanded = !!(L && L.status === 'done');
    const w = hardWindow();
    const nextLine = next ? '<p><b>Next:</b> ' + esc(next.it.time) + ' · ' + esc(next.it.title) + '</p>' : '';
    const pm = d.afternoon && d.afternoon.line ? '<p class="meta">After lunch' + (d.afternoon.writtenLabel ? ', ' + esc(d.afternoon.writtenLabel) : '') + ': ' + esc(d.afternoon.line) + '</p>' : '';
    let eyebrow, body;
    if (oneOpen && t >= w.from && t < w.to) {
      eyebrow = 'Your hour for the hard thing';
      body = (w.said ? '<p class="meta">You said hard things go best ' + w.said + '.</p>' : '') + '<h3>' + esc(o.title) + '</h3>' +
        (o.firstStep ? '<p><b>First two minutes:</b> ' + esc(o.firstStep) + '</p>' : '') +
        (o.waiting ? '<p>' + esc(o.waiting) + '</p>' : '') + (o.after ? '<p class="meta">Then: ' + esc(o.after) + '</p>' : '') +
        (c.energy === 'low' ? '<p class="meta">Low-energy day: the first two minutes are plenty.</p>' : '') + pm;
    } else if (t < 12) {
      eyebrow = 'This morning';
      body = (nextLine || '<p>Nothing on the clock this morning.</p>') + (oneOpen && t < w.from ? '<p class="meta">The one thing waits for ' + (w.said || 'early afternoon') + ': ' + esc(o.title) + '.</p>' : '');
    } else if (t < 17) {
      eyebrow = 'This afternoon';
      body = (oneLanded ? '<p>The one thing has landed.</p>' : oneOpen ? '<p>The one thing is still open, and two minutes is enough to start it.</p>' : '') + nextLine +
        '<p class="meta">' + (left.length ? left.length + ' thing' + (left.length === 1 ? '' : 's') + ' left on today\'s list.' : 'Today\'s list is clear.') + '</p>' + pm;
    } else if (t < 21.5) {
      const eve = left.filter(it => { const k = clockOf(it.time); return k != null ? k >= 17 : /even|tonight|night/i.test(String(it.time || '')); }).slice(0, 3);
      eyebrow = 'This evening';
      body = (eve.length ? '<p>' + eve.map(it => esc(it.title)).join(' · ') + '</p>' : '<p>Nothing left that needs you tonight.</p>') +
        (oneLanded ? '<p class="meta">The one thing landed today.</p>' : '') + pm + closeHere() + bedtimeLine();
    } else {
      const landed = items.filter(isDone).length + loopList().filter(x => x.status === 'done' && Date.parse(x.doneAt || '') && fYMD.format(new Date(x.doneAt)) === todayYMD() && !items.some(it => it.loopId === x.id)).length;
      eyebrow = 'The day is done';
      body = '<p>' + (landed ? landed + ' thing' + (landed === 1 ? '' : 's') + ' landed today.' : 'Nothing more is owed tonight. What didn\'t happen keeps.') + '</p>' + closeHere() + '<p class="meta">Tomorrow\'s page is ready before 9.</p>' + bedtimeLine();
    }
    return '<section class="now" aria-label="Right now"><div class="eyebrow">' + eyebrow + '</div>' + body + '</section>';
  }

  function loopActions(L, opts) {
    opts = opts || {};
    const id = esc(L.id);
    if (L.status === 'done') return '<div class="row"><span class="meta">Landed ' + esc(ago(L.doneAt)) + '</span><button class="link" type="button" data-act="reopen" data-id="' + id + '">Undo</button></div>';
    if (L.kind === 'reminder' && L.status === 'open') return '<div class="row"><button class="btn small primary" type="button" data-act="done" data-id="' + id + '">Done</button>' +
      '<button class="btn small quiet" type="button" data-act="drop" data-id="' + id + '">' + (S.dropArm === L.id ? 'Tap again to remove it' : 'Remove the reminder') + '</button></div>';
    if (L.status === 'unsure') return '<div class="row"><button class="btn small primary" type="button" data-act="done" data-id="' + id + '">Done</button><button class="btn small" type="button" data-act="still" data-id="' + id + '">Still open</button><button class="btn small quiet" type="button" data-act="drop" data-id="' + id + '">' + (S.dropArm === L.id ? 'Tap again to let it go' : 'Not mine') + '</button></div>';
    if (L.status === 'waiting') return '<div class="row"><button class="btn small primary" type="button" data-act="done" data-id="' + id + '">It\'s done</button><button class="btn small" type="button" data-act="still" data-id="' + id + '">Back with me</button><button class="btn small quiet" type="button" data-act="drop" data-id="' + id + '">' + (S.dropArm === L.id ? 'Tap again to let it go' : 'Let it go') + '</button></div>';
    return '<div class="row"><button class="btn small primary" type="button" data-act="done" data-id="' + id + '">I did it</button>' +
      (isSnoozed(L) ? '<span class="meta">Set down until ' + esc(fShort.format(asDate(L.snoozeUntil))) + '</span>' : '<button class="btn small" type="button" data-act="pass" data-id="' + id + '">Not today</button>') +
      '<button class="btn small quiet" type="button" data-act="drop" data-id="' + id + '">' + (S.dropArm === L.id ? 'Tap again to let it go' : 'Let it go') + '</button>' +
      (S.sample && !opts.noHelp ? '<button class="link" type="button" data-act="help" data-id="' + id + '">Help me start</button>' : '') + '</div>';
  }
  function parseSteps(text) {
    return String(text || '').split('\n').map(l => (/^\s*\d+[.)]\s+(.+)$/.exec(l) || [])[1]).filter(Boolean).map(s => s.trim().slice(0, 160)).slice(0, 6);
  }
  const loopSteps = L => (Array.isArray(L.steps) ? L.steps.filter(s => s && s.id && s.text) : []);
  function helpBlock(id) {
    const h = S.help[id]; if (!h) return '';
    const L = S.loops[id];
    const canList = !h.busy && L && !loopSteps(L).length && parseSteps(h.text).length >= 2;
    return '<div class="helpout" aria-live="polite">' + esc(h.text) + '</div>' + (h.busy ? '' : '<div class="row">' +
      (canList ? '<button class="btn small" type="button" data-act="mksteps" data-id="' + esc(id) + '">Make these a checklist</button>' : '') +
      '<button class="link" type="button" data-act="copyhelp" data-id="' + esc(id) + '">Copy</button><button class="link" type="button" data-act="hidehelp" data-id="' + esc(id) + '">Hide</button></div>');
  }
  /* A loop's small steps as a tickable list. Ticks are saved on the loop, so they survive a refresh and a new edition. */
  function stepsBlock(L, live) {
    const st = loopSteps(L); if (!st.length) return '';
    const tk = L.stepTicks || {}; const n = st.filter(s => tk[s.id]).length;
    return '<div><div class="steps-h">Step by step · ' + n + ' of ' + st.length + '</div><ul class="steps">' + st.map(s => {
      const on = !!tk[s.id];
      return '<li class="' + (on ? 'on' : '') + '">' + (live ? '<button class="tick" type="button" data-act="step" data-id="' + esc(L.id) + '" data-val="' + esc(s.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc((on ? 'Done: ' : 'Mark done: ') + s.text) + '"></button>' : '') +
        '<span>' + esc(s.text) + '</span></li>';
    }).join('') + '</ul>' + (live && n === st.length && L.status !== 'done' ? '<p class="meta">Every step is ticked. Tap I did it to land it.</p>' : '') + '</div>';
  }
  /* After "Not today": one optional tap on what got in the way. It changes how the thing comes back. */
  function blockerRow(L) {
    if (L.passedOn !== todayYMD()) return '';
    if (L.blocker && L.blockerOn === todayYMD()) { const b = BLOCKS.find(x => x[0] === L.blocker); return '<p class="meta">In the way: ' + esc(b ? b[1].toLowerCase() : L.blocker) + '. Noted. It shapes how this one comes back.</p>'; }
    return '<div class="seg"><span class="meta">What got in the way? One tap, and only if you feel like it.</span><div class="chips">' + BLOCKS.map(b => '<button class="chip" type="button" data-act="block" data-id="' + esc(L.id) + '" data-val="' + b[0] + '">' + b[1] + '</button>').join('') + '</div></div>';
  }
  /* One question, with its buttons. kind: choice (default), multi, text or number. */
  function askCard(A, pos) {
    const id = esc(A.id); const kind = A.kind || 'choice';
    const opts = Array.isArray(A.options) ? A.options : [];
    let h = '<div class="ask">' + (pos ? '<div class="of">' + esc(pos) + '</div>' : '') + '<p class="q">' + esc(A.text) + '</p>';
    if (kind === 'multi') {
      const sel = S.multi[A.id] || {};
      h += '<div class="row">' + opts.map((o, i) => '<button class="btn small" type="button" data-act="pick" data-id="' + id + '" data-val="' + i + '" aria-pressed="' + (sel[i] ? 'true' : 'false') + '">' + esc(o) + '</button>').join('') + '</div>';
      if (A.allowOther) h += '<div class="row"><input class="field" id="ans-' + id + '" type="text" maxlength="300" placeholder="Or in your own words" aria-label="Your own answer"></div>';
      h += '<div class="row"><button class="btn small primary" type="button" data-act="ansmulti" data-id="' + id + '">Save</button><span class="meta">Pick any that fit.</span></div>';
    } else if (kind === 'text' || kind === 'number') {
      h += '<div class="row"><input class="field" id="ans-' + id + '" type="text"' + (kind === 'number' ? ' inputmode="decimal"' : '') + ' maxlength="300" placeholder="' + (kind === 'number' ? 'A number' : 'A few words') + '" aria-label="' + esc(A.text) + '"><button class="btn small primary" type="button" data-act="anstext" data-id="' + id + '">Save</button></div>';
    } else {
      h += '<div class="row">' + opts.map((o, i) => '<button class="btn small" type="button" data-act="ans" data-id="' + id + '" data-val="' + i + '">' + esc(o) + '</button>').join('') + '</div>';
      if (A.allowOther) h += '<div class="row"><input class="field" id="ans-' + id + '" type="text" maxlength="300" placeholder="Or in your own words" aria-label="Your own answer"><button class="btn small" type="button" data-act="anstext" data-id="' + id + '">Save</button></div>';
    }
    return h + (A.why ? '<p class="why">Why I ask: ' + esc(A.why) + '</p>' : '') + '<div class="row"><button class="link" type="button" data-act="skipask" data-id="' + id + '">Skip this one</button></div></div>';
  }
  /* The day's one-tap checks (energy, sleep, mood, body, and any he added). Check in shows them all. Today asks one at a
     time (December 23, 2026): the first without an answer, with the answers so far on one line above it. Until then Today
     only ever asked the first, and the others waited under Check in. "Skip the rest" ends it for the day, on this
     device. */
  function checkRow(k, cur) {
    const kid = esc(k.id);
    return '<div class="seg"><span class="lab">' + esc(k.label) + '</span><div class="row">' + k.options.map(o => '<button class="btn small" type="button" data-act="check" data-id="' + kid + '" data-val="' + esc(o.v) + '" aria-pressed="' + (cur === o.v ? 'true' : 'false') + '">' + esc(o.t) + '</button>').join('') + '</div></div>';
  }
  const checksSkipped = () => { if (S.cSkip === todayYMD()) return true; try { return localStorage.getItem('tl.cskip') === todayYMD(); } catch (e) { return false; } };
  function checkStrip(compact) {
    const c = checkin(), list = checks().slice(0, 8);
    if (!compact) return list.map(k => checkRow(k, c[k.id])).join('');
    const said = list.filter(k => c[k.id]), next = checksSkipped() ? null : list.find(k => !c[k.id]);
    return (said.length ? '<div class="chips">' + said.map(k => {
      const o = k.options.find(x => x.v === c[k.id]), a = o ? o.t : c[k.id];
      return '<button class="chip said" type="button" data-act="check" data-id="' + esc(k.id) + '" data-val="" aria-label="' + esc(k.label + ': ' + a + '. Tap to change it.') + '">' + esc(k.label) + ' <b>' + esc(a) + '</b></button>';
    }).join('') + '</div>' : '') +
      (next ? checkRow(next, '') + (said.length ? '<button class="link inline skip" type="button" data-act="checkskip">Skip the rest</button>' : '') : '');
  }

  /* The edition may carry up to two other candidates. Which one he is looking at is saved with the day's check-in. */
  const altKey = x => String((x && (x.loopId || x.title)) || '');
  function oneChoice(d, actionable) {
    const base = d.oneThing || {};
    const alts = (Array.isArray(base.alternates) ? base.alternates : []).filter(x => x && x.title);
    const sw = actionable ? String(checkin().swappedTo || '') : '';
    const at = sw ? alts.findIndex(x => altKey(x) === sw) + 1 : 0;
    return { base: base, alts: alts, at: at, o: at ? alts[at - 1] : base };
  }
  function renderOne(d) {
    if (!d.oneThing || !d.oneThing.title) return '';
    const actionable = S.dayIdx === 0;
    const ch = oneChoice(d, actionable); const o = ch.o;
    const L = (o.loopId && S.loops[o.loopId]) || null;
    const a = areaOf(o.area || (L && L.area));
    const swap = actionable && ch.alts.length && S.db ? '<div class="row"><button class="link" type="button" data-act="swap">' + (ch.at === ch.alts.length ? 'Back to the first one' : 'Show me a different one') + '</button></div>' : '';
    const metaBits = [];
    if (o.minutes) metaBits.push('about ' + esc(o.minutes) + ' minutes');
    if (a.name) metaBits.push(esc(a.name));
    if (L && validYMD(L.due)) metaBits.push(esc(dueText(L.due)));
    if (L && L.status === 'done') {
      return '<section class="one landed" aria-label="The one thing"><div class="eyebrow">Landed</div><h2>' + esc(o.title) + '</h2><p class="why">That one is off your plate. ' + esc(o.landedNote || 'Tomorrow brings a different one.') + '</p>' + loopActions(L) + '</section>';
    }
    if (L && L.status === 'dropped') {
      return '<section class="one set" aria-label="The one thing"><div class="eyebrow">Let go</div><h2>' + esc(o.title) + '</h2><p class="why">Off the list. If it turns out to matter, add it back from Loops.</p><div class="row"><button class="link" type="button" data-act="reopen" data-id="' + esc(L.id) + '">Put it back</button></div>' + swap + '</section>';
    }
    if (L && L.status === 'waiting') {
      return '<section class="one set" aria-label="The one thing"><div class="eyebrow">Waiting on someone</div><h2>' + esc(o.title) + '</h2><p class="why">It\'s in someone else\'s hands for now. It stays on the list under Waiting.</p>' + loopActions(L) + swap + '</section>';
    }
    if (L && actionable && isSnoozed(L)) {
      return '<section class="one set" aria-label="The one thing"><div class="eyebrow">Set down for today</div><h2>' + esc(o.title) + '</h2><p class="why">Fine. It comes back around. Never miss twice.</p>' + blockerRow(L) + '<div class="row"><button class="link" type="button" data-act="unpass" data-id="' + esc(L.id) + '">Pick it back up</button></div>' + swap + '</section>';
    }
    const low = actionable && checkin().energy === 'low';
    return '<section class="one" aria-label="The one thing"><div class="eyebrow">' + (ch.at ? 'Another option · ' + (ch.at + 1) + ' of ' + (ch.alts.length + 1) : 'The one thing') + '</div><h2>' + esc(o.title) + '</h2>' +
      (o.why ? '<p class="why">' + esc(o.why) + '</p>' : '') +
      (o.firstStep ? '<div class="first"><span class="lab">First two minutes</span><p>' + esc(o.firstStep) + '</p></div>' : '') +
      (o.waiting ? '<p class="meta">' + esc(o.waiting) + '</p>' : '') + (o.after ? '<p class="meta">Then: ' + esc(o.after) + '</p>' : '') +
      (low ? '<p class="soft">Low-energy day. The first two minutes are plenty; the rest can wait for a better hour.</p>' : '') +
      (L ? stepsBlock(L, actionable) : '') +
      (o.script ? '<div class="script"><button class="link" type="button" data-act="script" aria-expanded="' + (S.scriptOpen ? 'true' : 'false') + '">' + (S.scriptOpen ? 'Hide the words' : 'What to say') + '</button>' + (S.scriptOpen ? '<p>' + esc(o.script) + '</p>' : '') + '</div>' : '') +
      (L && actionable ? loopActions(L) + helpBlock(L.id) + handBlock(L, !!S.db) : '') + swap +
      (metaBits.length ? '<p class="meta">' + metaBits.join(' · ') + '</p>' : '') + '</section>';
  }

  /* His words about one line of today's list. A line tied to a task goes through that task; any other line goes in as
     a note that names the edition and the line, so the next pass knows exactly which one he meant. */
  const tellPrefix = it => 'About "' + String(it.title || '').slice(0, 120) + '" on today\'s list: ';
  const tellRef = (d, it) => 'today/' + d.date + '/' + it.id;
  function todaySent(d, it, LT) {
    if (LT) { const h = hand(LT); return h && h.status === 'asked' ? { text: String(h.changes || ''), id: LT.id, act: 'handback' } : null; }
    const ref = tellRef(d, it); const n = S.inbox.filter(x => x.kind === 'capture' && x.ref === ref).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    if (!n) return null;
    const pre = tellPrefix(it); const text = String(n.text || '');
    return { text: text.indexOf(pre) === 0 ? text.slice(pre.length) : text, id: n.id, act: 'uncap' };
  }
  /* ---------- the workout: a box for each move ----------
     Asked for on November 23, 2026: a daily workout with boxes to tick. The daily line came first, with the moves in a
     sentence under it. Since December 23 each move has its own boxes, one for each time it is done.
     The moves live in his settings, not in this file: meta/config.workout { item: the id of the daily line, times: how often
     each move is done, days: { A: [{ id, name, count }], B: [...] } }. The line's title says which day it is ("Day A").
     A box is a tick on that day's edition, "<item>:<move>:<time>", beside the line's own tick, so it is saved and carried
     like any other. One move counts: the first box ticks the line, and the habit tied to it, and clearing the last one
     clears the line again. */
  const MOVES_SAID = /\s*(?:Each move done|One move counts)[^.]*\./g;           // what the boxes say already, left out of the line's note
  function workoutOf(it) {
    const W = S.config.workout; if (!W || typeof W !== 'object' || !it || it.loopId || it.id !== W.item) return null;
    const on = /\bDay ([A-Z])\b/.exec(String(it.title || '')); const list = on && W.days && W.days[on[1]];
    const moves = (Array.isArray(list) ? list : []).filter(m => m && m.id && m.name).slice(0, 8); if (!moves.length) return null;
    const times = Math.min(4, Math.max(1, Math.round(Number(W.times)) || 1));
    const key = (m, n) => it.id + ':' + m.id + ':' + n; const keys = [];
    moves.forEach(m => { for (let n = 1; n <= times; n++) keys.push(key(m, n)); });
    return { moves: moves, times: times, key: key, keys: keys };
  }
  function workoutBlock(d, it, W) {
    const tk = d.ticks || {}; const done = W.keys.filter(k => tk[k]).length; const nth = ['1st', '2nd', '3rd', '4th'].slice(0, W.times);
    return '<div class="wk" style="--times:' + W.times + '">' +
      (W.times > 1 ? '<div class="wk-r wk-h" aria-hidden="true"><span>Each one ' + ['twice', 'three times', 'four times'][W.times - 2] + '</span>' + nth.map(x => '<i>' + x + '</i>').join('') + '</div>' : '') +
      W.moves.map(m => '<div class="wk-r"><span>' + esc(m.name) + (m.count ? ' <small>' + esc(m.count) + '</small>' : '') + '</span>' + nth.map((x, i) => {
        const k = W.key(m, i + 1), on = !!tk[k];
        return '<button class="tick" type="button" data-act="wmove" data-id="' + esc(it.id) + '" data-val="' + esc(k) + '" aria-pressed="' + on + '" aria-label="' + esc((on ? 'Done: ' : 'Mark done: ') + m.name + (W.times > 1 ? ', ' + x + ' time' : '')) + '"></button>';
      }).join('') + '</div>').join('') +
      '<p class="meta" aria-live="polite">' + (!done ? 'One move counts.' : done < W.keys.length ? 'That counts. Stop here or keep going.' : 'All of it. Nicely done.') + '</p></div>';
  }
  const feedLines = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n+/) : []).map(x => String(x == null ? '' : x).trim()).filter(Boolean);
  function renderToday() {
    const d = day(); const top = $('todayTop');
    const note = stateNotice();
    if (!d) {
      paint(top, note || (S.got ? '<p class="notice">No edition has been written yet. The first one arrives in the morning, before 9.</p>' : '<p class="skeleton">Reaching your notes…</p>'));
      paint($('todayFeeds'), ''); paint($('todayComing'), ''); paint($('todayWins'), ''); paint($('todayFoot'), ''); renderCaps(); return;
    }
    const isToday = d.date === todayYMD();
    let h = note + hopNotice();
    h += '<div class="edition"><p class="meta"><b>' + esc(d.long || fLong.format(asDate(d.date))) + '</b> · ' + esc(d.edition || 'Edition') + (d.writtenLabel ? ', written ' + esc(d.writtenLabel) : '') + '</p>' +
      (S.days.length > 1 ? '<div class="ed-nav">' +
      '<button type="button" data-act="older"' + (S.dayIdx >= S.days.length - 1 ? ' disabled' : '') + ' aria-label="Earlier edition">‹ Earlier</button>' +
      '<button type="button" data-act="newer"' + (S.dayIdx <= 0 ? ' disabled' : '') + ' aria-label="Later edition">Later ›</button></div>' : '') + '</div>';
    if (!isToday && S.dayIdx === 0) h += behindNotice(d);
    const live0 = S.dayIdx === 0 && !!S.db;
    if (live0 && isToday) h += nowCard(d);
    if (live0) h += readStrip();
    if (live0) h += remindersBlock(d);
    if (live0) h += habitCard();
    if (live0) { const one = oneChoice(d, true).o; h += backBlock(true, one && one.loopId); }
    h += '<p class="lede">' + esc(d.nameTheDay || '') + '</p>';
    if (d.weather || S.tts) h += '<div class="row">' + (d.weather ? '<p class="weather">' + esc(d.weather) + '</p>' : '') + (S.tts ? '<button class="link" type="button" data-act="speak">' + (S.speaking ? 'Stop reading' : 'Read it to me') + '</button>' : '') + '</div>';
    const live = S.dayIdx === 0 && !!S.db;
    if (live) h += '<div class="quick">' + checkStrip(true) + '</div>';
    h += renderOne(d);

    const items = Array.isArray(d.today) ? d.today : [];
    if (items.length) {
      const ticks = d.ticks || {};
      h += '<section class="sec" aria-labelledby="tH"><h2 class="h" id="tH">Today</h2><ul class="tlist day">' + items.map(it => {
        const L = it.loopId && S.loops[it.loopId];
        const on = L ? L.status === 'done' : !!ticks[it.id];
        const tickable = it.kind !== 'event' && it.kind !== 'holiday';
        const LT = canTellLoop(L) ? L : null;                       // a line tied to a task speaks through that task
        const sent = live && !on ? todaySent(d, it, LT) : null;
        const canEdit = live && !on && !sent && !(LT && handBack(LT));
        const editing = canEdit && S.itemTell === it.id;
        const W = live ? workoutOf(it) : null; const moved = W ? W.keys.filter(k => ticks[k]).length : 0;
        const boxes = W && (moved || !on) ? workoutBlock(d, it, W) : '';                                // ticked as a whole: no need for the moves
        const note = W ? String(it.note || '').replace(MOVES_SAID, '').trim() : it.note;
        return '<li class="trow' + (on ? ' on' : '') + (boxes && moved < W.keys.length ? ' going' : '') + '">' +
          (tickable ? '<button class="tick" type="button" data-act="tick" data-id="' + esc(it.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc((on ? 'Done: ' : 'Mark done: ') + it.title) + '"></button>' : '<span class="tslot"><i></i></span>') +
          '<div class="tmain">' + (it.time ? '<div class="ttime">' + esc(it.time) + '</div>' : '') + '<div class="ttitle">' + esc(it.title) + '</div>' + (note ? '<div class="tnote">' + esc(note) + '</div>' : '') +
          (canEdit && LT && offersHand(LT) ? '<div class="row thand">' + handButton(LT) + '</div>' : '') +
          (sent ? '<div class="tsent">' + (sent.text ? 'Sent to Claude: ' + esc(sent.text) : 'Handed to Claude. It comes back with the next edition.') + ' <button class="link" type="button" data-act="' + sent.act + '" data-id="' + esc(sent.id) + '">Take it back</button></div>' : '') +
          '</div>' +
          (canEdit ? '<button class="tedit" type="button" data-act="telltoday" data-id="' + esc(it.id) + '" aria-expanded="' + editing + '" aria-label="' + esc('Edit and send to Claude: ' + it.title) + '">' + (editing ? 'Close' : 'Edit') + '</button>' : '') +
          dot(it.area) + boxes +
          (editing ? '<div class="linkbox"><input class="hand-in" id="tf-' + esc(it.id) + '" type="text" maxlength="600" placeholder="' + TELL_PH + '" aria-label="' + TELL_PH + '"><button class="btn small primary" type="button" data-act="tellitem" data-id="' + esc(it.id) + '">Send to Claude</button></div>' : '') + '</li>';
      }).join('') + '</ul></section>';
    }

    const oa = live ? openAsks() : [];
    const q = d.question;
    if (q && q.text && (q.answered || !oa.length)) {
      h += '<section class="ask" aria-label="A question for you"><p class="q">' + esc(q.text) + '</p>';
      if (q.answered) h += '<p class="meta">You said: ' + esc(q.answered) + '. Noted.</p>';
      else if (isToday || S.dayIdx === 0) h += '<div class="row">' + (Array.isArray(q.options) ? q.options : []).map(o => '<button class="btn small" type="button" data-act="answer" data-id="' + esc(o) + '">' + esc(o) + '</button>').join('') + '</div>';
      h += '</section>';
    }
    if (oa.length) {
      h += '<section class="sec" aria-labelledby="qH"><h2 class="h" id="qH">A question for you</h2>' + askCard(oa[0]) +
        (oa.length > 1 ? '<div class="row"><button class="link" type="button" data-act="nav" data-id="checkin">' + (oa.length - 1) + ' more in Check in</button></div>' : '') + '</section>';
    }
    paint(top, h);

    /* agents */
    const cutoff = addDays(todayYMD(), -8);
    const feeds = S.feeds.filter(f => f.sentence && (!validYMD(f.date) || f.date >= cutoff)).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    paint($('todayFeeds'), answersBlock() + (feeds.length ? '<section class="sec" aria-labelledby="fH"><h2 class="h" id="fH">From your agents</h2><div>' + feeds.map(f =>
      '<div class="feed"><div class="fname">' + esc(f.name || f.agent || 'Agent') + '<span>' + esc(ago(f.at)) + '</span></div><p>' + esc(f.sentence) + '</p>' +
      (feedLines(f.detail).length ? '<ul>' + feedLines(f.detail).slice(0, 6).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
      (f.where ? '<p class="fwhere">' + esc(f.where) + '</p>' : '') + '</div>').join('') + '</div></section>' : ''));

    /* coming up */
    const cu = (Array.isArray(d.comingUp) ? d.comingUp : []).filter(c => validYMD(c.date) && dayDiff(c.date, todayYMD()) >= 0);
    const near = cu.filter(c => dayDiff(c.date, todayYMD()) <= 7);
    const shown = S.allComing || near.length < 3 ? cu : near;
    paint($('todayComing'), cu.length ? '<section class="sec" aria-labelledby="cH"><h2 class="h" id="cH">Coming up</h2><div>' + shown.map(c => {
      const n = dayDiff(c.date, todayYMD());
      const leaf = c.date.slice(0, 7) === todayYMD().slice(0, 7) ? fDow.format(asDate(c.date)) : fMon.format(asDate(c.date));   // a calendar leaf: the weekday, or the month once it isn't this one
      return '<div class="crow' + (n <= 2 ? ' soon' : '') + '"><div class="cdate" title="' + esc(fLong.format(asDate(c.date))) + '"><span class="cleaf"><b>' + esc(leaf) + '</b><i>' + Number(c.date.slice(8)) + '</i></span><small>' + esc(inDays(c.date)) + '</small></div><div><div class="ctitle">' + esc(c.title) + '</div>' + (c.note ? '<div class="cnote">' + esc(c.note) + '</div>' : '') + '</div>' + dot(c.area) + '</div>';
    }).join('') + '</div>' + (cu.length > shown.length ? '<div class="row"><button class="link" type="button" data-act="morecoming">Show ' + (cu.length - shown.length) + ' more, through ' + esc(fShort.format(asDate(cu[cu.length - 1].date))) + '</button></div>' : (S.allComing && cu.length > near.length && near.length >= 3 ? '<div class="row"><button class="link" type="button" data-act="morecoming">Show the next week only</button></div>' : '')) + '</section>' : '');

    renderCaps();

    /* wins */
    const weekAgo = Date.now() - 7 * 86400000;
    const landed = loopList().filter(L => L.status === 'done' && Date.parse(L.doneAt || '') > weekAgo).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
    const wins = (Array.isArray(d.wins) ? d.wins : []);
    paint($('todayWins'), (wins.length || landed.length) ? '<section class="sec" aria-labelledby="wH"><h2 class="h" id="wH">Landed lately</h2><ul class="wins">' +
      landed.map(L => '<li>' + esc(L.title) + ' <span class="meta">' + esc(ago(L.doneAt)) + '</span></li>').join('') + wins.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul></section>' : '');

    const src = d.sources || {};
    const st = S.status || {};
    paint($('todayFoot'), '<p class="meta">' + (Array.isArray(src.reached) && src.reached.length ? 'Read for this edition: ' + esc(src.reached.join(', ')) + '. ' : '') +
      (Array.isArray(src.missed) && src.missed.length ? 'Couldn\'t reach: ' + esc(src.missed.join(', ')) + '. ' : '') + esc(st.next || 'Next edition: tomorrow, before 9:00 AM.') +
      (window.LandingApp && window.LandingApp.status().waiting ? ' ' + window.LandingApp.status().waiting + (window.LandingApp.status().waiting === 1 ? ' tap is' : ' taps are') + ' waiting to go out.' : '') + '</p>');
  }

  function renderCaps() {
    paint($('capList'), S.inbox.filter(x => x.kind === 'capture' && !ADD_REF.test(String(x.ref || ''))).sort((a, b) => String(b.at).localeCompare(String(a.at))).map(x =>
      '<li><span>' + esc(x.text) + '</span><button type="button" data-act="uncap" data-id="' + esc(x.id) + '">Remove</button></li>').join(''));
  }

  function loopRow(L) {
    const open = !!S.openLoops[L.id];
    const bits = [];
    if (validYMD(L.due) && L.status !== 'done') { const n = dayDiff(L.due, todayYMD()); bits.push('<span class="due' + (n <= 3 ? ' soon' : '') + '">' + esc(dueText(L.due)) + '</span>'); }
    if (L.kind === 'reminder') { if (timeText(L.time)) bits.push(esc(timeText(L.time))); if (L.repeat) bits.push(esc(repeatText(L.repeat).toLowerCase())); }
    if (L.minutes) bits.push('about ' + esc(L.minutes) + ' min');
    bits.push(esc(areaOf(L.area).name));
    if (L.source) bits.push(esc(L.source));
    const st = loopSteps(L);
    if (st.length && L.status !== 'done') bits.push(st.filter(x => L.stepTicks && L.stepTicks[x.id]).length + ' of ' + st.length + ' steps');
    const hs = hand(L) ? String(hand(L).status || '') : '';
    if (hs === 'asked') bits.push('with Claude'); else if (handBack(L)) bits.push('<b>back from Claude</b>');
    const tell = !!S.db && canTellLoop(L) && hs !== 'asked' && !handBack(L);
    return '<div class="loop' + (L.status === 'done' ? ' done' : '') + '"><div class="loop-top">' + dot(L.area) +
      '<button class="loop-title" type="button" data-act="toggle" data-id="' + esc(L.id) + '" aria-expanded="' + open + '">' + esc(L.title) + '</button>' +
      (tell ? '<button class="loop-edit" type="button" data-act="tellrow" data-id="' + esc(L.id) + '" aria-label="' + esc('Edit and send to Claude: ' + L.title) + '">Edit</button>' : '') + '</div>' +
      '<div class="loop-body"><p class="loop-meta">' + bits.join(' · ') + '</p>' +
      (open || L.status === 'unsure' ? (L.why ? '<p class="why">' + esc(L.why) + '</p>' : '') + (L.firstStep && L.status !== 'done' ? '<p class="fs"><b>First step</b>' + esc(L.firstStep) + '</p>' : '') : '') +
      (open && L.status !== 'done' ? stepsBlock(L, true) : '') +
      (open || L.status === 'unsure' || L.status === 'done' ? loopActions(L) + helpBlock(L.id) : '') +
      (open || hs === 'asked' || handBack(L) ? handBlock(L, !!S.db) : S.db && offersHand(L) ? '<div class="row">' + handButton(L) + '</div>' : '') +
      (open && L.status === 'open' ? blockerRow(L) : '') + '</div></div>';
  }

  /* the part of life the ring belongs to: the first one called Health (or with health in its id) */
  const isHealthArea = a => { const first = S.areas.find(x => /health/i.test(String(x.name || '')) || /health/i.test(String(x.id || ''))); return !!first && first === a; };
  function renderLife() {
    const d = latest(); const st = (d && d.areas) || {};
    const el = $('view-life');
    if (!S.areas.length) { paint(el, stateNotice() || '<p class="skeleton">Reaching your notes…</p>'); return; }
    paint(el, stateNotice() + '<p class="meta">Every part of life gets a buoy. The light under it is this morning\'s read.</p>' + S.areas.map(a => {
      const s = st[a.id] || {}; const k = stKey(s.status);
      const mine = loopList().filter(L => L.area === a.id && (L.status === 'open' || L.status === 'unsure' || L.status === 'waiting')).sort(byDue);
      const open = !!S.openAreas[a.id];
      const links = (Array.isArray(a.links) ? a.links : []).filter(l => safeUrl(l.url));
      return '<article class="area" id="area-' + esc(a.id) + '"><div class="area-top">' + buoy(a.buoy && a.buoy[0], a.buoy && a.buoy[1], 22) + '<h3>' + esc(a.name) + '</h3><span class="pill ' + k + '">' + STATUS[k] + '</span></div>' +
        (s.line ? '<p class="line">' + esc(s.line) + '</p>' : (a.about ? '<p class="line">' + esc(a.about) + '</p>' : '')) +
        (s.next ? '<p class="next"><b>Next</b>' + esc(s.next) + '</p>' : '') +
        (links.length ? '<div class="links">' + links.map(l => '<a href="' + esc(safeUrl(l.url)) + '" target="_blank" rel="noopener">' + esc(l.label) + ' ↗</a>').join('') + '</div>' : '') +
        (isHealthArea(a) ? ringMini() : '') +
        (mine.length ? '<div class="row"><button class="link" type="button" data-act="openarea" data-id="' + esc(a.id) + '" aria-expanded="' + open + '">' + (open ? 'Hide' : 'Show') + ' ' + mine.length + ' open loop' + (mine.length === 1 ? '' : 's') + '</button></div>' : '') +
        (open && mine.length ? '<div class="area-loops group">' + mine.map(loopRow).join('') + '</div>' : '') + '</article>';
    }).join(''));
  }

  function renderLoops() {
    const el = $('view-loops');
    if (!S.gotLoops) { paint(el, stateNotice() || '<p class="skeleton">Reaching your notes…</p>'); return; }
    const all = loopList();
    const unsure = all.filter(L => L.status === 'unsure').sort(byDue);
    const open = all.filter(L => L.status === 'open').sort(byDue);
    const waiting = all.filter(L => L.status === 'waiting').sort(byDue);
    const cut = Date.now() - 14 * 86400000;
    const done = all.filter(L => L.status === 'done' && Date.parse(L.doneAt || '') > cut).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
    const soon = open.filter(L => validYMD(L.due) && dayDiff(L.due, todayYMD()) <= 7);
    const later = open.filter(L => validYMD(L.due) && dayDiff(L.due, todayYMD()) > 7);
    const undated = open.filter(L => !validYMD(L.due)).sort((a, b) => (b.weight || 0) - (a.weight || 0));
    const sec = (title, list, hint) => list.length ? '<section class="sec"><h2 class="h">' + title + ' · ' + list.length + '</h2>' + (hint ? '<p class="meta">' + hint + '</p>' : '') + '<div class="group">' + list.map(loopRow).join('') + '</div></section>' : '';
    paint(el, stateNotice() +
      '<p class="meta">Everything you\'re carrying, in one list. Tap a title for the why and the first step.</p>' +
      sec('Needs a yes or no', unsure, 'These came from older notes and recordings, so they may already be done. One tap each clears the fog.') +
      sec('This week', soon) + sec('Later, with a date', later) + sec('No date', undated) + sec('Waiting on someone else', waiting) +
      '<section class="sec"><h2 class="h">Add something you\'re carrying</h2><div class="add"><label for="newTitle" hidden>What is it</label><input id="newTitle" type="text" placeholder="What is it?" maxlength="140">' +
      '<label for="newArea" hidden>Part of life</label><select id="newArea">' + S.areas.map(a => '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>').join('') + '</select>' +
      '<button class="btn primary" type="button" data-act="addloop">Add</button></div></section>' +
      sec('Landed in the last two weeks', done));
  }

  const safeAppUrl = u => (/^https:\/\/[a-z0-9.-]+\.github\.io\/[A-Za-z0-9._\/-]*$/.test(String(u || '')) ? String(u) : '');
  /* The newest edition here isn't today's. Before 9 in the morning, yesterday's is simply early; after 9, or when the
     newest is older than yesterday's, the morning run has missed, so say so plainly. In the app, Check now looks again. */
  function behindNotice(d) {
    const app = !!window.LandingApp, wd = esc(fWeekday.format(asDate(d.date)));
    const again = app ? '<div class="row"><button class="btn small" type="button" data-act="appsync">Check now</button></div>' : '';
    if (clockNow() < 9 && d.date >= addDays(todayYMD(), -1)) return '<div class="notice"><p>This is ' + wd + '\'s edition. Today\'s comes before 9 in the morning.</p>' + again + '</div>';
    return '<div class="notice bad"><p><b>Today\'s edition hasn\'t ' + (app ? 'reached this phone' : 'been written') + ' yet.</b> This is ' + esc(d.long || fLong.format(asDate(d.date))) + '\'s. ' +
      'The morning run should have ' + (app ? 'sent it' : 'finished') + ' by 9. If it was missed, the 1:10 PM run ' + (app ? 'sends' : 'writes') + ' it.</p>' + again + '</div>';
  }
  /* When copying isn't allowed where the page is running, show the link so it can be copied by hand. */
  function linkField(link) { return S.showLink ? '<div class="linkbox"><input type="text" class="link-out" readonly value="' + esc(link) + '" aria-label="The link"></div><p class="meta">Press and hold the link, choose Select all, then Copy.</p>' : ''; }
  function copyLink(link) {
    const shown = () => { S.showLink = true; schedule(); toast('Couldn\'t copy from here. The link is shown below instead.'); };
    if (!link) return;
    if (!navigator.clipboard || !navigator.clipboard.writeText) { shown(); return; }
    navigator.clipboard.writeText(link).then(() => toast('Copied. Paste it into the box in the other browser.')).catch(shown);
  }
  /* On an Android phone, in a browser other than Chrome: one tap hands the link to Chrome. */
  function chromeHop(A, cls) {
    const w = A.where ? A.where() : {}; const link = A.chromeLink ? A.chromeLink() : '';
    return (w.android && w.browser && w.browser !== 'Chrome' && link) ? '<a class="' + cls + '" href="' + esc(link) + '">Open in Chrome</a>' : '';
  }
  function hopNotice() {
    const A = window.LandingApp; if (!A || !A.where || !A.status().linked) return '';
    const w = A.where(); if (!w.android || !w.browser || w.browser === 'Chrome' || w.installed) return '';
    let stay = false; try { stay = localStorage.getItem('tl.stay') === '1'; } catch (e) { /* no storage */ }
    if (stay) return '';
    return '<div class="notice"><p><b>This opened in ' + esc(w.browser) + '.</b> Rather have the app in Chrome?</p>' +
      '<div class="row">' + chromeHop(A, 'btn small primary') + '<button class="btn small quiet" type="button" data-act="appstay">Stay in ' + esc(w.browser) + '</button></div>' +
      '<p class="meta">If that button does nothing, go to Horizon here and tap Copy the link, then paste it into the app in Chrome.</p></div>';
  }

  /* December 2026: the phone's taps move to a private address, made from the key. The site's half-hourly copy keeps
     taps past the relay's 12 hours, so it needs that address too, as a locked GitHub secret named TAP_ADDRESS, and only
     the owner can add one. So the app shows how, once, until the site's copy shows it has the address. */
  function appBlock() {
    const A = window.LandingApp;
    if (A) {
      const st = A.status();
      const when = Date.parse(st.baseAt || '') ? fDayTime.format(new Date(st.baseAt)) : '';
      return '<section class="sec" aria-labelledby="apH"><h2 class="h" id="apH">This device</h2><div class="card">' +
        '<p>' + (st.linked ? 'Linked. ' + (when ? 'The newest edition here arrived ' + esc(when) + '.' : 'No edition has arrived yet. The next one comes before 9 in the morning.') : 'Not linked yet.') +
        (st.waiting ? ' ' + st.waiting + ' tap' + (st.waiting === 1 ? ' is' : 's are') + ' waiting to go out. They\'re saved here' + (st.err ? '.' : ' and will send by themselves.') : st.linked ? ' Everything you\'ve tapped has been sent.' : '') + '</p>' +
        (st.err ? '<p class="notice bad">' + esc(st.err) + '</p>' : '') +
        '<p class="meta">Your taps are saved on this device first, then sent sealed. The page in Claude catches up each morning.</p>' +
        '<div class="row"><button class="btn small" type="button" data-act="appsync">Check for updates</button>' +
        (st.linked ? '<button class="btn small quiet" type="button" data-act="appunlink">' + (S.unlinkArm ? 'Tap again to unlink' : 'Unlink this device') + '</button>' : '') + '</div>' +
        (st.linked && A.joinLink ? '<p class="meta">Want this in a different browser on this phone?</p><div class="row">' + chromeHop(A, 'btn small') +
          '<button class="btn small" type="button" data-act="appcopy">Copy the link</button></div>' + linkField(A.joinLink()) : '') +
        '</div></section>';
    }
    const app = S.appInfo || {}; const url = safeAppUrl(app.url);
    if (!url || !/^[A-Za-z0-9_-]{43}$/.test(String(app.key || ''))) return '';
    return '<section class="sec" aria-labelledby="apH"><h2 class="h" id="apH">The phone app</h2><div class="card">' +
      '<p>The same page as its own app: its own icon, no address bar, and it opens with no signal.</p>' +
      '<ol class="howto"><li>On your phone, tap the button below.</li><li>In the browser\'s menu, choose Add to Home screen (or Install app).</li><li>Open it from the new icon.</li></ol>' +
      '<div class="row"><a class="btn primary" href="' + esc(url + '#join=' + app.key) + '" target="_blank" rel="noopener">Open the phone app</a>' +
      '<button class="btn small" type="button" data-act="copylink">Copy the link</button></div>' + linkField(url + '#join=' + app.key) +
      '<p class="meta">The button opens in your phone\'s default browser. If that isn\'t the one you want the app in, tap Copy the link, open the app in the browser you do want, and paste it into the box there.</p>' +
      '<p class="meta">The app and this page trade notes once a day, with the morning edition: what you tap in one shows in the other the next morning.</p>' +
      '<p class="meta">That button carries this page\'s key. Only use it on your own devices, and don\'t forward the link it opens.</p></div></section>';
  }

  function renderHorizon() {
    const el = $('view-horizon');
    if (!S.stars.length) { paint(el, (stateNotice() || '<p class="skeleton">Reaching your notes…</p>') + (window.LandingApp ? appBlock() : '')); return; }
    paint(el, stateNotice() + '<p class="meta">Where all of this is headed. The daily list serves these, not the other way around.</p><div>' + S.stars.map(s => {
      const a = areaOf(s.area); const m = s.measure;
      const pct = m && Number(m.of) > 0 ? Math.max(0, Math.min(100, (Number(m.value) / Number(m.of)) * 100)) : null;
      return '<article class="star"><div class="star-top">' + buoy(a.buoy && a.buoy[0], a.buoy && a.buoy[1], 20) + '<h3>' + esc(s.title) + '</h3></div>' +
        (s.why ? '<p class="why">' + esc(s.why) + '</p>' : '') +
        '<dl>' + (s.now ? '<dt>Now</dt><dd>' + esc(s.now) + '</dd>' : '') + (s.next ? '<dt>Next</dt><dd>' + esc(s.next) + '</dd>' : '') + '</dl>' +
        (pct != null ? '<div class="bar" role="img" aria-label="' + esc(m.label + ': ' + m.value + ' of ' + m.of + ' ' + (m.unit || '')) + '"><i style="width:' + pct.toFixed(1) + '%"></i></div><p class="bar-lab">' + esc(m.label) + ': ' + esc(m.value) + ' of ' + esc(m.of) + ' ' + esc(m.unit || '') + '</p>' : '') + '</article>';
    }).join('') + '</div>' +
      appBlock() +
      '<section class="sec how"><h2 class="h">How this page works</h2><div>' +
      '<p>Each morning a new edition is written from your notes, your calendar, your personal mail, your recordings, your money and piano pages, and your agents\' headlines. It starts a little after 8 and is ready before 9. It picks one thing you\'ve been putting off and makes the first step small. A second, shorter pass runs after lunch, about 1:15. In between, the top of Today follows the clock. In the evening it asks how the day went and what tomorrow should start with, and names a bedtime from your ring.</p>' +
      '<p>Every tap here is saved right away and read at the next pass: I did it, Not today, Let it go, the steps and lists you tick, and anything you type or say under Tell The Landing. Nothing here sends email or contacts anyone. Your mail is only read: who wrote, and about what. Nothing in it is opened, moved, answered or deleted.</p>' +
      '<p>Every section ends with Note to Claude. Write whatever crossed your mind while reading it: a question, a correction, an idea. The next pass reads it, acts on it where it can, and answers under that section and at the top of Today.</p>' +
      '<p>Hand it to Claude does what it says. The next pass does the part Claude can do alone (research, a draft, a comparison, a call sheet) and brings it back here for you to read. Drafts only: nothing gets sent, bought or signed. The button is on every task you open, and right on the list where Claude has offered to help.</p>' +
      '<p>Edit and send to Claude is on every task, and Edit is on each line of today\'s list. Type what should change, or what you meant. The next pass rewrites the task to match and tells you what it changed.</p>' +
      '<p>One habit at a time lives under Check in, with its one question near the top of Today. You choose it and tie it to something already in your day; the page asks once a day whether it happened; a day with no answer is only a blank. When it runs by itself you call it built, it joins your daily rhythm, and the next one starts.</p>' +
      '<p>Check in is where the page learns you: a few one-tap questions at a time, each saying why it asks. Your answers change what the next editions pick, when they suggest it and how they word it. What the page has taken from you is listed there too, and you can correct any line.</p>' +
      '<p>Add to The Landing, at the top of Check in, is where you make new things yourself: a reminder for the day you pick (on its day it sits at the top of Today), a one-tap check-in of your own, a habit to start now or save for later, or anything else in your own words. Each one shows on the page right away, and the next pass files it where it belongs.</p>' +
      '<p>Only you can open this page.</p></div></section>');
  }

  /* ---------- Social: one person a day ----------
     Josh asked on December 23, 2026 for "a daily social tab added with checkoffs similar to the one thing". So the tab
     has one person for today, in a card that works like the one thing: why now, the first two minutes, words to start
     from, I did it, Not today. Under it are two more to tick if it's easy, tasks that are about someone, the week in
     dots, and everyone on the list. Skipping costs nothing: no misses are counted, and someone set down for the day stays
     away for three days. Nothing here sends anything: Josh changes the words and does the sending.

     The list is meta/social, sealed like the rest of the notes. No name is ever written in this file.
       circles [{ id, name, day }]        day (0 is Sunday): Josh sees them that day anyway, so they come first then
       people { <id>: { name, first, circle, order, how text|email|call|person, every (days), about, words [...] to write,
         asks [...] to ask aloud, birthday 'MM-DD', last (when they were last in touch), rest (left alone until), off,
         note and noteOn (what to remember, and since when), on (when the line last changed) } }
       after [...]                        small good things for afterwards
       plan { date, id, why, firstStep, script, after, steps [{ id, text }] }   today's person in Claude's own words, when
         the morning run wrote one; without it the page picks and words the card by itself
     The phone may not write that document, so every tap goes into the day's check-in, checkins/<date>, as plain fields:
       so_<id> done|later   sop who the day settled on   sos_<id> steps ticked   son_<id> what to remember
       soe_<id> how often   soh_<id> how   sor_<id> rest until   sox_<id> off the list   soa_<id> someone Josh added
     soPeople() lays those over the list. The phone keeps two weeks of check-ins, so the page inside Claude moves finished
     days into the list by itself (soFold). Doing that twice changes nothing. */
  const SO_EVERY = [[7, 'Every week', 'in about a week'], [14, 'Every two weeks', 'in about two weeks'], [30, 'Every month', 'in about a month'],
    [60, 'Every two months', 'in about two months'], [90, 'Each season', 'next season']];
  const SO_HOW = [['text', 'Text'], ['email', 'Email'], ['call', 'Call'], ['person', 'In person']];
  const SO_CIRCLES = [{ id: 'family', name: 'Family' }, { id: 'friends', name: 'Friends' }, { id: 'others', name: 'Everyone else' }];
  const SO_FIELD = { e: 'every', h: 'how', r: 'rest', x: 'off' };
  const SO_DUE = 0.75;   // how far along their own rhythm someone is before they come up (1 is right on time)
  const SO_BACK = 3;     // days someone stays away after Not today
  /* The first two minutes, and words for someone who has none of their own on the list. {f} is the first name. */
  const SO_START = { text: 'Open your messages and find {f}. Two lines is plenty.', email: 'Start an email to {f}. Three lines is plenty.',
    call: 'Find {f} in your contacts and tap call. A voicemail counts.', person: 'When you see {f}, ask one real question and wait for the answer.' };
  const SO_WRITE = ['Hi {f}! You crossed my mind today. How are you doing?', 'Hey {f}! What has been good this week?', 'Hi {f}! It has been a while. I would love to hear what is new with you.'];
  const SO_ASK = ['What has been the best part of your week?', 'What are you looking forward to?', 'What is keeping you busy these days?'];
  const fMD = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const soFirst = p => String(p.first || String(p.name || '').split(' ')[0]);
  /* Side by side with others someone goes by the first name, or the whole one when somebody else has the same. */
  const soShort = (p, P) => (Object.keys(P).some(id => id !== p.id && soFirst(P[id]) === soFirst(p)) ? String(p.name) : soFirst(p));
  const soFill = (s, p) => String(s).replace(/\{f\}/g, () => soFirst(p));
  const soCircles = () => { const c = S.social && Array.isArray(S.social.circles) ? S.social.circles.filter(x => x && x.id && x.name) : []; return c.length ? c : SO_CIRCLES; };
  const soCircleOf = p => { const c = soCircles(); return c.find(x => x.id === p.circle) || c[c.length - 1]; };
  const soSort = (a, b) => (Number(a.order) || 999) - (Number(b.order) || 999) || String(a.name).localeCompare(String(b.name));
  const soSaid = id => String(checkin()['so_' + id] || '');
  const soRhythm = p => { const r = SO_EVERY.find(x => x[0] === Number(p.every)); return r ? r[1].toLowerCase() : 'every ' + (Number(p.every) || 30) + ' days'; };

  /* Everyone on the list, with every tap since laid on top, oldest first. With a date: only what was tapped before it. */
  function soPeople(before) {
    const src = (S.social && S.social.people) || {}, days = Object.assign({}, S.soDays, S.checkins), P = {};
    Object.keys(src).forEach(id => { if (src[id] && src[id].name) P[id] = Object.assign({}, src[id], { id: id }); });
    const each = fn => Object.keys(days).sort().forEach(d => {
      if (before && d >= before) return;
      Object.keys(days[d]).forEach(k => { const m = /^so([a-z]?)_(.+)$/.exec(k); if (m) fn(d, m[1], m[2], days[d][k]); });
    });
    each((d, f, id, v) => {
      if (f !== 'a' || P[id]) return;
      try { const a = JSON.parse(v); if (a && a.n) P[id] = { id: id, name: String(a.n), circle: a.c, every: a.e, how: a.h, on: d }; } catch (e) { /* added, then taken back */ }
    });
    each((d, f, id, v) => {
      const p = P[id]; if (!p) return;
      if (!f) { if (v === 'later') p.passed = d; else if (v === 'done' && !(p.last >= d)) p.last = d; }
      else if (f === 'n') { if (!(p.noteOn > d)) { p.note = v; p.noteOn = d; } }
      else if (SO_FIELD[f] && !(p.on > d)) { p[SO_FIELD[f]] = v; p.on = d; }
    });
    return P;
  }
  /* Days until their birthday, from three days ago (-3) to two weeks ahead (14); null outside that. */
  function soBday(p, t) {
    if (!/^\d{2}-\d{2}$/.test(String(p.birthday || ''))) return null;
    for (let n = -3; n <= 14; n++) {
      const d = addDays(t, n).slice(5);
      if (d === p.birthday || (p.birthday === '02-29' && d === '02-28' && addDays(t, n + 1).slice(5) === '03-01')) return n;
    }
    return null;
  }
  /* Where someone stands on a day: how long it has been (null when nobody knows), whether it is their birthday or it went
     by in the last three days without a word, whether they will be seen that day anyway, and how soon they should come up. */
  function soStand(p, t) {
    const since = validYMD(p.last) ? Math.max(0, dayDiff(t, p.last)) : null, b = soBday(p, t);
    const bday = b != null && b <= 0 && (since == null || since > -b) ? -b : null;
    const met = soCircleOf(p).day === asDate(t).getUTCDay();
    const far = since == null ? 1 : Math.min(2, since / Math.max(1, Number(p.every) || 30));
    return { p: p, since: since, bday: bday, met: met, score: bday != null ? 100 - bday : far + (met && far >= 0.5 ? 1 : 0) };
  }
  /* Today's person and the next few in line. The order comes from what was tapped up to yesterday, so nothing moves while
     things are being ticked, and the first tap of the day settles who today's person is (sop), whatever a later edition brings. */
  function soToday() {
    const t = todayYMD(), was = soPeople(t), all = soPeople(), plan = S.social && S.social.plan;
    const here = id => !!all[id] && !all[id].off && !(all[id].rest > t);
    const order = Object.keys(was).filter(id => here(id)).map(id => soStand(was[id], t))
      .filter(x => x.bday === 0 || !validYMD(x.p.passed) || dayDiff(t, x.p.passed) >= SO_BACK)
      .sort((a, b) => b.score - a.score || soSort(a.p, b.p));
    const planned = plan && plan.date === t ? order.find(x => x.p.id === plan.id) : null;
    const due = (planned ? [planned] : []).concat(order.filter(x => x !== planned && x.score >= SO_DUE));
    const kept = String(checkin().sop || '');
    const x = here(kept) ? order.find(y => y.p.id === kept) || soStand(was[kept] || all[kept], t) : due[0] || null;
    const round = due.slice(0, 6).filter(y => y === x || !soSaid(y.p.id));
    return { t: t, all: all, here: here, x: x, p: x ? all[x.p.id] : null, plan: planned && x === planned ? plan : null, round: round, at: round.indexOf(x),
      more: due.filter(y => y !== x && soSaid(y.p.id) !== 'later').slice(0, 2) };
  }
  /* The small 1 on the tab: today's person, until someone has been reached or it was Not today. */
  function soWaits() {
    if (!S.gotSocial || !S.gotSoDays) return false;
    const T = soToday();
    return !!T.x && soSaid(T.x.p.id) !== 'later' && !Object.keys(T.all).some(id => T.all[id].last === T.t);
  }
  const soSpan = n => (n < 14 ? n + ' day' + (n === 1 ? '' : 's') : n < 60 ? 'about ' + Math.round(n / 7) + ' weeks' : 'about ' + Math.round(n / 30) + ' months');
  function soWhy(x) {
    const f = soFirst(x.p);
    if (x.bday === 0) return 'It’s ' + f + '’s birthday today.';
    if (x.bday) return f + '’s birthday was ' + (x.bday === 1 ? 'yesterday' : fWeekday.format(asDate(addDays(todayYMD(), -x.bday)))) + '. A late one still counts.';
    if (x.met) return 'You may see ' + f + ' today anyway.';
    return x.since == null ? '' : 'It’s been ' + soSpan(x.since) + '.';
  }
  const soHow = (x, p) => (x.met ? 'person' : SO_HOW.some(h => h[0] === p.how) ? p.how : 'text');
  const soAloud = how => how === 'call' || how === 'person';
  /* Words to start from: Claude's for today first, or the birthday's, then the person's own, else the page's few. */
  function soWords(T) {
    const x = T.x, p = T.p, aloud = soAloud(soHow(x, p)), own = (aloud ? p.asks : p.words), f = soFirst(p);
    const first = T.plan && T.plan.script ? [T.plan.script] : x.bday === 0 ? ['Happy birthday, ' + f + '! I hope today is a good one.'] : x.bday ? ['A late happy birthday, ' + f + '! I hope it was a good day.'] : [];
    return first.concat(Array.isArray(own) && own.length ? own : aloud ? SO_ASK : SO_WRITE).map(s => soFill(s, p));
  }
  function soWord(T) {
    const list = soWords(T), fresh = (T.plan && T.plan.script) || T.x.bday != null ? 0 : Math.floor(dayDiff(T.t, '2026-01-05') / 7);
    return list[(fresh + (S.soWord.id === T.p.id ? S.soWord.n : 0)) % list.length];
  }

  const soTick = (p, t) => { const on = p.last === t; return '<button class="tick" type="button" data-act="sotick" data-id="' + esc(p.id) + '" aria-pressed="' + on + '" aria-label="' + esc((on ? 'In touch today: ' : 'Mark in touch today: ') + p.name) + '"></button>'; };
  function soNoteBox(p, pre) {
    const id = esc(p.id), key = pre + p.id;
    if (p.note && S.soNote !== key) return '<p class="meta">To remember: ' + esc(p.note) + ' <button class="link inline" type="button" data-act="sonoteopen" data-id="' + esc(key) + '">Change</button></p>';
    return '<div><label class="meta" for="' + esc(key) + '">Anything to remember for next time?</label><div class="linkbox"><input id="' + esc(key) + '" type="text" maxlength="300" autocomplete="off" value="' + esc(p.note || '') + '" placeholder="The new puppy">' +
      '<button class="btn small" type="button" data-act="sonote" data-id="' + id + '">Save</button></div></div>';
  }
  function soSteps(p, plan) {
    const st = (plan && Array.isArray(plan.steps) ? plan.steps : []).filter(s => s && s.id && s.text).slice(0, 6); if (!st.length) return '';
    const tk = String(checkin()['sos_' + p.id] || '').split(','), n = st.filter(s => tk.indexOf(String(s.id)) >= 0).length;
    return '<div><div class="steps-h">Step by step · ' + n + ' of ' + st.length + '</div><ul class="steps">' + st.map(s => {
      const on = tk.indexOf(String(s.id)) >= 0;
      return '<li class="' + (on ? 'on' : '') + '"><button class="tick" type="button" data-act="sostep" data-id="' + esc(p.id) + '" data-val="' + esc(s.id) + '" aria-pressed="' + on + '" aria-label="' + esc((on ? 'Done: ' : 'Mark done: ') + s.text) + '"></button><span>' + esc(s.text) + '</span></li>';
    }).join('') + '</ul></div>';
  }
  /* Today's person. The class "one" gives it the one thing's shape; its colour is the tab's own. */
  function soCard(T) {
    const card = (kind, icon, hue, eyebrow, title) => '<section class="one so' + kind + '" aria-label="Today’s person"><div class="eyebrow">' + tile(icon, hue) + eyebrow + '</div><h2>' + esc(title) + '</h2>';
    if (!T.x) return card(' set', 'people', 'teal', 'Today', 'Nobody is waiting on you') + '<p class="why">You’ve been in touch with everyone lately. If someone comes to mind, their box is below.</p></section>';
    const x = T.x, p = T.p, id = esc(p.id), f = esc(soFirst(p)), plan = T.plan, how = soHow(x, p), aloud = soAloud(how);
    const L = openLoops().find(l => l.person === p.id);
    const swap = T.round.some(y => y !== x) ? '<button class="link" type="button" data-act="soswap">' + (T.at > 0 && T.at === T.round.length - 1 ? 'Back to the first one' : 'Show me someone else') + '</button>' : '';
    if (p.last === T.t) {
      const next = (SO_EVERY.find(r => r[0] === Number(p.every)) || [])[2] || 'in about ' + (Number(p.every) || 30) + ' days';
      return card(' landed', 'check', 'green', 'In touch today', p.name) + '<p class="why">That counts. ' + f + ' comes back around ' + next + '.</p>' +
        (L ? '<div class="soft">Also on your list: ' + esc(L.title) + '<div class="row"><button class="btn small" type="button" data-act="done" data-id="' + esc(L.id) + '">That’s done too</button></div></div>' : '') +
        soNoteBox(p, 'soK-') + (soSaid(p.id) === 'done' ? '<div class="row"><button class="link" type="button" data-act="soundo" data-id="' + id + '">Undo</button></div>' : '') + '</section>';
    }
    if (soSaid(p.id) === 'later') {
      return card(' set', 'pause', 'slate', 'Set down for today', p.name) + '<p class="why">Fine. ' + f + ' comes back around in a few days.</p>' +
        '<div class="row"><button class="link" type="button" data-act="soundo" data-id="' + id + '">Pick it back up</button>' + swap + '</div></section>';
    }
    const other = Object.keys(T.all).filter(k => T.all[k].last === T.t).map(k => soShort(T.all[k], T.all))[0];
    const why = plan && plan.why ? String(plan.why) : [soWhy(x), p.about].filter(Boolean).join(' ');
    const after = (plan && plan.after) || (S.social && Array.isArray(S.social.after) && S.social.after.length ? S.social.after[Math.abs(dayDiff(T.t, '2026-01-05')) % S.social.after.length] : '');
    const share = !!(window.LandingApp && navigator.share);
    return card('', 'people', 'teal', T.at > 0 ? 'Someone else · ' + (T.at + 1) + ' of ' + T.round.length : 'Today’s person', p.name) +
      (why ? '<p class="why">' + esc(why) + '</p>' : '') + (p.note ? soNoteBox(p, 'soK-') : '') +
      (L ? '<p class="soft">Already on your list: ' + esc(L.title) + '. One message can cover both.</p>' : '') +
      '<div class="first"><span class="lab">First two minutes</span><p>' + esc(plan && plan.firstStep ? plan.firstStep : soFill(SO_START[how], p)) + '</p></div>' +
      soSteps(p, plan) +
      '<div class="so-say"><span class="lab">' + (aloud ? 'Something to ask' : 'Words to start from') + '</span><p>' + esc(soWord(T)) + '</p>' +
      (aloud ? '' : '<p class="meta">Change anything. You send it yourself.</p>') + '<div class="row">' +
      (aloud ? '' : share ? '<button class="btn small" type="button" data-act="soshare">Start a message</button><button class="link" type="button" data-act="socopy">Copy</button>' : '<button class="btn small" type="button" data-act="socopy">Copy the words</button>') +
      (soWords(T).length > 1 ? '<button class="link" type="button" data-act="sowords">Other words</button>' : '') + '</div></div>' +
      (other ? '<p class="soft">You’ve already been in touch with ' + esc(other) + ' today, so this one is extra.</p>' : checkin().energy === 'low' ? '<p class="soft">Low-energy day. One line counts.</p>' : '') +
      '<div class="row"><button class="btn small primary" type="button" data-act="sodid" data-id="' + id + '">I did it</button><button class="btn small" type="button" data-act="solater" data-id="' + id + '">Not today</button>' + swap + '</div>' + (after ? '<p class="meta">Then: ' + esc(after) + '</p>' : '') +
      '<p class="meta">' + esc([SO_HOW.find(h => h[0] === how)[1], soCircleOf(p).name, soRhythm(p)].join(' · ')) + '</p></section>';
  }
  function soMore(T) {
    if (!T.more.length) return '';
    return '<section class="sec" aria-labelledby="soM"><h2 class="h" id="soM">Also, if it’s easy</h2><ul class="tlist">' + T.more.map(x => {
      const p = T.all[x.p.id], line = p.last === T.t ? 'In touch today.' : soWhy(x) || p.about;
      return '<li class="trow' + (p.last === T.t ? ' on' : '') + '">' + soTick(p, T.t) + '<div class="tmain"><button class="ttitle so-go" type="button" data-act="sopick" data-id="' + esc(p.id) + '" aria-label="' + esc('Show the words for ' + p.name) + '">' + esc(p.name) + '</button>' + (line ? '<div class="tnote">' + esc(line) + '</div>' : '') + '</div></li>';
    }).join('') + '</ul></section>';
  }
  /* Tasks that are about someone: a loop the run gave a person. The same rows as in Loops, so one tap finishes both. */
  function soLoops() {
    const list = openLoops().filter(L => L.person && !isSnoozed(L)).sort(byDue);
    return list.length ? '<section class="sec" aria-labelledby="soL"><h2 class="h" id="soL">Already on your list · ' + list.length + '</h2><p class="meta">Tasks from Loops that are about someone. One tap finishes them in both places.</p><div class="group">' + list.map(loopRow).join('') + '</div></section>' : '';
  }
  /* This week in seven dots. A day without one is only a gap, and nothing counts them. */
  function soWeek(T) {
    const mon = mondayOf(T.t), days = Object.assign({}, S.soDays, S.checkins), ids = Object.keys(T.all).filter(id => !T.all[id].off || T.all[id].last >= mon);
    const seen = [];
    const dots = [0, 1, 2, 3, 4, 5, 6].map(n => {
      const d = addDays(mon, n), met = ids.filter(id => T.all[id].last === d || (days[d] || {})['so_' + id] === 'done'), who = met.map(id => soShort(T.all[id], T.all));
      met.forEach(id => { if (seen.indexOf(id) < 0) seen.push(id); });
      return '<span class="so-d' + (d === T.t ? ' tod' : '') + '" role="img" aria-label="' + esc(fWeekday.format(asDate(d)) + ': ' + (who.join(', ') || (d > T.t ? 'still to come' : 'nobody marked'))) + '"><b>' + fDow.format(asDate(d)).slice(0, 1) + '</b><i class="' + (who.length ? 'on' : d > T.t ? 'na' : '') + '"></i></span>';
    }).join('');
    const names = seen.map(id => soShort(T.all[id], T.all));
    const and = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
    const soon = ids.map(id => ({ p: T.all[id], n: soBday(T.all[id], T.t) })).filter(b => T.here(b.p.id) && b.n > 0).sort((a, b) => a.n - b.n);
    return '<section class="sec" aria-labelledby="soW"><h2 class="h" id="soW">This week' + (names.length ? ' · ' + names.length : '') + '</h2><div class="so-week">' + dots + '</div>' +
      '<p>' + (names.length ? 'You’ve been in touch with ' + esc(and) + '.' : 'Nobody marked yet this week. One is plenty.') + '</p>' +
      soon.slice(0, 3).map(b => '<p class="meta">' + esc(soShort(b.p, T.all)) + '’s birthday is ' + (b.n === 1 ? 'tomorrow' : 'on ' + esc(fLong.format(asDate(addDays(T.t, b.n))))) + '.</p>').join('') + '</section>';
  }
  function soRow(p, t) {
    const open = S.soWho === p.id, n = validYMD(p.last) ? dayDiff(t, p.last) : null;
    const last = n == null ? 'Not marked yet' : n <= 0 ? 'In touch today' : n === 1 ? 'Yesterday' : n < 7 ? fWeekday.format(asDate(p.last)) : fMD.format(asDate(p.last));
    const seg = (label, list, act, cur) => '<div class="seg"><span class="meta">' + label + '</span><div class="chips">' + list.map(o =>
      '<button class="chip" type="button" data-act="' + act + '" data-id="' + esc(p.id) + '" data-val="' + o[0] + '" aria-pressed="' + (String(cur) === String(o[0])) + '">' + o[1] + '</button>').join('') + '</div></div>';
    return '<div class="so-p">' + soTick(p, t) + '<button class="so-n" type="button" data-act="soperson" data-id="' + esc(p.id) + '" aria-expanded="' + open + '"><b>' + esc(p.name) + '</b><span class="meta">' + esc(last + ' · ' + soRhythm(p)) + '</span></button></div>' +
      (open ? '<div class="so-b">' + (p.about ? '<p>' + esc(p.about) + '</p>' : '') + '<div class="row"><button class="btn small" type="button" data-act="sopick" data-id="' + esc(p.id) + '">Reach out today</button></div>' + soNoteBox(p, 'soP-') +
        seg('How often?', SO_EVERY, 'soevery', p.every) + seg('How?', SO_HOW, 'sohow', p.how) +
        '<div class="row"><button class="link" type="button" data-act="sorest" data-id="' + esc(p.id) + '">Rest for a month</button><button class="link" type="button" data-act="sooff" data-id="' + esc(p.id) + '">Take off the list</button></div></div>' : '');
  }
  /* Everyone, folded by circle, so the list is there to look something up and never a wall of names. */
  function soList(T) {
    const people = Object.keys(T.all).map(id => T.all[id]).sort(soSort), here = people.filter(p => T.here(p.id)), away = people.filter(p => !T.here(p.id));
    const fold = (id, name, list, rows) => {
      if (!list.length) return ''; const open = !!S.soOpen[id];
      return '<div class="so-c"><button class="so-h" type="button" data-act="soopen" data-id="' + esc(id) + '" aria-expanded="' + open + '"><b>' + esc(name) + '</b><span class="hn">' + list.length + '</span><span class="meta">' + esc(list.map(p => soShort(p, T.all)).join(', ')) + '</span></button>' + (open ? rows(list) : '') + '</div>';
    };
    return '<section class="sec" aria-labelledby="soP"><h2 class="h" id="soP">Your people' + (here.length ? ' · ' + here.length : '') + '</h2><div>' +
      soCircles().map(c => fold(c.id, c.name, here.filter(p => soCircleOf(p) === c), list => list.map(p => soRow(p, T.t)).join(''))).join('') +
      fold('away', 'Not right now', away, list => list.map(p => '<div class="mrow"><span><span class="mt">' + esc(p.name) + '</span> <span class="meta">' + (p.off ? 'Off the list' : 'Resting until ' + esc(fMD.format(asDate(p.rest)))) + '</span></span><button class="link" type="button" data-act="soback" data-id="' + esc(p.id) + '">Bring back</button></div>').join('')) + '</div>' +
      (S.soAdd ? soForm() : '<div class="row"><button class="btn small" type="button" data-act="soaddopen">Add someone</button></div>') +
      (here.length ? '<p class="meta">The page picks by itself: birthdays first, then whoever it has been longest with, for how often you like to be in touch.</p>' : '') + '</section>';
  }
  function soForm() {
    const A = S.soAdd, seg = (label, k, list, cur) => '<div class="seg"><span class="meta">' + label + '</span><div class="chips">' + list.map(o => chip('soaddset', k + ':' + o[0], o[1], String(cur) === String(o[0]))).join('') + '</div></div>';
    return '<div class="card addf"><div><label for="soName">Who?</label><div class="linkbox"><input id="soName" type="text" maxlength="60" autocomplete="off" placeholder="A first name is enough"><button class="btn small primary" type="button" data-act="soadd">Add</button></div></div>' +
      seg('Where do they belong?', 'c', soCircles().map(c => [c.id, c.name]), A.c) + seg('How often?', 'e', SO_EVERY, A.e) + seg('How?', 'h', SO_HOW, A.h) +
      '<div class="row"><button class="link" type="button" data-act="soaddopen">Never mind</button></div></div>';
  }
  function renderSocial() {
    const el = $('view-social'), note = stateNotice();
    if (!S.gotSocial || !S.gotSoDays) { paint(el, note || '<p class="skeleton">Reaching your notes…</p>'); return; }
    const T = soToday();
    if (!Object.keys(T.all).length) {
      paint(el, note + '<section class="sec" aria-labelledby="soP"><h2 class="h" id="soP">Your people</h2><p>' + (window.LandingApp ? 'Your list hasn’t reached this phone yet. It comes with an edition, ' + nextPassText() + '.' : 'Nobody is on the list yet.') + ' You can start it with one name.</p>' +
        (S.soAdd ? soForm() : '<div class="row"><button class="btn small" type="button" data-act="soaddopen">Add someone</button></div>') + '</section>');
      return;
    }
    paint(el, note + soCard(T) + soMore(T) + soLoops() + soWeek(T) + soList(T));
  }

  /* Every tap here is a field in today's check-in, and it also settles who today's person is. */
  function soTap(patch) {
    if (!S.db) return;
    const t = todayYMD(), T = soToday();
    if (!S.checkins[t] && S.soDays[t]) S.checkins[t] = S.soDays[t];
    setCheckin(Object.assign(T.x ? { sop: T.x.p.id } : {}, patch));
  }
  function soMark(id, v) {
    const was = soSaid(id); if (!soPeople()[id] || !S.db) return;
    soTap({ ['so_' + id]: v });
    toast(v === 'later' ? 'Set down for today.' : /count/i.test(String((S.asks['a-wins'] || {}).answer || '')) ? 'Done. That makes ' + soCount() + ' this week.' : 'Done. That counts.', () => soTap({ ['so_' + id]: was }));
  }
  function soCount() {
    const mon = mondayOf(todayYMD()), P = soPeople(), n = Object.keys(P).filter(id => P[id].last >= mon).length;
    return n + (n === 1 ? ' person' : ' people');
  }
  function soCopy(text) {
    const no = () => toast('Couldn’t copy from here. Press and hold the words instead.');
    if (!navigator.clipboard || !navigator.clipboard.writeText) { no(); return; }
    navigator.clipboard.writeText(text).then(() => toast('Copied. Change what you like, then send it yourself.')).catch(no);
  }
  /* Inside Claude only: finished days go into the list, so it still knows once a day's check-in is gone from the phone. A
     day is finished the day after next, when the last of the phone's taps are in. Only what differs is written, each
     person by themselves, so the morning run's own changes to the list stay. */
  let soTimer = 0, soSaved = '';
  function soFoldSoon() { if (window.LandingApp) return; clearTimeout(soTimer); soTimer = setTimeout(soFold, 1500); }
  function soFold() {
    if (window.LandingApp || !S.db || !S.gotSocial || !S.gotSoDays) return;
    const had = (S.social && S.social.people) || {}, now = soPeople(addDays(todayYMD(), -1)), people = {};
    Object.keys(now).forEach(id => {
      const p = now[id], was = had[id] || {}, ch = {};
      (had[id] ? [] : ['name', 'circle']).concat(['every', 'how', 'last', 'rest', 'off', 'note', 'noteOn', 'on']).forEach(k => { if (p[k] !== undefined && p[k] !== was[k]) ch[k] = p[k]; });
      if (Object.keys(ch).length) people[id] = ch;
    });
    const sig = JSON.stringify(people); if (sig === '{}' || sig === soSaved) return;
    soSaved = sig;
    const ref = S.db.doc('meta/social'), doc = { people: people, updatedAt: new Date().toISOString(), by: 'page' };
    wq('meta/social', async () => { if (S.social || (await ref.get()).exists) await ref.update(doc); else await ref.set(doc); }).catch(() => { soSaved = ''; });
  }

  /* ---------- Check in: where the page learns him, one tap at a time ---------- */
  function weekBlock() {
    const items = weekItems(); if (!items.length) return '';
    const tk = (S.week && S.week.ticks) || {}; const n = items.filter(x => tk[x.id]).length;
    return '<section class="sec" aria-labelledby="ciW"><h2 class="h" id="ciW">This week · ' + n + ' of ' + items.length + '</h2><ul class="tlist">' + items.map(x => {
      const on = !!tk[x.id];
      return '<li class="trow' + (on ? ' on' : '') + '"><button class="tick" type="button" data-act="wtick" data-id="' + esc(x.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc((on ? 'Done: ' : 'Mark done: ') + x.label) + '"></button>' +
        '<div class="tmain">' + (x.when ? '<div class="ttime">' + esc(x.when) + '</div>' : '') + '<div class="ttitle">' + esc(x.label) + '</div>' + (x.note ? '<div class="tnote">' + esc(x.note) + '</div>' : '') + '</div>' + dot(x.area) + '</li>';
    }).join('') + '</ul></section>';
  }

  function readingText(r) {
    const b = [];
    if (r.sys && r.dia) b.push(r.sys + '/' + r.dia);
    if (r.pulse) b.push('pulse ' + r.pulse);
    if (r.weight) b.push(r.weight + ' lb');
    return b.join(' · ');
  }
  const readingWhen = r => (Date.parse(r.at || '') ? fDayTime.format(new Date(r.at)) : String(r.day || ''));
  function readingsBlock() {
    const rs = S.readings.slice(0, S.readAll ? 60 : 5);
    return '<section class="sec" aria-labelledby="ciR"><h2 class="h" id="ciR">Readings</h2>' + (S.config.readingsNote ? '<p class="meta">' + esc(S.config.readingsNote) + '</p>' : '') +
      '<div class="rform"><label>Top number<input class="field" id="rSys" type="text" inputmode="numeric" maxlength="3" autocomplete="off"></label>' +
      '<label>Bottom number<input class="field" id="rDia" type="text" inputmode="numeric" maxlength="3" autocomplete="off"></label>' +
      '<label>Pulse (optional)<input class="field" id="rPulse" type="text" inputmode="numeric" maxlength="3" autocomplete="off"></label>' +
      '<label>Weight, pounds (optional)<input class="field" id="rWt" type="text" inputmode="decimal" maxlength="6" autocomplete="off"></label></div>' +
      '<div class="row"><button class="btn primary" type="button" data-act="addreading">Save reading</button>' + (S.readings.length ? '<button class="link" type="button" data-act="copyreadings">Copy the list</button>' : '') + '</div>' +
      (rs.length ? '<div>' + rs.map(r => '<div class="rrow"><span class="rv">' + esc(readingText(r)) + '</span><span class="meta">' + esc(readingWhen(r)) + ' · <button class="link inline" type="button" data-act="delreading" data-id="' + esc(r.id) + '">remove</button></span></div>').join('') + '</div>' : '') +
      (S.readings.length > 5 ? '<div class="row"><button class="link" type="button" data-act="readall">' + (S.readAll ? 'Show the last five' : 'Show all ' + S.readings.length) + '</button></div>' : '') + '</section>';
  }

  /* Health: the smart ring's numbers. In the phone app they come from the Health page on this device (health.html),
     which keeps a short summary of each day in this phone's storage; inside Claude they come from the days the phone
     has sent (ring/<date>). The card sits at the top of Check in, and a short version sits in Life, under the part of
     life called Health.
     Josh asked on December 10, 2026 for more than the day's numbers before he opens Health: a graph, or a plain
     statement of how things are going. So the card says how the last three days compare with his usual (the middle of
     the fourteen days before them, once there are five), draws the last seven days of sleep, resting heart rate and
     steps (HRV too, once the ring gives it) against that usual, and shows what Health found worth a look about last
     night. A tap on a day shows that day's numbers. What it says are observations, never a diagnosis. */
  const hm = min => { const m = Math.round(Number(min) || 0); return m < 60 ? m + ' m' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' m'; };
  function ringLine(x) {
    const b = [];
    if (x.slept) b.push('slept ' + hm(x.slept) + (isNum(x.sleepStart) ? ' from ' + minuteClock(x.sleepStart) : '') + (x.score != null ? ', sleep score ' + x.score : '') +
      (isNum(x.deep) && isNum(x.rem) ? ', deep ' + hm(x.deep) + ', REM ' + hm(x.rem) : ''));
    if (x.rest) b.push('resting ' + x.rest);
    if (x.low && x.high) b.push(x.low + '–' + x.high + ' bpm');
    if (x.steps) b.push(Number(x.steps).toLocaleString('en-US') + ' steps');
    if (x.meters) b.push((x.meters / 1609.344).toFixed(1) + ' mi');
    if (x.o2) b.push('oxygen ' + x.o2 + '%');
    return b.join(' · ');
  }
  /* this phone's ring history, kept by the Health page */
  function ringStore() {
    let h = null; try { h = JSON.parse(localStorage.getItem('tl.ring') || 'null'); } catch (e) { h = null; }
    const o = (v) => (v && typeof v === 'object' ? v : {});
    h = o(h);
    return { days: o(h.days), device: o(h.device), prefs: o(h.prefs), look: h.look && typeof h.look === 'object' ? h.look : null };
  }
  /* a day the phone sent, boiled down the way the Health page boils down its own days */
  function sumOfDoc(x) {
    const s = { rest: x.rest, low: x.low, high: x.high, steps: x.steps, meters: x.meters };
    if (x.sleep && x.sleep.asleep > 0) {
      s.slept = x.sleep.asleep;
      if (isNum(x.sleep.start) && isNum(x.sleep.end)) { s.sleepStart = x.sleep.start; s.sleepEnd = x.sleep.end; s.awake = isNum(x.sleep.awake) ? x.sleep.awake : 0; }
      if (isNum(x.sleep.deep) && isNum(x.sleep.rem)) { s.deep = x.sleep.deep; s.rem = x.sleep.rem; }
      if (isNum(x.sleep.fall)) s.fall = x.sleep.fall;
    }
    const o2 = (Array.isArray(x.spo2) ? x.spo2 : []).map(p => p && p[1]).filter(v => v >= 70 && v <= 100);
    if (o2.length) s.o2 = Math.round(avgOf(o2));
    const wake = x.sleep && x.sleep.end > 60 ? x.sleep.end : 420;
    const hv = (Array.isArray(x.hrv) ? x.hrv : []).filter(q => q && q[1] >= 5 && q[1] <= 250), night = hv.filter(q => q[0] < wake);
    if (hv.length) s.hrv = Math.round(avgOf((night.length ? night : hv).map(q => q[1])));
    return s;
  }
  /* the ring's days, by date, each boiled down to rest, low, high, steps, meters and, when the ring gave them, slept,
     o2, hrv, and the night's start, end, minutes awake and minutes of deep and REM sleep, with its sleep score and
     bedtime worked out below */
  function ringDays() {
    const out = {};
    if (window.LandingApp) { const d = ringStore().days; Object.keys(d).forEach(k => { const s = d[k] && d[k].sum; if (validYMD(k) && s && typeof s === 'object') out[k] = s; }); }
    else S.ring.forEach(x => { if (x && validYMD(x.day)) out[x.day] = sumOfDoc(x); });
    return scoreNights(out);
  }

  /* ---------- the sleep score, and how steady bedtime is ----------
     Josh asked on December 16, 2026 for a sleep score like the big watch makers', from what the ring measures, and on
     December 19 for it to line up with Samsung Health's on a Galaxy Watch (for the same night, the ring's score came
     out well above the watch's). So it is built like Samsung's, from the five parts Samsung names. Samsung doesn't
     publish its weights; with these, the watch's own numbers for that night give the watch's own score. The Health page
     works the score out the same way (health.js, scoreOfNight), and corrects the ring's night for the time it took to
     fall asleep first (nightOf), so the two always agree.
     - Actual sleep time, 40: all from 7 h 45 m asleep, none at 4 hours or less.
     - Deep sleep and REM sleep, 15 each: all at a fifth of the night or more.
     - Awake after falling asleep, 10: all at 20 minutes or less, none at 1 h 20 m.
     - Falling asleep, 20: all within 15 minutes, none at 1 h 15 m; half when the ring couldn't tell.
     The words are Samsung's: Excellent 90 and up, Good 80 to 89, Fair 70 to 79, Attention below 70. A steady bedtime
     is shown beside the score, no longer in it: in a large study (UK Biobank, 2024) steady sleep times predicted a
     lower risk of dying better than hours of sleep did, so it still has its own chart. */
  const SCORE_BEFORE = 3;
  const isNum = v => typeof v === 'number' && isFinite(v);
  const minuteClock = min => { const t = ((Math.round(min) % 1440) + 1440) % 1440, h = Math.floor(t / 60); return (h % 12 || 12) + ':' + String(t % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
  const scoreWord = v => (v >= 90 ? 'Excellent' : v >= 80 ? 'Good' : v >= 70 ? 'Fair' : 'Attention');
  const share = (most, f) => Math.round(most * Math.min(1, Math.max(0, f)));
  const hasNight = x => !!x && x.slept > 0 && isNum(x.sleepStart);
  function sleepScoreOf(days, d) {
    const x = days[d];
    if (!hasNight(x)) return null;
    const slept = x.slept, awake = isNum(x.awake) ? Math.max(0, x.awake) : 0, fallMin = isNum(x.fall) ? x.fall : null;
    const hours = share(40, (slept - 240) / 225);
    const deep = isNum(x.deep) ? share(15, x.deep / slept / 0.2) : 8;
    const rem = isNum(x.rem) ? share(15, x.rem / slept / 0.2) : 8;
    const wake = share(10, 1 - (awake - 20) / 60);
    const fall = fallMin == null ? 10 : share(20, 1 - (fallMin - 15) / 60);
    const before = [];
    for (let i = 1; i <= 14; i++) { const y = days[addDays(d, -i)]; if (hasNight(y)) before.push(y.sleepStart); }
    return { score: hours + deep + rem + wake + fall, hours: hours, deep: deep, rem: rem, wake: wake, fall: fall, fallMin: fallMin, usual: before.length >= SCORE_BEFORE ? midOf(before) : null };
  }
  /* every night's score, and its bedtime as minutes from noon the day before, so a week of bedtimes charts one way */
  function scoreNights(days) {
    Object.keys(days).forEach(d => {
      const x = days[d];
      if (!hasNight(x)) return;
      x.bed = x.sleepStart + 720;
      const s = sleepScoreOf(days, d);
      if (s) { x.score = s.score; x.scoreOf = s; }
    });
    return days;
  }
  /* the earliest and latest bedtimes of the nights among these dates, once there are three */
  function bedSpread(days, dates) {
    const v = dates.map(d => days[d]).filter(hasNight).map(x => x.sleepStart);
    if (v.length < 3) return null;
    const lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
    return { lo: lo, hi: hi, gap: hi - lo };
  }
  /* ---------- tonight's bedtime ----------
     One line on the evening card (December 23, 2026; the last idea open from the December 16 look at how Apple, Google and
     Samsung judge sleep: Samsung suggests a bedtime from the last few nights). It is his own usual: the middle of when he
     settled down over the last fourteen nights, once there are five (where the ring's night was corrected for falling
     asleep, that is before the minutes it took). A steady bedtime is the point, so it is never later than his usual, and
     earlier by 45 minutes at most:
     - half an hour, when the last three nights ran half an hour or more short of his usual;
     - or as much as it takes to have 7 hours before he usually wakes (the American sleep societies ask adults for 7 or more).
     It is shown from 7 PM until half an hour past the time it names, and saved nowhere. An idea, never advice. */
  const BED_SOONEST = 45, SLEEP_LEAST = 420, FALL_USUAL = 15;
  function bedtimeTonight(days) {
    const t = todayYMD(), nights = [], lately = [];
    for (let i = 0; i < 14; i++) { const x = days[addDays(t, -i)]; if (hasNight(x) && isNum(x.sleepEnd)) { nights.push(x); if (i < 3) lately.push(x.slept); } }
    if (nights.length < USUAL_DAYS) return null;
    const mid = f => midOf(nights.map(f)), falls = nights.filter(x => isNum(x.fall)).map(x => x.fall);
    const usual = mid(x => x.sleepStart - (isNum(x.fall) ? x.fall : 0));                                  // minutes from midnight; an evening is negative
    const enough = mid(x => x.sleepEnd) - SLEEP_LEAST - mid(x => (isNum(x.awake) ? x.awake : 0)) - (falls.length ? midOf(falls) : FALL_USUAL);
    const short = lately.length > 1 && mid(x => x.slept) - avgOf(lately) >= 30;
    const quarter = m => Math.floor(m / 15) * 15, sooner = quarter(Math.min(BED_SOONEST, Math.max(short ? 30 : 0, usual - enough)));
    return { at: quarter(usual) - sooner, sooner: sooner, short: short };
  }
  function bedtimeLine() {
    const b = bedtimeTonight(ringDays()); if (!b) return '';
    const now = clockNow() * 60 - 1440;                                       // minutes from tonight's midnight, like a night's start
    if (now < -300 || now > b.at + 30) return '';
    return '<p class="bedline"><b>Lights out by about ' + (b.at === 0 ? 'midnight' : esc(minuteClock(b.at))) + '.</b> ' + (!b.sooner ? 'That\'s your usual, and steady is what helps.'
      : (b.sooner === 30 ? 'Half an hour' : b.sooner + ' minutes') + ' before your usual, ' + (b.short ? 'because the last few nights ran short.' : 'to give you 7 hours.')) + '</p>';
  }
  /* this phone's newest of today and yesterday with numbers in it, for Life's short version */
  function ringHere() {
    const h = ringStore(), days = ringDays(), t = todayYMD();
    const pick = [t, addDays(t, -1)].find(d => days[d] && ringLine(days[d]));
    return { pick: pick, line: pick ? ringLine(days[pick]) : '', dev: h.device, name: (typeof h.prefs.nick === 'string' && h.prefs.nick) || h.device.name || 'your ring' };
  }
  /* the short version, for Life's Health */
  function ringMini() {
    if (window.LandingApp) {
      const r = ringHere();
      return '<div class="ringmini">' + (r.pick ? '<p class="line"><b>Your ring, ' + esc(ringDayName(r.pick).toLowerCase()) + ':</b> ' + esc(r.line) + '</p>' : '') +
        '<div class="row"><button class="btn small" type="button" data-act="openhealth">Open Health</button></div></div>';
    }
    const days = ringDays(), x = Object.keys(days).sort().reverse().find(d => ringLine(days[d]));
    return x ? '<div class="ringmini"><p class="line"><b>Your ring, ' + esc(ringDayName(x).toLowerCase()) + ':</b> ' + esc(ringLine(days[x])) + '</p></div>' : '';
  }
  const ringDayName = d => (d === todayYMD() ? 'Today' : d === addDays(todayYMD(), -1) ? 'Yesterday' : fShort.format(asDate(d)));

  /* ---------- the week, and how it compares with his usual ---------- */
  const avgOf = a => a.reduce((x, y) => x + y, 0) / a.length;
  const midOf = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const andList = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const USUAL_DAYS = 5;          // days of history before the card compares anything with his usual (as on the Health page)
  /* what the card follows, in order. near: a change too small to mention. whole: only whole days count (not today's
     steps so far). quiet: charted, but left out of the sentence (the score moves with the sleep and bedtime it is made
     of). downOnly: the sentence mentions it only when it runs below the usual. night: it belongs to the night that
     ended that morning. soFar: false keeps it out of the first week's averages. tag: a word after the newest value.
     zero: 0 is a value, not a gap. Bedtime is minutes from noon the day before (scoreNights).
     Deep and REM sleep: Josh chose on December 16, 2026 to see them beside the score, not in it. They are the ring's
     roughest numbers (stage minutes are rough on every wearable, and no COLMI ring has been tested against a sleep
     lab), so they are compared only with his own usual, and the card speaks up only when they run below it. */
  const HW = [
    { k: 'score', name: 'Sleep score', lc: 'sleep score', bars: true, top: 100, quiet: true, zero: true, night: true, fmt: v => String(Math.round(v)), tag: scoreWord, near: d => Math.abs(d) < 8, up: 'higher sleep scores', down: 'lower sleep scores' },
    { k: 'slept', name: 'Sleep', lc: 'sleep', bars: true, top: 540, night: true, fmt: hm, near: d => Math.abs(d) < 30, up: 'more sleep', down: 'less sleep' },
    { k: 'bed', name: 'Fell asleep', lc: 'bedtime', night: true, fmt: v => minuteClock(v - 720), near: d => Math.abs(d) < 30, up: 'later bedtimes', down: 'earlier bedtimes' },
    { k: 'deep', name: 'Deep sleep', lc: 'deep sleep', bars: true, top: 120, zero: true, night: true, downOnly: true, soFar: false, fmt: hm, near: (d, u) => Math.abs(d) < Math.max(15, u * 0.2), up: 'more deep sleep', down: 'less deep sleep' },
    { k: 'rem', name: 'REM sleep', lc: 'REM sleep', bars: true, top: 120, zero: true, night: true, downOnly: true, soFar: false, fmt: hm, near: (d, u) => Math.abs(d) < Math.max(15, u * 0.2), up: 'more REM sleep', down: 'less REM sleep' },
    { k: 'rest', name: 'Resting heart rate', lc: 'resting heart rate', fmt: v => Math.round(v) + ' bpm', near: d => Math.abs(d) < 3, up: 'a higher resting heart rate', down: 'a lower resting heart rate' },
    { k: 'steps', name: 'Steps', lc: 'steps', bars: true, whole: true, top: 2000, fmt: v => Math.round(v).toLocaleString('en-US'), near: (d, u) => Math.abs(d) < u * 0.2, up: 'more steps', down: 'fewer steps' },
    { k: 'hrv', name: 'HRV', lc: 'HRV', soFar: false, fmt: v => Math.round(v) + ' ms', near: (d, u) => Math.abs(d) < u * 0.15, up: 'a higher HRV', down: 'a lower HRV' }
  ];
  const hwVal = (days, d, m) => { const v = days[d] ? Number(days[d][m.k]) : NaN; return isFinite(v) && (v > 0 || (v === 0 && m.zero)) ? v : null; };
  /* the last three days (steps: the three whole days before today) against the middle of the fourteen before them */
  function hwTrend(days, m) {
    const end = m.whole ? addDays(todayYMD(), -1) : todayYMD();
    const recent = [0, 1, 2].map(i => hwVal(days, addDays(end, -i), m)).filter(v => v != null);
    const base = [];
    for (let i = 3; i < 17; i++) { const v = hwVal(days, addDays(end, -i), m); if (v != null) base.push(v); }
    const usual = base.length >= USUAL_DAYS ? midOf(base) : null;
    if (usual == null || recent.length < 2) return { usual: usual, dir: '' };
    const now = avgOf(recent), dir = m.near(now - usual, usual) ? 'near' : now > usual ? 'up' : 'down';
    return { usual: usual, now: now, dir: m.downOnly && dir === 'up' ? '' : dir };
  }
  /* the plain statement at the top of the card, and one small idea to go with it */
  function hwSaid(days, rows) {
    const known = rows.filter(r => r.t.dir && !r.m.quiet), off = known.filter(r => r.t.dir !== 'near');
    const has = (k, d) => off.some(r => r.m.k === k && r.t.dir === d);
    const bed = rows.find(r => r.m.k === 'bed');
    /* the words for these rows, with deep and REM sleep in one phrase when both say the same */
    const words = (list, both, phrase, say) => list.filter(r => !(both && r.m.k === 'rem')).map(r => (both && r.m.k === 'deep' ? phrase : say(r)));
    if (off.length) {
      const both = has('deep', 'down') && has('rem', 'down');
      return { head: 'Lately: ' + andList(words(off, both, 'less deep and REM sleep', r => (r.t.dir === 'up' ? r.m.up : r.m.down))) + ' than usual.',
        idea: has('slept', 'down') ? 'An earlier night tonight would help most.'
          : has('bed', 'up') ? 'Falling asleep near your usual ' + bed.m.fmt(bed.t.usual) + ' tonight would help most.'
          : has('deep', 'down') || has('rem', 'down') ? 'A steady bedtime helps deep and REM sleep. Late meals and drinks show up here too.'
          : has('rest', 'up') || has('hrv', 'down') ? 'An easier day helps. Short nights, stress, late meals and drinks all show up here.'
          : has('steps', 'down') ? 'A short walk today would help.'
          : 'Nice. Keep it going.' };
    }
    if (known.length) {
      const names = words(known, known.some(r => r.m.k === 'deep') && known.some(r => r.m.k === 'rem'), 'deep and REM sleep', r => r.m.lc);
      return { head: 'A steady stretch: ' + andList(names) + (names.length > 1 ? ' all' : '') + ' near your usual.', idea: '' };
    }
    /* not enough days yet for a usual: the days so far, on average */
    const t = todayYMD(), parts = [];
    let n = 0;
    for (let i = 0; i < 7; i++) if (days[addDays(t, -i)] && ringLine(days[addDays(t, -i)])) n++;
    if (n < 2) return { head: '', idea: '' };
    rows.filter(r => r.m.soFar !== false && !r.m.quiet).forEach(r => {
      const v = []; for (let i = r.m.whole ? 1 : 0; i < 7; i++) { const x = hwVal(days, addDays(t, -i), r.m); if (x != null) v.push(x); }
      if (!v.length) return;
      const a = avgOf(v);
      parts.push(r.m.k === 'slept' ? hm(a) + ' of sleep a night' : r.m.k === 'bed' ? 'falling asleep around ' + r.m.fmt(a) : r.m.k === 'steps' ? r.m.fmt(a) + ' steps a day' : r.m.lc + ' ' + r.m.fmt(a));
    });
    return parts.length ? { head: 'So far: ' + andList(parts) + '.', idea: 'After about a week with the ring, this says how the last few days compare with your usual.' } : { head: '', idea: '' };
  }
  /* ---------- the morning read ----------
     One plain word for the shape last night left the owner in, and why in a line (December 23, 2026): at the top of the
     Health card, and on Today until noon. It is worked out here from the ring's days each time it shows, and it goes
     nowhere else: not into the edition, not into a notification.
     Every number is held only against the owner's usual (the dashed line in its chart, so it waits for five earlier
     days), and counts when it ran the wrong way:
     - Last night's sleep: an hour short 1, two hours 2. When the last three nights average half an hour or more short,
       1 more, up to 2 in all.
     - Resting heart rate: 3 beats over 1, 5 beats 2.
     - Overnight HRV: 15% under 1, 20% under 2.
     - Yesterday's steps: half as many again as usual, and at least 3,000 more, 1.
     Up to 1 is still Ready (a big day alone changes nothing), 2 or 3 is Pace yourself, 4 or more Take it easy. Well
     rested takes at least the usual sleep, nothing off, and something better than usual.
     What was tapped under Check in comes first: Sick is always Take it easy, A bit off is never above Pace yourself, and
     a night called Rough is never Well rested. Nor does it say Ready over something Health found worth a look.
     With no night from the ring, or only sleep to compare, there is no read. It's an observation, never advice. */
  const READS = ['Take it easy', 'Pace yourself', 'Ready', 'Well rested'];
  /* what Health found worth a look about last night, kept by the Health page on this phone */
  function lookNow() {
    const l = window.LandingApp ? ringStore().look : null;
    return l && l.day === todayYMD() && Array.isArray(l.items) && l.items.length ? l : null;
  }
  function morningRead(days, look) {
    if (clockNow() < 5) return null;                  // the night isn't over
    const t = todayYMD();
    /* the newest number, its usual, how far apart they are, and which way the last three days lean */
    const of = k => {
      const m = HW.find(x => x.k === k), tr = hwTrend(days, m), v = hwVal(days, m.whole ? addDays(t, -1) : t, m);
      return { v: v, usual: tr.usual, dir: tr.dir, by: v != null && tr.usual != null ? v - tr.usual : null };
    };
    const slept = of('slept'), rest = of('rest'), hrv = of('hrv'), steps = of('steps');
    if (slept.by == null || (rest.by == null && hrv.by == null)) return null;

    /* off: what ran the wrong way last night and what it counts. late: what did over the last three days, not last night */
    const off = [], late = [], better = [];
    let n = 0;
    const add = (list, count, words) => { list.push(words); n += count; };
    const short = -slept.by, lean = slept.dir === 'down' ? 1 : 0;
    if (short >= 30) add(off, Math.min(2, (short >= 120 ? 2 : short >= 60 ? 1 : 0) + lean), (short >= 60 ? '' : 'a little ') + 'less sleep (' + hm(slept.v) + ')');
    else if (lean) add(late, 1, 'short nights lately');
    else if (slept.by >= 30) better.push('more sleep (' + hm(slept.v) + ')');
    if (rest.by != null) {
      if (rest.by >= 3) add(off, rest.by >= 5 ? 2 : 1, 'a ' + (rest.by >= 5 ? '' : 'slightly ') + 'higher resting heart rate');
      else if (rest.dir === 'up') add(late, 0, 'a higher resting heart rate lately');
      else if (rest.by <= -3) better.push('a lower resting heart rate');
    }
    if (hrv.by != null) {
      const part = hrv.by / hrv.usual;
      if (part <= -0.15) add(off, part <= -0.2 ? 2 : 1, 'a lower HRV');
      else if (hrv.dir === 'down') add(late, 0, 'a lower HRV lately');
      else if (part >= 0.15) better.push('a higher HRV');
    }
    const big = steps.by != null && steps.by >= 3000 && steps.v >= steps.usual * 1.5;
    if (big) n++;
    const wrong = off.concat(late);
    let level = n >= 4 ? 0 : n >= 2 ? 1 : !wrong.length && better.length && slept.by >= 0 ? 3 : 2;

    /* two things Health flagged together are its cold heads-up; blood oxygen has a line of its own there and isn't one of them */
    const most = !look ? 3 : look.items.length - (look.warn ? 1 : 0) >= 2 ? 0 : 1, flagged = level > most;
    if (flagged) level = most;
    const c = checkin();
    const tap = c.body === 'sick' ? [0, 'You said you feel sick. '] : c.body === 'off' ? [1, 'You said you feel a bit off. '] : c.sleep === 'rough' ? [2, 'You said your sleep was rough. '] : null;
    const said = tap && level >= tap[0] ? tap[1] : '';
    if (said) level = tap[0];

    const after = big ? ', after a lot of steps yesterday' : '';
    const why = flagged ? 'Health found something worth a look about last night'
      : wrong.length && level < 2 ? (off.length ? andList(off) + ' than usual' + (late.length ? ', and ' : '') : '') + andList(late) + after
      : wrong.length ? 'near your usual, apart from ' + andList(wrong) + after
      : said ? 'the ring saw nothing off'
      : level === 3 ? andList(better) + ' than usual' + after
      : better.length ? 'sleep near your usual, with ' + andList(better) + after
      : 'last night was near your usual' + after.replace('after', 'even after');
    return { level: level, word: READS[level], why: said + why.charAt(0).toUpperCase() + why.slice(1) + '.' };
  }
  /* the read on Today, in the morning only; a tap opens the card it comes from */
  function readStrip() {
    const r = clockNow() < 12 ? morningRead(ringDays(), lookNow()) : null;
    return r ? '<button class="mread" type="button" data-act="nav" data-id="checkin"><span class="mread-t"><b>' + esc(r.word) + '</b><span>' + esc(r.why) + '</span></span><span class="mread-go" aria-hidden="true">›</span></button>' : '';
  }
  /* one small chart: seven days in seven slots, bars from zero or dots on a line, and his usual as a dashed line */
  const HWW = 210, HWH = 56, HWS = HWW / 7, HWB = HWH - 3;
  function hwChart(days, r, dates, sel) {
    const m = r.m, vals = dates.map(d => hwVal(days, d, m)), have = vals.filter(v => v != null), u = r.t.usual;
    let lo, hi;
    if (m.bars) { lo = 0; hi = Math.max.apply(null, have.concat(u || 0, m.top)) * 1.06; }
    else { lo = Math.min.apply(null, have.concat(u != null ? [u] : [])); hi = Math.max.apply(null, have.concat(u != null ? [u] : [])); const pad = Math.max(2, (hi - lo) * 0.25); lo -= pad; hi += pad; }
    const y = v => HWB - (v - lo) / (hi - lo) * (HWB - 7);
    const f = n => Math.round(n * 10) / 10;
    let g = '';
    const si = dates.indexOf(sel);
    if (si >= 0) g += '<rect class="hw-sel" x="' + f(si * HWS + 1) + '" y="0" width="' + f(HWS - 2) + '" height="' + HWH + '" rx="6"/>';
    if (u != null) g += '<line class="hw-usual" x1="0" x2="' + HWW + '" y1="' + f(y(u)) + '" y2="' + f(y(u)) + '"/>';
    if (m.bars) {
      const w = 16;
      vals.forEach((v, i) => {
        const x = i * HWS + (HWS - w) / 2;
        if (v == null) { g += '<rect class="hw-none" x="' + f(x) + '" y="' + (HWB - 2) + '" width="' + w + '" height="2" rx="1"/>'; return; }
        const top = Math.min(HWB - 2, y(v)), rr = Math.min(4, (HWB - top) / 2);
        g += '<path class="hw-bar" d="M' + f(x) + ' ' + HWB + 'V' + f(top + rr) + 'Q' + f(x) + ' ' + f(top) + ' ' + f(x + rr) + ' ' + f(top) + 'H' + f(x + w - rr) + 'Q' + f(x + w) + ' ' + f(top) + ' ' + f(x + w) + ' ' + f(top + rr) + 'V' + HWB + 'Z"/>';
      });
    } else {
      let run = [];
      const line = () => { if (run.length > 1) g += '<polyline class="hw-line" points="' + run.join(' ') + '"/>'; run = []; };
      vals.forEach((v, i) => { if (v == null) { line(); return; } run.push(f(i * HWS + HWS / 2) + ',' + f(y(v))); });
      line();
      vals.forEach((v, i) => { if (v != null) g += '<circle class="hw-dot" cx="' + f(i * HWS + HWS / 2) + '" cy="' + f(y(v)) + '" r="4.5"/>'; });
    }
    dates.forEach((d, i) => { g += '<rect class="hw-hit" data-act="ringday" data-id="' + d + '" x="' + f(i * HWS) + '" y="0" width="' + f(HWS) + '" height="' + HWH + '"/>'; });
    const said = m.name + ', the last seven days: ' + dates.map((d, i) => fDow.format(asDate(d)) + ' ' + (vals[i] != null ? m.fmt(vals[i]) : 'none')).join(', ') + (u != null ? '. Your usual: ' + m.fmt(u) + '.' : '.');
    return '<svg viewBox="0 0 ' + HWW + ' ' + HWH + '" role="img" aria-label="' + esc(said) + '">' + g + '</svg>';
  }
  /* the newest value and when it was: sleep belongs to the morning it ended */
  function hwLatest(days, m) {
    const t = todayYMD();
    for (let i = 0; i < 7; i++) {
      const d = addDays(t, -i), v = hwVal(days, d, m);
      if (v == null) continue;
      const when = m.night ? (i === 0 ? 'last night' : fWeekday.format(asDate(addDays(d, -1))) + ' night')
        : i === 0 ? (m.k === 'steps' ? 'today so far' : 'today') : i === 1 ? 'yesterday' : fWeekday.format(asDate(d));
      return { v: v, when: when, d: d };
    }
    return null;
  }
  /* a line under a chart that needs one: what the newest score was made of, and how far the week's bedtimes spread */
  function hwNote(days, r, dates) {
    if (r.m.k === 'score') {
      const p = days[r.last.d] && days[r.last.d].scoreOf;
      if (!p) return '';
      return '<p class="hw-note">' + esc(r.last.when.charAt(0).toUpperCase() + r.last.when.slice(1) + ': sleep time ' + p.hours + ' of 40, falling asleep ' + p.fall + ' of 20' + (p.fallMin == null ? ' (the ring couldn\'t tell)' : '') +
        ', deep ' + p.deep + ' of 15, REM ' + p.rem + ' of 15, awake ' + p.wake + ' of 10.') + '</p>';
    }
    if (r.m.k === 'bed') {
      const b = bedSpread(days, dates);
      if (!b) return '';
      return '<p class="hw-note">' + esc(b.gap < 10 ? 'Past 7 nights: you fell asleep at about ' + minuteClock(b.lo) + ' each time.'
        : 'Past 7 nights: you fell asleep between ' + minuteClock(b.lo) + ' and ' + minuteClock(b.hi) + ', ' + hm(b.gap) + ' apart.') + '</p>';
    }
    return '';
  }
  function ringBlock() {
    const head = '<section class="sec" aria-labelledby="ciRg"><h2 class="h" id="ciRg">Health</h2><div class="card">';
    const app = !!window.LandingApp, days = ringDays(), t = todayYMD();
    const dates = []; for (let i = 6; i >= 0; i--) dates.push(addDays(t, -i));
    const rows = HW.map(m => ({ m: m, t: hwTrend(days, m), last: hwLatest(days, m) })).filter(r => r.last && (r.m.k !== 'hrv' || dates.filter(d => hwVal(days, d, r.m) != null).length >= 2));
    const newest = dates.slice().reverse().find(d => days[d] && ringLine(days[d]));
    let h = head;
    if (rows.length) {
      const said = hwSaid(days, rows), look = lookNow(), read = morningRead(days, look), low = !!read && read.level < 2;
      if (read) h += '<div class="hw-read"><span class="meta">This morning</span><b>' + esc(read.word) + '</b><span>' + esc(read.why) + '</span></div>';
      /* a night that was off, or something Health found about it, speaks first; "steady" would only blur it */
      if (said.head && !((look || low) && said.head.indexOf('A steady') === 0)) h += '<p class="hw-head">' + esc(said.head) + '</p>';
      if (look) {
        h += '<div class="hw-look" role="note"><p class="hw-look-h">' + esc(look.h || 'Worth a look') + '</p><ul>' + look.items.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' +
          (look.note ? '<p class="meta">' + esc(look.note) + '</p>' : '') + (look.warn ? '<p class="meta">' + esc(look.warn) + '</p>' : '') + '</div>';
      } else if (said.idea && !(low && said.idea.indexOf('Nice') === 0)) h += '<p class="hw-idea">' + esc(said.idea) + '</p>';
      const sel = dates.indexOf(S.hDay) >= 0 ? S.hDay : newest;
      h += '<div class="hw">' + rows.map(r => {
        return '<div class="hw-k"><span class="hw-n">' + esc(r.m.name) + '</span><span class="hw-v">' + esc(r.m.fmt(r.last.v)) + ' <small>' + esc((r.m.tag ? r.m.tag(r.last.v) + ', ' : '') + r.last.when) + '</small></span>' +
          (r.t.usual != null ? '<span class="hw-s"><i class="hw-u" aria-hidden="true"></i>usual ' + esc(r.m.fmt(r.t.usual)) + '</span>' : '') + '</div>' +
          '<div class="hw-c">' + hwChart(days, r, dates, sel) + '</div>' + hwNote(days, r, dates);
      }).join('') +
        '<div class="hw-dk" aria-hidden="true"></div><div class="hw-days">' + dates.map(d => '<button type="button" data-act="ringday" data-id="' + d + '" aria-pressed="' + (d === sel) + '" aria-label="' + esc(fLong.format(asDate(d))) + '">' + esc(fDow.format(asDate(d)).slice(0, 2)) + '</button>').join('') + '</div></div>';
      const sx = sel && days[sel] && ringLine(days[sel]);
      h += '<p class="hw-day" aria-live="polite"><b>' + esc(ringDayName(sel)) + ':</b> ' + esc(sx || 'nothing from your ring that day.') + '</p>';
      const list = dates.slice().reverse().filter(d => days[d] && ringLine(days[d]));
      if (list.length > 1) h += '<details class="hw-list"><summary>Day by day</summary>' + list.map(d => '<p><b>' + esc(ringDayName(d)) + ':</b> ' + esc(ringLine(days[d])) + '</p>').join('') + '</details>';
    }
    if (app) {
      const r = ringHere();
      if (!rows.length) h += '<p>Your ring\'s heart rate, sleep, steps and blood oxygen. No ring app needed.</p>';
      if (r.dev.synced) h += '<p class="meta">From ' + esc(r.name) + ', read ' + esc(fDayTime.format(new Date(r.dev.synced))) + '.</p>';
      return h + '<div class="row"><button class="btn primary" type="button" data-act="openhealth">Open Health</button></div></div></section>';
    }
    /* Inside Claude the card is always here too, so the ring has one place on the page. Claude's frame can't use
       Bluetooth, so Health itself runs in the app; the card shows the days the phone has sent, when there are any. */
    const appUrl = safeAppUrl((S.appInfo || {}).url);
    return h + (rows.length ? '<p class="meta">From your ring, sent by the Health page on your phone.</p>'
      : '<p>Your ring\'s heart rate, sleep, steps and blood oxygen. It runs in The Landing app in Chrome on your phone, because Claude\'s pages can\'t use Bluetooth.</p>') +
      (appUrl ? '<div class="row"><a class="btn primary" href="' + esc(appUrl.replace(/\/?$/, '/') + 'health.html') + '" target="_blank" rel="noopener">Open Health</a></div>' : '') +
      '<p class="meta">On your phone the surest way in is the app\'s icon: open it, then Check in, Health. Or press and hold the icon and pick Health.</p></div></section>';
  }

  /* Up to three candidates for tomorrow's one thing: what's due within a week first, then the heaviest. */
  function pickCandidates() {
    const t = todayYMD(); const tom = addDays(t, 1);
    return openLoops().filter(L => L.kind !== 'habit' && L.kind !== 'reminder' && !(validYMD(L.snoozeUntil) && dayDiff(L.snoozeUntil, tom) > 0)).sort((a, b) => {
      const sa = validYMD(a.due) && dayDiff(a.due, t) <= 7 ? 0 : 1, sb = validYMD(b.due) && dayDiff(b.due, t) <= 7 ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (sa === 0 && a.due !== b.due) return a.due < b.due ? -1 : 1;
      return (b.weight || 0) - (a.weight || 0) || String(a.title).localeCompare(String(b.title));
    }).slice(0, 3);
  }
  const RATING = { id: 'rating', label: 'How did today go?', options: [{ v: 'hard', t: 'Hard' }, { v: 'mixed', t: 'Mixed' }, { v: 'good', t: 'Good' }] };
  /* tomorrow's one thing: his pick so far (loopId '' when he left it to The Landing), and the buttons to pick from */
  const nextPick = () => (S.next && S.next.forDate === addDays(todayYMD(), 1) ? S.next : null);
  function pickButtons() {
    const nx = nextPick(), L = nx && nx.loopId ? S.loops[nx.loopId] : null, cands = pickCandidates();
    if (L && !cands.some(x => x.id === L.id)) cands.unshift(L);
    return cands.map(x => '<button class="btn small wide" type="button" data-act="picknext" data-id="' + esc(x.id) + '" aria-pressed="' + (L && L.id === x.id ? 'true' : 'false') + '">' + esc(x.title) + '</button>').join('') +
      '<button class="btn small wide quiet" type="button" data-act="picknext" data-id="" aria-pressed="' + (L ? 'false' : 'true') + '">The Landing picks</button>';
  }
  function closeBlock() {
    return '<section class="sec" aria-labelledby="ciC"><h2 class="h" id="ciC">Close the day</h2><div class="card">' + checkRow(RATING, checkin().rating) +
      '<div class="seg"><span class="lab">Tomorrow\'s one thing</span><p class="meta">Pick it tonight and the morning page builds around it. Or leave the choice to The Landing.</p>' + pickButtons() + '</div></div></section>';
  }
  /* The same two questions right on the evening card at the top of Today, the second once the first is answered. Until
     December 23, 2026 the card had a Close the day button that opened the top of Check in, a long way above them. */
  function closeHere() {
    const r = RATING.options.find(x => x.v === checkin().rating), nx = nextPick(), L = nx && nx.loopId ? S.loops[nx.loopId] : null;
    if (!r) return checkRow(RATING, '');
    const line = (k, v, act) => '<p class="meta">' + k + ': <b>' + esc(v) + '</b> · <button class="link inline" type="button" ' + act + '>change</button></p>';
    return line('Today', r.t, 'data-act="check" data-id="rating" data-val="" aria-label="Change how today went"') +
      (nx && (L || !nx.loopId) && !S.pickAgain ? line('Tomorrow\'s one thing', L ? L.title : 'The Landing picks', 'data-act="pickagain" aria-label="Change tomorrow\'s one thing"')
        : '<div class="seg"><span class="lab">Tomorrow\'s one thing?</span>' + pickButtons() + '</div>');
  }

  /* The last seven days of the daily rhythm, from the ticks on each day's edition. */
  function dotsBlock() {
    const rh = cfgList('rhythm').filter(x => x && x.id && x.label); if (!rh.length) return '';
    const t = todayYMD(); const days = []; for (let i = 6; i >= 0; i--) days.push(addDays(t, -i));
    const byDate = {}; S.days.forEach(d => { byDate[d.date] = d; });
    const readDays = {}; S.readings.forEach(r => { if (r.day) readDays[r.day] = true; });
    const said = [];
    let h = '';
    rh.forEach(x => {
      let n = 0;
      h += '<span class="dl">' + esc(x.label) + '</span>' + days.map(d => {
        const ed = byDate[d];
        const on = !!(ed && ed.ticks && ed.ticks[x.id]) || !!(x.reading && readDays[d]);
        const listed = !!(ed && (ed.today || []).some(it => it.id === x.id));
        if (on) n++;
        return '<i class="' + (on ? 'on' : listed ? '' : 'na') + '"></i>';
      }).join('');
      said.push(x.label + ' ' + n + ' of 7');
    });
    return '<section class="sec" aria-labelledby="ciD"><h2 class="h" id="ciD">Your week in dots</h2><p class="meta">A dot fills in when you tick it on that day\'s list. A gap is only a gap. Never miss twice.</p>' +
      '<div class="dots" role="img" aria-label="' + esc('The last seven days: ' + said.join(', ')) + '"><span></span>' + days.map(d => '<span class="dh' + (d === t ? ' now' : '') + '">' + esc(fDow.format(asDate(d)).slice(0, 2)) + '</span>').join('') + h + '</div></section>';
  }

  const ansText = A => (Array.isArray(A.answer) ? A.answer.join(', ') : String(A.answer == null ? '' : A.answer));
  function knowBlock() {
    const ans = askList().filter(A => A.status === 'answered').sort((a, b) => String(b.answeredAt || '').localeCompare(String(a.answeredAt || '')));
    const ln = Object.keys(S.learned).map(k => S.learned[k]).filter(x => x.text).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id)));
    if (!ans.length && !ln.length) return '';
    const la = S.knowAll ? ans : ans.slice(0, 4); const ll = S.knowAll ? ln : ln.slice(0, 6);
    const more = (ans.length - la.length) + (ln.length - ll.length);
    return '<section class="sec" aria-labelledby="ciK"><h2 class="h" id="ciK">What The Landing knows from you</h2><p class="meta">Your answers, and what the page has taken from what you\'ve said. Fix anything that\'s off.</p><div>' +
      la.map(A => '<div class="know"><p class="kq">' + esc(A.text) + '</p><p class="ka">' + esc(ansText(A)) + '</p><div class="row"><button class="link" type="button" data-act="reask" data-id="' + esc(A.id) + '">Change my answer</button></div></div>').join('') +
      ll.map(x => {
        const id = esc(x.id); let tail;
        if (x.ok === true) tail = '<p class="meta">You confirmed this.</p>';
        else if (x.ok === false) tail = x.correction ? '<p class="meta">Your correction: ' + esc(x.correction) + '</p><p class="meta">It gets fixed in the next edition.</p>' :
          '<div class="row"><input class="field" id="fix-' + id + '" type="text" maxlength="300" placeholder="What\'s truer?" aria-label="What is truer"><button class="btn small" type="button" data-act="fixsave" data-id="' + id + '">Save</button></div>';
        else tail = '<div class="row"><button class="btn small" type="button" data-act="lok" data-id="' + id + '">Right</button><button class="btn small quiet" type="button" data-act="lno" data-id="' + id + '">Not quite</button></div>';
        return '<div class="know"><p class="ka">' + esc(x.text) + '</p>' + (x.from ? '<p class="meta">' + esc(x.from) + '</p>' : '') + tail + '</div>';
      }).join('') + '</div>' +
      (more > 0 || S.knowAll ? '<div class="row"><button class="link" type="button" data-act="knowall">' + (S.knowAll ? 'Show fewer' : 'Show ' + more + ' more') + '</button></div>' : '') + '</section>';
  }

  function feedbackBlock() {
    const c = checkin(); const F = [['helpful', 'Helpful'], ['toomuch', 'Too much'], ['missed', 'Missed something']];
    const ask = c.feedback === 'missed' || c.feedback === 'toomuch';
    return '<section class="sec" aria-labelledby="ciF"><h2 class="h" id="ciF">The page itself</h2><div class="seg"><span class="lab">How was today\'s page?</span><div class="row">' +
      F.map(f => '<button class="btn small" type="button" data-act="check" data-id="feedback" data-val="' + f[0] + '" aria-pressed="' + (c.feedback === f[0] ? 'true' : 'false') + '">' + f[1] + '</button>').join('') + '</div></div>' +
      (ask ? (c.feedbackNote ? '<p class="meta">You said: ' + esc(c.feedbackNote) + '</p>' : '') + '<div class="row"><input class="field" id="fbText" type="text" maxlength="300" placeholder="' + (c.feedback === 'missed' ? 'What did it miss?' : 'What would you cut?') + '" aria-label="Tell me more"><button class="btn small" type="button" data-act="fbsave">Save</button></div>' : '') + '</section>';
  }

  function renderCheckin() {
    const el = $('view-checkin');
    const note = stateNotice();
    if (!S.db || (!S.got && !S.gotAsks)) { paint(el, note || '<p class="skeleton">Reaching your notes…</p>'); return; }
    let h = note + '<p class="meta">Everything here is one tap. What you tap shapes tomorrow\'s page, and the ones after it.</p>';
    h += ringBlock();
    h += addBlock();
    const strip = checkStrip(false);
    h += '<section class="sec" aria-labelledby="ciN"><h2 class="h" id="ciN">Right now</h2>' + (strip || '<p class="soft">Nothing to check in on today.</p>') + '</section>';
    h += habitSection();
    const oa = openAsks(); const shown = S.askAll ? oa : oa.slice(0, 3);
    h += '<section class="sec" aria-labelledby="ciQ"><h2 class="h" id="ciQ">Questions for you' + (oa.length ? ' · ' + oa.length : '') + '</h2>' +
      (oa.length ? shown.map((A, i) => askCard(A, (i + 1) + ' of ' + oa.length)).join('') + (oa.length > 3 ? '<div class="row"><button class="link" type="button" data-act="askall">' + (S.askAll ? 'Show three at a time' : 'Show ' + (oa.length - shown.length) + ' more') + '</button></div>' : '')
        : '<p class="soft">No questions waiting. New ones come with the morning edition, a few at a time.</p>') + '</section>';
    const unsure = loopList().filter(L => L.status === 'unsure').sort(byDue);
    if (unsure.length) {
      h += '<section class="sec" aria-labelledby="ciU"><h2 class="h" id="ciU">A yes or no · ' + unsure.length + '</h2><p class="meta">Older items that may already be done. One tap each clears the fog.</p><div class="group">' + unsure.slice(0, 3).map(loopRow).join('') + '</div>' +
        (unsure.length > 3 ? '<div class="row"><button class="link" type="button" data-act="nav" data-id="loops">The other ' + (unsure.length - 3) + ' are in Loops</button></div>' : '') + '</section>';
    }
    h += weekBlock() + readingsBlock() + closeBlock() + dotsBlock() + knowBlock() + feedbackBlock();
    paint(el, h);
  }

  /* ---------- Health, over the page ----------
     In the phone app, Health (health.html) opens in a frame over this page and stays alive when it's closed, so the
     ring stays connected while the app is open: Chrome forgets a ring whenever the page that picked it closes. Its
     back link and the phone's back gesture close it. When Chrome already knows the ring (it was picked here before),
     Health also starts out of sight as the app opens, reads the ring quietly, and says when it has saved, so the card
     at the top of Check in shows this morning's numbers before Health is opened. */
  let hLayer = null;
  const healthFrame = () => (hLayer ? hLayer.querySelector('iframe') : null);
  function tellHealth(shown) { const f = healthFrame(); try { if (f && f.contentWindow) f.contentWindow.postMessage({ type: 'landing-health', shown: shown }, location.origin); } catch (e) { /* not there yet */ } }
  function healthLayer() {
    if (hLayer) return hLayer;
    window.LandingHealthLayer = { close: () => closeHealth(false), shown: () => !!(hLayer && !hLayer.hidden) };
    hLayer = document.createElement('div'); hLayer.className = 'hlayer'; hLayer.hidden = true;
    const f = document.createElement('iframe'); f.title = 'Health';                 // same address as this page, so Chrome lets it use Bluetooth
    f.addEventListener('load', () => tellHealth(!hLayer.hidden));
    f.src = 'health.html';
    hLayer.appendChild(f); document.body.appendChild(hLayer);
    return hLayer;
  }
  function openHealth() {
    if (!window.LandingApp) { location.href = 'health.html'; return; }
    healthLayer();
    if (!hLayer.hidden) return;
    hLayer.hidden = false; document.documentElement.classList.add('hl-open');
    try { if (!(history.state && history.state.health)) history.pushState({ health: 1 }, '', location.href); } catch (e) { /* the back link still closes it */ }
    tellHealth(true);
    try { healthFrame().focus(); } catch (e) { /* focus is a nicety */ }
  }
  function closeHealth(fromHistory) {
    if (!hLayer || hLayer.hidden) return;
    if (!fromHistory && history.state && history.state.health) { history.back(); return; }      // popstate closes it
    hLayer.hidden = true; document.documentElement.classList.remove('hl-open');
    tellHealth(false); schedule();
  }
  /* out of sight from the start, only where Chrome can find a ring it knows without asking (getDevices) */
  function healthQuiet() {
    if (!window.LandingApp || hLayer) return;
    const bt = navigator.bluetooth;
    if (!bt || typeof bt.getDevices !== 'function' || !ringStore().device.id) return;
    healthLayer();
  }
  window.addEventListener('popstate', () => { if (hLayer && !hLayer.hidden && !(history.state && history.state.health)) closeHealth(true); });
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || !e.data) return;
    if (e.data.type === 'landing-health-close') closeHealth(false);
    else if (e.data.type === 'landing-health-saved') schedule();          // fresh numbers for the card
  });
  window.LandingPage = Object.assign(window.LandingPage || {}, { openHealth: () => openHealth(), healthOpen: () => !!(hLayer && !hLayer.hidden) });

  /* ---------- toast ---------- */
  let toastTimer = 0;
  function toast(msg, undo) {
    const host = $('toastHost'); clearTimeout(toastTimer);
    host.innerHTML = '<div class="toast" role="status"><span>' + esc(msg) + '</span>' + (undo ? '<button type="button" id="toastUndo">Undo</button>' : '') + '</div>';
    if (undo) $('toastUndo').addEventListener('click', () => { host.innerHTML = ''; undo(); });
    toastTimer = setTimeout(() => { host.innerHTML = ''; }, undo ? 7000 : 3500);
  }
  const saveFail = e => toast(e && e.code === 'invalid_argument' ? 'This view can\'t save changes.' : 'Couldn\'t save that. Try again in a moment.');

  /* ---------- writes ---------- */
  /* One write at a time per document: each path gets its own queue, so quick taps never overlap. */
  const WQ = {};
  function wq(path, fn) {
    const p = (WQ[path] || Promise.resolve()).then(fn, fn);
    WQ[path] = p.catch(() => {});
    return p;
  }
  const BAG = { loops: () => S.loops, asks: () => S.asks, learned: () => S.learned };
  /* Change fields on one loop, question or learned line: shown at once, saved behind it. Returns an undo. */
  function patchDoc(col, id, patch) {
    const bag = BAG[col](); const old = bag[id]; if (!old || !S.db) return null;
    const prev = {}; Object.keys(patch).forEach(k => { prev[k] = old[k] === undefined ? '' : old[k]; });
    const put = (p, back) => {
      const stamp = { updatedAt: new Date().toISOString(), by: 'page' };
      const cur = BAG[col]();
      cur[id] = Object.assign({}, cur[id] || old, p, stamp); schedule();
      wq(col + '/' + id, () => S.db.doc(col + '/' + id).update(Object.assign({}, p, stamp))).catch(e => { if (back) { BAG[col]()[id] = back; schedule(); } saveFail(e); });
    };
    put(patch, old);
    return () => { if (BAG[col]()[id]) put(prev, null); };
  }
  function setLoop(id, patch, msg, undoable) {
    const undo = patchDoc('loops', id, patch);
    if (undo && msg) toast(msg, undoable ? undo : null);
    return undo;
  }
  /* Change the hand-off on a loop. Only the fields given are sent; the run's own work (result) is never written from here. */
  function patchHand(id, fields, extra) {
    const L = S.loops[id]; if (!L || !S.db) return false;
    const stamp = { updatedAt: new Date().toISOString(), by: 'page' };
    S.loops[id] = Object.assign({}, L, extra || {}, { handoff: Object.assign({}, hand(L) || {}, fields) }, stamp); schedule();
    wq('loops/' + id, () => S.db.doc('loops/' + id).update(Object.assign({}, extra || {}, { handoff: fields }, stamp))).catch(e => { S.loops[id] = L; schedule(); saveFail(e); });
    return true;
  }
  /* Change a habit: shown at once, saved behind it. The day-by-day maps are sent one entry at a time, so a tap on the
     phone and a tap on the computer never overwrite each other. */
  const HMAPS = ['days', 'miss', 'feel'];
  function saveHabit(id, patch, msg, undoable) {
    const H = S.habits[id]; if (!H || !S.db) return null;
    const stamp = { updatedAt: new Date().toISOString(), by: 'page' };
    const next = Object.assign({}, H, patch, stamp); const prev = {};
    Object.keys(patch).forEach(k => {
      if (HMAPS.indexOf(k) < 0) { prev[k] = H[k] === undefined ? '' : H[k]; return; }
      next[k] = Object.assign({}, H[k] || {}, patch[k]); prev[k] = {};
      Object.keys(patch[k]).forEach(d => { prev[k][d] = (H[k] && H[k][d]) || ''; });
    });
    S.habits[id] = next; schedule();
    wq('habits/' + id, () => S.db.doc('habits/' + id).update(Object.assign({}, patch, stamp))).catch(e => { S.habits[id] = H; schedule(); saveFail(e); });
    const undo = () => { if (S.habits[id]) saveHabit(id, prev); };
    if (msg) toast(msg, undoable ? undo : null);
    return undo;
  }
  /* One day's answer: 'yes', 'no', or '' for a blank. A day that is no longer "not done" loses its reason. */
  function habitDay(H, d, v) {
    const patch = { days: { [d]: v } }; if (v !== 'no' && H.miss && H.miss[d]) patch.miss = { [d]: '' };
    return saveHabit(H.id, patch);
  }
  /* A habit that is also one of the daily rhythm items keeps the two in step: "done" here ticks it on today's list. */
  function habitToRhythm(H, on) {
    const d = latest(); if (!on || !H.rhythmId || !d || d.date !== todayYMD()) return;
    const it = (d.today || []).find(x => x.id === H.rhythmId && !x.loopId);
    if (it && !(d.ticks && d.ticks[it.id])) tickDay(d, it.id, new Date().toISOString());
  }
  function openHabitEditor(id, focus) {
    const H = id ? S.habits[id] : null;
    ['hTitle', 'hAnchor', 'hTiny', 'hAfter'].forEach(k => { const el = $(k); if (el) el.value = ''; });
    S.hEdit = { id: H ? H.id : '', title: H ? String(H.title || '') : '', anchor: H ? cleanAnchor(H.anchor) : '', tiny: H ? cleanTiny(H.tiny) : '', after: H ? trimEnd(H.after) : '', when: H ? String(H.when || '') : '' };
    S.hArm = null; if (S.add === 'habit') S.add = '';
    if (S.view !== 'checkin') go('checkin'); else render();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const sec = $('habitSec'); if (sec) sec.scrollIntoView({ block: 'start' });
      const f = focus && $(focus); if (f) { try { f.focus({ preventScroll: true }); } catch (e) { /* focus is a nicety */ } }
    }));
  }
  const fieldText = btn => { const box = btn && btn.closest('.linkbox'); const inp = box && box.querySelector('input'); return inp ? String(inp.value || '').trim().slice(0, 600) : ''; };
  function addInbox(doc) {
    if (!S.db) return Promise.reject({ code: 'unavailable' });
    return S.db.collection('inbox').add(Object.assign({ at: new Date().toISOString(), day: todayYMD(), handled: false }, doc));
  }
  /* Today's one-tap answers about the day itself live in checkins/<date>, made on the first tap. */
  function setCheckin(patch) {
    if (!S.db) return;
    const date = todayYMD(); const cur = S.checkins[date] || null; const now = new Date().toISOString();
    const next = Object.assign({ date: date }, cur || {}, patch, { updatedAt: now }); delete next.id;
    S.checkins[date] = next; schedule();
    wq('checkins/' + date, () => (cur ? S.db.doc('checkins/' + date).update(Object.assign({}, patch, { updatedAt: now })) : S.db.doc('checkins/' + date).set(next)))
      .catch(e => { if (cur) S.checkins[date] = cur; else delete S.checkins[date]; schedule(); saveFail(e); });
  }
  function tickDay(d, itemId, val) {
    const nd = Object.assign({}, d, { ticks: Object.assign({}, d.ticks || {}, { [itemId]: val }) });
    S.days = S.days.map(x => (x.date === d.date ? nd : x)); schedule();
    wq('days/' + d.date, () => S.db.doc('days/' + d.date).update({ ticks: { [itemId]: val } })).catch(e => { S.days = S.days.map(x => (x.date === d.date ? d : x)); schedule(); saveFail(e); });
  }
  /* Saving a reading also ticks today's "take a reading" item, when the list has one. */
  function tickReadingItem() {
    const d = latest(); if (!d || d.date !== todayYMD()) return;
    const ids = cfgList('rhythm').filter(x => x && x.reading).map(x => x.id);
    const it = (d.today || []).find(x => ids.indexOf(x.id) >= 0 && !x.loopId && !(d.ticks && d.ticks[x.id]));
    if (it) tickDay(d, it.id, new Date().toISOString());
  }
  function answerAsk(A, value) {
    const undoAsk = patchDoc('asks', A.id, { status: 'answered', answer: value, answeredAt: new Date().toISOString() });
    if (!undoAsk) return;
    let undoLoop = null;
    const fx = typeof value === 'string' && Array.isArray(A.effects) ? A.effects.find(x => x && x.when === value) : null;
    if (fx && A.loopId && S.loops[A.loopId]) {
      if (fx.loop === 'done') undoLoop = patchDoc('loops', A.loopId, { status: 'done', doneAt: new Date().toISOString(), doneVia: 'answer' });
      else if (fx.loop === 'open' || fx.loop === 'waiting' || fx.loop === 'dropped') undoLoop = patchDoc('loops', A.loopId, { status: fx.loop });
    }
    toast('Noted. Thank you.', () => { undoAsk(); if (undoLoop) undoLoop(); });
  }
  /* The habit editor's words, read from its fields and tidied; null, with a nudge, when a part is missing. */
  function habitWords(E) {
    [['title', 'hTitle'], ['anchor', 'hAnchor'], ['tiny', 'hTiny'], ['after', 'hAfter']].forEach(p => { const el = $(p[1]); if (el) E[p[0]] = el.value; });
    const tiny = cleanTiny(E.tiny).slice(0, 200), anchor = cleanAnchor(E.anchor).slice(0, 160), after = trimEnd(E.after).slice(0, 120);
    const title = (trimEnd(E.title) || tiny).slice(0, 120);
    if (!title) { toast('Say what the habit is first.'); const f = $('hTiny'); if (f) f.focus(); return null; }
    if (!anchor) { toast('Tie it to something that already happens: “After…”'); const f = $('hAnchor'); if (f) f.focus(); return null; }
    return { title: title, anchor: anchor, tiny: tiny || title, after: after, when: E.when || '' };
  }
  const closeEditor = () => { if (S.hEdit && S.hEdit.from === 'add') S.add = ''; S.hEdit = null; schedule(); };
  /* A remove or stop link asks for a second tap within five seconds. */
  function armM(k) { S.mArm = k; schedule(); setTimeout(() => { if (S.mArm === k) { S.mArm = null; schedule(); } }, 5000); }

  const ACT = {
    nav(id) { go(id); },
    area(id) { S.openAreas[id] = true; go('life'); requestAnimationFrame(() => requestAnimationFrame(() => { const el = $('area-' + id); if (el) el.scrollIntoView({ block: 'start' }); })); },
    openarea(id) { S.openAreas[id] = !S.openAreas[id]; schedule(); },
    morecoming() { S.allComing = !S.allComing; schedule(); },
    toggle(id) { S.openLoops[id] = !S.openLoops[id]; schedule(); },
    older() { if (S.dayIdx < S.days.length - 1) { S.dayIdx++; schedule(); } },
    newer() { if (S.dayIdx > 0) { S.dayIdx--; schedule(); } },
    script() { S.scriptOpen = !S.scriptOpen; schedule(); },
    applink(id, btn) {
      const box = btn && btn.closest('.linkbox'); const inp = box && box.querySelector('input'); const v = inp ? inp.value : '';
      if (window.LandingApp && window.LandingApp.link && window.LandingApp.link(v)) { toast('Linked. Opening your page…'); return; }
      S.linkMiss = true; schedule();
    },
    appcopy() { if (window.LandingApp && window.LandingApp.joinLink) copyLink(window.LandingApp.joinLink()); },
    appstay() { try { localStorage.setItem('tl.stay', '1'); } catch (e) { /* it will ask again next time */ } schedule(); },
    copylink() { const app = S.appInfo || {}; const url = safeAppUrl(app.url); if (url && /^[A-Za-z0-9_-]{43}$/.test(String(app.key || ''))) copyLink(url + '#join=' + app.key); },
    appsync() { if (window.LandingApp) { toast('Checking…'); window.LandingApp.sync().then(() => { toast('Up to date.'); schedule(); }); } },
    appunlink() {
      if (!window.LandingApp) return;
      if (!S.unlinkArm) { S.unlinkArm = true; schedule(); setTimeout(() => { if (S.unlinkArm) { S.unlinkArm = false; schedule(); } }, 5000); return; }
      window.LandingApp.unlink();
    },
    swap() {
      const d = latest(); if (!d || !d.oneThing || S.dayIdx !== 0) return;
      const ch = oneChoice(d, true); if (!ch.alts.length) return;
      const next = (ch.at + 1) % (ch.alts.length + 1);
      S.scriptOpen = false;
      setCheckin({ swappedTo: next ? altKey(ch.alts[next - 1]) : '', swappedAt: new Date().toISOString() });
    },
    handoff(id) {
      /* words already typed in this task's box, or in its line's box on today's list, go along as his note */
      const it = S.view === 'today' && S.itemTell ? ((latest() || {}).today || []).find(x => x.id === S.itemTell && x.loopId === id) : null;
      const box = S.handTell[id] ? $('hf-' + S.view + '-' + id) : it ? $('tf-' + it.id) : null; const note = box ? box.value.trim().slice(0, 600) : '';
      if (patchHand(id, Object.assign({ status: 'asked', askedAt: new Date().toISOString(), changes: '' }, note ? { note: note } : {}))) {
        delete S.handTell[id]; if (it) S.itemTell = ''; toast('Handed to Claude. It comes back with the next edition.');
      }
    },
    handback(id) { if (patchHand(id, { status: 'cancelled', cancelledAt: new Date().toISOString() })) { delete S.handNote[id]; toast('Taken back. It\'s yours again.'); } },
    handnoteopen(id) { S.handNote[id] = true; schedule(); },
    handnote(id, btn) { if (patchHand(id, { note: fieldText(btn) })) { delete S.handNote[id]; toast('Note saved.'); } },
    handshow(id) { S.handOpen[id] = !S.handOpen[id]; schedule(); },
    handcopy(id) {
      const h = hand(S.loops[id]); const t = h && h.result ? String(h.result.body || h.result.summary || '') : ''; if (!t) return;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast('Copied.')).catch(() => toast('Couldn\'t copy from here. Press and hold the text instead.'));
      else toast('Couldn\'t copy from here. Press and hold the text instead.');
    },
    handseen(id) {
      const L = S.loops[id]; const h = hand(L); if (!h) return; const now = new Date().toISOString();
      const fin = !!(h.result && h.result.finishes) && L.status !== 'done';
      if (patchHand(id, { status: 'seen', seenAt: now }, fin ? { status: 'done', doneAt: now, doneVia: 'handoff' } : null)) toast(fin ? landedMsg() : 'Good. It stays with the loop if you want it again.');
    },
    handfixopen(id) { S.handFix[id] = true; schedule(); focusField('hf-' + S.view + '-' + id); },
    handtellopen(id) { S.handTell[id] = !S.handTell[id]; schedule(); if (S.handTell[id]) focusField('hf-' + S.view + '-' + id); },
    handtell(id, btn) {
      const v = fieldText(btn); if (!v) { toast('Say what should change first.'); return; }
      if (patchHand(id, { status: 'asked', askedAt: new Date().toISOString(), changes: v })) { delete S.handTell[id]; toast(TELL_SENT); }
    },
    /* The Edit link on a task's row: open the row with the box ready. A task with work already back gets its "Change something" box. */
    tellrow(id) {
      const L = S.loops[id]; const h = hand(L); if (!L) return;
      S.openLoops[id] = true;
      if (h && h.result && typeof h.result === 'object' && (h.status === 'ready' || h.status === 'cant' || h.status === 'seen')) S.handFix[id] = true; else S.handTell[id] = true;
      schedule(); focusField('hf-' + S.view + '-' + id);
    },
    telltoday(id) { S.itemTell = S.itemTell === id ? '' : id; schedule(); if (S.itemTell) focusField('tf-' + id); },
    tellitem(id, btn) {
      const v = fieldText(btn); if (!v) { toast('Say what should change first.'); return; }
      const d = latest(); const it = d && Array.isArray(d.today) ? d.today.filter(x => x.id === id)[0] : null; if (!it || S.dayIdx !== 0) return;
      const L = it.loopId && S.loops[it.loopId];
      if (canTellLoop(L)) { if (patchHand(L.id, { status: 'asked', askedAt: new Date().toISOString(), changes: v })) { S.itemTell = ''; toast(TELL_SENT); } return; }
      addInbox({ kind: 'capture', text: tellPrefix(it) + v, ref: tellRef(d, it) }).then(() => { S.itemTell = ''; schedule(); toast(TELL_SENT); }).catch(saveFail);
    },
    handfix(id, btn) {
      const v = fieldText(btn); if (!v) { toast('Say what should change first.'); return; }
      if (patchHand(id, { status: 'asked', askedAt: new Date().toISOString(), changes: v })) { delete S.handFix[id]; toast('Sent back to Claude.'); }
    },
    hgo() {
      /* With nothing to pick from, go straight to writing one. */
      if (S.db && !S.hEdit && !habitList().some(x => x.status === 'idea' || x.status === 'paused' || x.status === 'building')) { openHabitEditor('', 'hTitle'); return; }
      go('checkin'); requestAnimationFrame(() => requestAnimationFrame(() => { const el = $('habitSec'); if (el) el.scrollIntoView({ block: 'start' }); }));
    },
    hquiet() { try { localStorage.setItem('tl.hquiet', todayYMD()); } catch (e) { /* it shows again next time */ } render(); },
    hwhy() { S.hWhy = !S.hWhy; schedule(); },
    hday(id, b) {
      const H = S.habits[id]; if (!H || !b || !S.db) return;
      const v = b.dataset.val === 'yes' || b.dataset.val === 'no' ? b.dataset.val : ''; const t = todayYMD(); const d = validYMD(b.dataset.day) ? b.dataset.day : t;
      if (d > t) return;
      habitDay(H, d, v);
      if (d === t) habitToRhythm(H, v === 'yes');
      if (v === 'yes') toast(d === t ? 'Done for today.' : 'Noted.');
    },
    hdot(id, b) {
      const H = S.habits[id]; const d = b && b.dataset.day; if (!H || !S.db || !validYMD(d) || d > todayYMD()) return;
      const cur = hSay(H, d); const v = cur === '' ? 'yes' : cur === 'yes' ? 'no' : '';
      habitDay(H, d, v);
      if (d === todayYMD()) habitToRhythm(H, v === 'yes');
    },
    hmiss(id, b) { const v = (b && b.dataset.val) || ''; if (MISSES.some(m => m[0] === v)) saveHabit(id, { miss: { [todayYMD()]: v } }, 'Noted.', true); },
    hfeel(id, b) { const v = (b && b.dataset.val) || ''; if (FEELS.some(f => f[0] === v)) saveHabit(id, { feel: { [todayYMD()]: v } }, 'Noted.', true); },
    hfine(id) { saveHabit(id, { adjustOn: todayYMD() }, 'Kept as it is.'); },
    hsmaller(id) { openHabitEditor(id, 'hTiny'); },
    hmove(id) { openHabitEditor(id, 'hAnchor'); },
    hedit(id) { openHabitEditor(id, id ? '' : 'hTitle'); },
    hcancel() { closeEditor(); },
    hwhen(v) { if (S.hEdit) { S.hEdit.when = S.hEdit.when === v ? '' : v; schedule(); } },
    hanchor(text, b) {
      if (!S.hEdit || !text) return;
      S.hEdit.anchor = text; const w = (b && b.dataset.val) || ''; if (w) S.hEdit.when = w;
      const i = $('hAnchor'); if (i) i.value = text;
      schedule();
    },
    hsave() {
      const E = S.hEdit; if (!E || !S.db) return;
      const words = habitWords(E); if (!words) return;
      const t = todayYMD(); const H = E.id ? S.habits[E.id] : null; const title = words.title;
      if (H && H.status === 'building') saveHabit(H.id, Object.assign(words, { adjustOn: t }), 'Saved.');
      else {
        habitList().filter(x => x.status === 'building').forEach(x => saveHabit(x.id, { status: 'paused', pausedOn: t }));
        if (H) saveHabit(H.id, Object.assign(words, { status: 'building', startedOn: t }), 'Started. The page asks once a day.');
        else {
          const id = (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'habit') + '-' + Math.random().toString(36).slice(2, 6);
          const doc = Object.assign({ area: '', why: '', status: 'building', startedOn: t, days: {}, updatedAt: new Date().toISOString(), by: 'page' }, words);
          S.habits[id] = Object.assign({ id: id }, doc);
          wq('habits/' + id, () => S.db.doc('habits/' + id).set(doc)).then(() => toast('Started. The page asks once a day.')).catch(e => { delete S.habits[id]; schedule(); saveFail(e); });
        }
      }
      closeEditor();
    },
    /* A new habit kept for later: paused, never started, so it waits its turn with the run's ideas. */
    hlater() {
      const E = S.hEdit; if (!E || !S.db) return;
      const words = habitWords(E); if (!words) return;
      const t = todayYMD(); const H = E.id ? S.habits[E.id] : null;
      if (H) saveHabit(H.id, words, 'Saved for later.');
      else {
        const id = (words.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'habit') + '-' + Math.random().toString(36).slice(2, 6);
        const doc = Object.assign({ area: '', why: '', status: 'paused', pausedOn: t, days: {}, updatedAt: new Date().toISOString(), by: 'page' }, words);
        S.habits[id] = Object.assign({ id: id }, doc);
        wq('habits/' + id, () => S.db.doc('habits/' + id).set(doc)).then(() => toast('Saved for later. It waits under One habit at a time.')).catch(e => { delete S.habits[id]; schedule(); saveFail(e); });
      }
      closeEditor();
    },
    /* ----- Add to The Landing ----- */
    addopen(kind) {
      if (S.hEdit && S.hEdit.from === 'add') S.hEdit = null;
      if (!kind || S.add === kind) { S.add = ''; schedule(); return; }
      S.add = kind; S.mArm = null;
      if (kind === 'reminder') S.addR = { due: todayYMD(), time: '', repeat: '' };
      if (kind === 'check') S.addC = { ans: 'yesno', freq: 'daily', days: [] };
      if (kind === 'other') S.addO = '';
      if (kind === 'habit') {
        ['hTitle', 'hAnchor', 'hTiny', 'hAfter'].forEach(k => { const el = $(k); if (el) el.value = ''; });
        S.hEdit = { id: '', title: '', anchor: '', tiny: '', after: '', when: '', from: 'add' }; S.hArm = null;
      }
      schedule(); focusField({ reminder: 'arTitle', check: 'acLabel', habit: 'hTitle', other: 'aoText' }[kind]);
    },
    addgo(kind) {
      go('checkin'); if (kind) ACT.addopen(kind);
      requestAnimationFrame(() => requestAnimationFrame(() => { const el = $('addSec'); if (el) el.scrollIntoView({ block: 'start' }); }));
    },
    arday(d) { if (!validYMD(d)) return; S.addR.due = d; const i = $('arDue'); if (i) i.value = d; schedule(); },
    arpart(p) { S.addR.time = S.addR.time === p ? '' : p; const i = $('arTime'); if (i) i.value = ''; schedule(); },
    arrep(r) { S.addR.repeat = r === 'once' ? '' : r; schedule(); },
    remsave() {
      if (!S.db) return;
      const ti = $('arTitle'); const title = ti ? ti.value.trim().replace(/\s+/g, ' ').slice(0, 150) : '';
      if (!title) { toast('Say what the reminder is first.'); if (ti) ti.focus(); return; }
      const R = S.addR; const di = $('arDue'); const due = di && validYMD(di.value) ? di.value : R.due;
      if (!validYMD(due)) { toast('Pick a day for it.'); return; }
      if (due < todayYMD()) { toast('That day has passed. Pick today or later.'); return; }
      const tm = $('arTime'); const time = tm && /^\d{2}:\d{2}$/.test(tm.value) ? tm.value : (PARTS.some(p => p[0] === R.time) ? R.time : '');
      const repeat = REPEATS.some(r => r[0] === R.repeat) ? R.repeat : '';
      const said = whenText(due, time) + (repeat ? ', ' + repeatText(repeat).toLowerCase() : '');
      addInbox({ kind: 'capture', text: 'Reminder: ' + title + ' (' + fShort.format(asDate(due)) + (time ? ', ' + partSay(time) : '') + (repeat ? ', ' + repeatText(repeat).toLowerCase() : '') + ')', ref: 'add/reminder', value: JSON.stringify({ t: title, due: due, time: time, repeat: repeat }) })
        .then(() => { if (ti) ti.value = ''; S.add = ''; schedule(); toast('Set for ' + said + '.'); }).catch(saveFail);
    },
    acans(v) { if (!ANSWERS.some(a => a[0] === v)) return; S.addC.ans = v; schedule(); if (v === 'own') focusField('acOwn'); },
    acfreq(v) { S.addC.freq = v; if (v === 'pick' && !S.addC.days.length) S.addC.days = [dowOf(todayYMD())]; schedule(); },
    acday(v) { const n = Number(v); if (!(n >= 0 && n <= 6)) return; const d = S.addC.days; const i = d.indexOf(n); if (i >= 0) d.splice(i, 1); else d.push(n); schedule(); },
    checksave() {
      if (!S.db) return;
      const li = $('acLabel'); const label = li ? li.value.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
      if (!label) { toast('Write the question first.'); if (li) li.focus(); return; }
      const C = S.addC; let words;
      if (C.ans === 'own') {
        const o = $('acOwn'); words = String(o ? o.value : '').split(',').map(s => s.trim().replace(/\s+/g, ' ').slice(0, 20)).filter(Boolean).slice(0, 4);
        if (words.length < 2) { toast('Give two to four answers, with commas between.'); if (o) o.focus(); return; }
      } else words = (ANSWERS.find(a => a[0] === C.ans) || ANSWERS[0])[2];
      const used = {};
      const options = words.map((w, i) => { let v = w.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 16) || String(i + 1); if (used[v]) v += '-' + (i + 1); used[v] = true; return { v: v, t: w }; });
      const days = C.freq === 'weekdays' ? [1, 2, 3, 4, 5] : C.freq === 'pick' ? C.days.slice().sort() : [];
      if (C.freq === 'pick' && !days.length) { toast('Pick at least one day.'); return; }
      const id = 'c-' + (label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'check') + '-' + Math.random().toString(36).slice(2, 6);
      let def = { id: id, label: label, options: options, days: days };
      while (JSON.stringify(def).length > 400 && def.label.length > 20) def = Object.assign({}, def, { label: def.label.slice(0, -10) });
      addInbox({ kind: 'capture', text: 'New check-in: ' + label + ' (' + words.join(' / ') + '; ' + daysText(days) + ')', ref: 'add/check', value: JSON.stringify(def) })
        .then(() => { if (li) li.value = ''; S.add = ''; schedule(); toast(onToday(def) ? 'Added. It’s in Right now, just below.' : 'Added. It shows on ' + daysText(days) + '.'); }).catch(saveFail);
    },
    aohint(v) { S.addO = S.addO === v ? '' : v; schedule(); },
    othersave() {
      if (!S.db) return;
      const ta = $('aoText'); const words = ta ? ta.value.trim().slice(0, 600) : '';
      if (!words) { toast('Say what you’d like first.'); if (ta) ta.focus(); return; }
      const hint = HINTS.find(x => x[0] === S.addO);
      addInbox({ kind: 'capture', text: 'New for The Landing' + (hint ? ' (' + hint[1].toLowerCase() + ')' : '') + ': ' + words, ref: 'add/other', value: hint ? hint[0] : '' })
        .then(() => { if (ta) ta.value = ''; S.add = ''; S.addO = ''; schedule(); toast('Sent. The next pass builds it, ' + nextPassText() + '.'); }).catch(saveFail);
    },
    /* The box beside a reminder on Today. A filed one is a loop; one still waiting gets an "I finished" note tied to it. */
    remtick(id) {
      if (!S.db) return;
      const L = S.loops[id];
      if (L && L.kind === 'reminder') {
        const r = reminders().find(x => x.id === id);
        if (r && r.done) setLoop(id, { status: 'open', doneAt: '' }, 'Back on.');
        else setLoop(id, { status: 'done', doneAt: new Date().toISOString(), doneVia: 'page' }, 'Done.', true);
        return;
      }
      const x = S.inbox.find(n => n.id === id && n.ref === 'add/reminder'); if (!x) return;
      const marks = S.inbox.filter(n => n.ref === 'add/done/' + id);
      if (marks.length) { marks.forEach(n => { S.db.doc('inbox/' + n.id).delete().catch(saveFail); }); return; }
      addInbox({ kind: 'capture', text: 'I finished: ' + String(addVal(x).t || '').slice(0, 200) + ' (a reminder)', ref: 'add/done/' + id }).then(() => toast('Done.')).catch(saveFail);
    },
    mrem(id) {
      if (!S.db) return;
      if (S.mArm !== 'rem:' + id) { armM('rem:' + id); return; }
      S.mArm = null;
      if (S.loops[id]) { setLoop(id, { status: 'dropped', droppedAt: new Date().toISOString() }, 'Reminder removed.', true); return; }
      const docs = S.inbox.filter(n => n.id === id || n.ref === 'add/done/' + id);
      Promise.all(docs.map(n => S.db.doc('inbox/' + n.id).delete())).then(() => toast('Reminder removed.')).catch(saveFail);
    },
    mstop(id) {
      if (!S.db) return;
      if (S.mArm !== 'chk:' + id) { armM('chk:' + id); return; }
      S.mArm = null;
      if (S.inbox.some(n => n.id === id && n.ref === 'add/check')) { S.db.doc('inbox/' + id).delete().then(() => toast('Removed.')).catch(saveFail); return; }
      const c = cfgList('checkin').find(x => x && x.id === id); if (!c) return;
      addInbox({ kind: 'capture', text: 'Stop asking: ' + String(c.label || id), ref: 'add/stopcheck', value: id }).then(() => toast('It won’t be asked again.')).catch(saveFail);
    },
    mdel(id) {
      if (!S.db) return;
      if (S.mArm !== 'del:' + id) { armM('del:' + id); return; }
      S.mArm = null; S.db.doc('inbox/' + id).delete().then(() => toast('Removed.')).catch(saveFail);
    },
    remall() { S.remAll = !S.remAll; schedule(); },
    hstart(id) {
      const H = S.habits[id]; if (!H || !S.db) return; const B = building(); const t = todayYMD();
      if (B && B.id !== id && S.hArm !== 'start:' + id) { S.hArm = 'start:' + id; schedule(); setTimeout(() => { if (S.hArm === 'start:' + id) { S.hArm = null; schedule(); } }, 6000); return; }
      S.hArm = null;
      if (B && B.id !== id) saveHabit(B.id, { status: 'paused', pausedOn: t });
      saveHabit(id, { status: 'building', startedOn: t }, 'Started. The page asks once a day.');
    },
    hpause(id) { saveHabit(id, { status: 'paused', pausedOn: todayYMD() }, 'Paused. Its record is kept.', true); },
    hdrop(id) {
      if (S.hArm !== 'drop:' + id) { S.hArm = 'drop:' + id; schedule(); setTimeout(() => { if (S.hArm === 'drop:' + id) { S.hArm = null; schedule(); } }, 5000); return; }
      S.hArm = null; saveHabit(id, { status: 'dropped', droppedOn: todayYMD() }, 'Let go.', true);
    },
    hkeep(id) { if (saveHabit(id, { status: 'kept', keptOn: todayYMD() }, 'Built. It stays in your days from here on.', true)) ACT.hgo(); },
    hwait(id) { saveHabit(id, { keepAskedOn: todayYMD() }, 'Fine. It keeps building.'); },
    hsugyes(id) {
      const H = S.habits[id]; const g = hSug(H); if (!g) return;
      const p = { suggestAnswered: g.on, adjustOn: todayYMD() }; if (g.anchor) p.anchor = cleanAnchor(g.anchor); if (g.tiny) p.tiny = cleanTiny(g.tiny);
      saveHabit(id, p, 'Changed.', true);
    },
    hsugno(id) { const g = hSug(S.habits[id]); if (g) saveHabit(id, { suggestAnswered: g.on }, 'Kept as it was.'); },
    done(id) { S.dropArm = null; setLoop(id, { status: 'done', doneAt: new Date().toISOString(), doneVia: 'page' }, landedMsg(), true); },
    still(id) { setLoop(id, { status: 'open' }, 'Kept on the list.', true); },
    pass(id) { const L = S.loops[id]; if (!L) return; setLoop(id, { snoozeUntil: addDays(todayYMD(), 1), passes: (Number(L.passes) || 0) + 1, passedOn: todayYMD() }, 'Set down for today.', true); },
    unpass(id) { const L = S.loops[id]; if (!L) return; setLoop(id, { snoozeUntil: '', passes: Math.max(0, (Number(L.passes) || 1) - 1), passedOn: '' }); },
    drop(id) {
      if (S.dropArm !== id) { S.dropArm = id; schedule(); setTimeout(() => { if (S.dropArm === id) { S.dropArm = null; schedule(); } }, 5000); return; }
      S.dropArm = null; setLoop(id, { status: 'dropped', droppedAt: new Date().toISOString() }, S.loops[id] && S.loops[id].kind === 'reminder' ? 'Reminder removed.' : 'Let go.', true);
    },
    reopen(id) { setLoop(id, { status: 'open', doneAt: '', snoozeUntil: '' }, 'Back on the list.'); },
    block(id, b) {
      const v = (b && b.dataset.val) || ''; if (!BLOCKS.some(x => x[0] === v)) return;
      const t = todayYMD();
      if (v === 'unneeded') setLoop(id, { status: 'dropped', droppedAt: new Date().toISOString(), blocker: v, blockerOn: t }, 'Let go.', true);
      else if (v === 'waiting') setLoop(id, { status: 'waiting', blocker: v, blockerOn: t }, 'Moved to Waiting on someone else.', true);
      else setLoop(id, { blocker: v, blockerOn: t }, 'Noted.', true);
    },
    step(id, b) {
      const L = S.loops[id]; const sid = (b && b.dataset.val) || ''; if (!L || !sid) return;
      const was = !!(L.stepTicks && L.stepTicks[sid]);
      patchDoc('loops', id, { stepTicks: Object.assign({}, L.stepTicks || {}, { [sid]: was ? false : new Date().toISOString() }) });
    },
    mksteps(id) {
      const h = S.help[id]; const L = S.loops[id]; if (!h || !L) return;
      const st = parseSteps(h.text); if (st.length < 2) { toast('Couldn\'t find steps in that.'); return; }
      const tag = 'p' + Date.now().toString(36);
      setLoop(id, { steps: st.map((t, i) => ({ id: tag + i, text: t })), stepsBy: 'page' }, 'Checklist made. Tick as you go.');
    },
    tick(itemId) {
      const d = day(); if (!d || !S.db) return;
      const it = (d.today || []).find(x => x.id === itemId); if (!it) return;
      if (it.loopId && S.loops[it.loopId]) { const L = S.loops[it.loopId]; if (L.status === 'done') ACT.reopen(L.id); else ACT.done(L.id); return; }
      const was = !!(d.ticks && d.ticks[itemId]);
      tickDay(d, itemId, was ? false : new Date().toISOString());
      const B = building(); if (!was && B && B.rhythmId === itemId && d.date === todayYMD() && hSay(B, d.date) !== 'yes') habitDay(B, d.date, 'yes');
    },
    wmove(itemId, b) {
      const d = latest(); const k = (b && b.dataset.val) || ''; if (!d || !S.db || S.dayIdx !== 0) return;
      const W = workoutOf((d.today || []).find(x => x.id === itemId)); if (!W || W.keys.indexOf(k) < 0) return;
      const tk = d.ticks || {}; const on = !tk[k];
      tickDay(d, k, on ? new Date().toISOString() : false);
      /* one move counts, and none left takes it back */
      if (on ? !tk[itemId] : tk[itemId] && !W.keys.some(x => x !== k && tk[x])) ACT.tick(itemId);
    },
    wtick(itemId) {
      if (!S.db || !S.weekId) return;
      const wid = S.weekId; const items = weekItems(); if (!items.some(x => x.id === itemId)) return;
      const cur = S.week; const val = cur && cur.ticks && cur.ticks[itemId] ? false : new Date().toISOString(); const now = new Date().toISOString();
      const next = Object.assign({ week: wid, items: items }, cur || {}, { ticks: Object.assign({}, (cur && cur.ticks) || {}, { [itemId]: val }), updatedAt: now });
      S.week = next; schedule();
      wq('weeks/' + wid, () => (cur ? S.db.doc('weeks/' + wid).update({ ticks: { [itemId]: val }, updatedAt: now }) : S.db.doc('weeks/' + wid).set(Object.assign({}, next, { madeBy: 'page' }))))
        .catch(e => { S.week = cur; schedule(); saveFail(e); });
    },
    check(key, b) {
      if (!key) return; const val = (b && b.dataset.val) || '';
      const v = checkin()[key] === val ? '' : val;
      setCheckin({ [key]: v, [key + 'At']: new Date().toISOString() });
    },
    checkskip() { S.cSkip = todayYMD(); try { localStorage.setItem('tl.cskip', S.cSkip); } catch (e) { /* it asks again the next time the page opens */ } schedule(); },
    answer(value) {
      const d = day(); if (!d || !d.question || !S.db) return;
      const nd = Object.assign({}, d, { question: Object.assign({}, d.question, { answered: value, answeredAt: new Date().toISOString() }) });
      S.days = S.days.map(x => (x.date === d.date ? nd : x)); schedule();
      wq('days/' + d.date, () => S.db.doc('days/' + d.date).update({ question: { answered: value, answeredAt: new Date().toISOString() } })).catch(saveFail);
      addInbox({ kind: 'answer', ref: d.question.id || '', text: d.question.text || '', value: value }).catch(() => {});
    },
    ans(id, b) { const A = S.asks[id]; if (!A || !b) return; const o = (Array.isArray(A.options) ? A.options : [])[Number(b.dataset.val)]; if (o == null) return; answerAsk(A, String(o)); },
    pick(id, b) { if (!b) return; const m = Object.assign({}, S.multi[id] || {}); const i = b.dataset.val; m[i] = !m[i]; S.multi[id] = m; schedule(); },
    ansmulti(id) {
      const A = S.asks[id]; if (!A) return; const m = S.multi[id] || {};
      const vals = (Array.isArray(A.options) ? A.options : []).filter((o, i) => m[i]).map(String);
      const inp = $('ans-' + id); const other = inp ? inp.value.trim().slice(0, 300) : ''; if (other) vals.push(other);
      if (!vals.length) { toast('Pick at least one, or skip it.'); return; }
      if (inp) inp.value = ''; delete S.multi[id]; answerAsk(A, vals);
    },
    anstext(id) {
      const A = S.asks[id]; const inp = $('ans-' + id); if (!A || !inp) return;
      const v = inp.value.trim().slice(0, 300); if (!v) { inp.focus(); return; }
      inp.value = ''; answerAsk(A, v);
    },
    skipask(id) { const undo = patchDoc('asks', id, { status: 'skipped', skippedOn: todayYMD() }); if (undo) toast('Skipped.', undo); },
    reask(id) { if (patchDoc('asks', id, { status: 'open', answer: '', answeredAt: '', showOn: '' })) toast('Back in your questions.'); },
    askall() { S.askAll = !S.askAll; schedule(); },
    knowall() { S.knowAll = !S.knowAll; schedule(); },
    readall() { S.readAll = !S.readAll; schedule(); },
    openhealth() { openHealth(); },
    ringday(id) { S.hDay = S.hDay === id ? '' : id; schedule(); },          // a day on the Health card (hday is the habit's Done today)
    lok(id) { if (patchDoc('learned', id, { ok: true, okOn: todayYMD() })) toast('Good. Kept.'); },
    lno(id) { patchDoc('learned', id, { ok: false, okOn: todayYMD(), correction: '' }); },
    fixsave(id) {
      const inp = $('fix-' + id); const v = inp ? inp.value.trim().slice(0, 300) : ''; if (!v) { if (inp) inp.focus(); return; }
      inp.value = ''; if (patchDoc('learned', id, { correction: v })) toast('Thanks. It gets fixed in the next edition.');
    },
    fbsave() {
      const inp = $('fbText'); const v = inp ? inp.value.trim().slice(0, 300) : ''; if (!v) { if (inp) inp.focus(); return; }
      inp.value = ''; setCheckin({ feedbackNote: v });
      addInbox({ kind: 'capture', text: 'About this page: ' + v }).then(() => toast('Thanks. Noted for the next edition.')).catch(saveFail);
    },
    addreading() {
      if (!S.db) return;
      const num = id => { const el = $(id); const v = el ? el.value.trim().replace(',', '.') : ''; return v === '' ? null : Number(v); };
      const sys = num('rSys'), dia = num('rDia'), pulse = num('rPulse'), wt = num('rWt');
      const off = (v, lo, hi) => v != null && !(v >= lo && v <= hi);
      if ((sys == null) !== (dia == null)) { toast('Blood pressure needs both numbers.'); return; }
      if (sys == null && wt == null && pulse == null) { toast('Type a reading first.'); if ($('rSys')) $('rSys').focus(); return; }
      if (off(sys, 50, 280) || off(dia, 30, 200) || off(pulse, 25, 250) || off(wt, 50, 800)) { toast('One of those numbers looks mistyped.'); return; }
      const doc = { at: new Date().toISOString(), day: todayYMD(), by: 'page' };
      if (sys != null) { doc.sys = Math.round(sys); doc.dia = Math.round(dia); }
      if (pulse != null) doc.pulse = Math.round(pulse);
      if (wt != null) doc.weight = Math.round(wt * 10) / 10;
      S.db.collection('readings').add(doc).then(() => {
        ['rSys', 'rDia', 'rPulse', 'rWt'].forEach(i => { if ($(i)) $(i).value = ''; }); toast('Saved.'); tickReadingItem();
        const B = building(); if (B && B.reading && hSay(B, todayYMD()) !== 'yes') habitDay(B, todayYMD(), 'yes');   // a habit that is "take a reading" is done by taking one
        schedule();
      }).catch(saveFail);
    },
    delreading(id) {
      const r = S.readings.find(x => x.id === id); if (!r || !S.db) return;
      S.db.doc('readings/' + id).delete().then(() => toast('Removed.', () => { const c = Object.assign({}, r); delete c.id; S.db.collection('readings').add(c).catch(saveFail); })).catch(saveFail);
    },
    copyreadings() {
      const t = S.readings.slice().reverse().map(r => readingWhen(r) + ': ' + readingText(r)).join('\n');
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Copied.')).catch(() => toast('Couldn\'t copy from here.'));
      else toast('Couldn\'t copy from here.');
    },
    pickagain() { S.pickAgain = true; schedule(); },
    picknext(id) {
      if (!S.db) return;
      S.pickAgain = false;
      const L = id ? S.loops[id] : null;
      const doc = { loopId: L ? L.id : '', title: L ? L.title : '', forDate: addDays(todayYMD(), 1), pickedAt: new Date().toISOString(), by: 'page' };
      const old = S.next; S.next = doc; schedule();
      wq('meta/next', () => S.db.doc('meta/next').set(doc)).then(() => toast(L ? 'Tomorrow starts with that one.' : 'The Landing will pick.')).catch(e => { S.next = old; schedule(); saveFail(e); });
    },
    chip(text) {
      const ta = $('capText'); if (!ta || !text) return;
      ta.value = text + ' ' + ta.value.replace(CHIP_RE, '').replace(/^\s+/, '');
      ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) { /* caret is a nicety */ }
    },
    capture() {
      const ta = $('capText'); const text = ta.value.trim(); if (!text) { ta.focus(); return; }
      if (S.listening && S.dict) S.dict.stop().catch(() => {});
      addInbox({ kind: 'capture', text: text.slice(0, 4000) }).then(() => { ta.value = ''; toast('Got it. It gets filed with the next edition.'); }).catch(saveFail);
    },
    uncap(id) { if (S.db) S.db.doc('inbox/' + id).delete().catch(saveFail); },
    n2c(key) {
      S.n2c = key; render();
      if (key) { const ta = $(n2cId(key)); if (ta) { try { ta.focus({ preventScroll: true }); ta.scrollIntoView({ block: 'nearest' }); } catch (e) { /* focus is a nicety */ } } }
    },
    n2csend(key) {
      const ta = $(n2cId(key)); const words = ta ? ta.value.trim() : ''; if (!words) { if (ta) ta.focus(); return; }
      const meta = S.n2cMeta[key] || { title: key, subject: '', view: S.view };
      const text = ('About "' + meta.title + '" on ' + (VIEW_NAME[meta.view] || meta.view) + ': ' + words).slice(0, 4000);
      addInbox({ kind: 'capture', text, value: meta.subject || '', ref: 'note/' + key }).then(() => {
        if (ta) ta.value = ''; S.n2c = ''; render();
        toast(window.LandingApp ? 'Sent. Claude reads it at the next pass, and the answer shows here.' : 'Sent. Claude reads it at the next pass, about 8:10 or 1:10, and answers right here.');
      }).catch(saveFail);
    },
    n2cseen(id) {
      if (!S.db || !id) return;
      S.n2cSeen[id] = true; render();
      addInbox({ kind: 'answer', text: '', value: '', ref: 'seen/' + id }).catch(e => { delete S.n2cSeen[id]; render(); saveFail(e); });
    },
    addloop() {
      const t = $('newTitle'); const title = t.value.trim(); if (!title || !S.db) { t.focus(); return; }
      const id = (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'loop') + '-' + Math.random().toString(36).slice(2, 6);
      const now = new Date().toISOString();
      const doc = { title: title, area: $('newArea').value, status: 'open', why: '', firstStep: '', minutes: null, due: '', kind: 'task', weight: 3, source: 'added by you', since: todayYMD(), offered: 0, lastOffered: '', snoozeUntil: '', doneAt: '', updatedAt: now, by: 'page' };
      S.loops[id] = Object.assign({ id: id }, doc); t.value = ''; schedule();
      wq('loops/' + id, () => S.db.doc('loops/' + id).set(doc)).then(() => toast('Added. The next edition gives it a first step.')).catch(e => { delete S.loops[id]; schedule(); saveFail(e); });
    },
    /* ----- Social ----- */
    sodid(id) { soMark(id, 'done'); },
    solater(id) { soMark(id, 'later'); },
    soundo(id) { soTap({ ['so_' + id]: '' }); },
    sotick(id) { if (soSaid(id) === 'done') soTap({ ['so_' + id]: '' }); else soMark(id, 'done'); },
    soswap() { const T = soToday(), n = T.round[(T.at + 1) % T.round.length]; if (n && n !== T.x) soTap({ sop: n.p.id }); },
    sopick(id) { if (!soPeople()[id]) return; soTap({ sop: id }); window.scrollTo(0, 0); },
    sowords() { const T = soToday(); if (!T.x) return; S.soWord = { id: T.p.id, n: (S.soWord.id === T.p.id ? S.soWord.n : 0) + 1 }; schedule(); },
    socopy() { const T = soToday(); if (!T.x) return; soCopy(soWord(T)); soTap({}); },
    /* The phone's own share list, with these words in it. Josh picks the app and the person, changes the words, and sends. */
    soshare() {
      const T = soToday(); if (!T.x) return; const text = soWord(T);
      navigator.share({ text: text }).catch(e => { if (!e || e.name !== 'AbortError') soCopy(text); }); soTap({});
    },
    sostep(id, b) {
      const sid = (b && b.dataset.val) || ''; if (!sid) return; const was = String(checkin()['sos_' + id] || '').split(',').filter(Boolean);
      soTap({ ['sos_' + id]: (was.indexOf(sid) >= 0 ? was.filter(x => x !== sid) : was.concat(sid)).join(',') });
    },
    sonoteopen(key) { S.soNote = key; schedule(); focusField(key); },
    sonote(id, btn) {
      const p = soPeople()[id]; if (!p) return; const v = fieldText(btn).slice(0, 300);
      if (!v && !p.note) { toast('Write it first.'); return; }
      const box = btn.closest('.linkbox').querySelector('input'); box.value = ''; S.soNote = '';
      soTap({ ['son_' + id]: v }); toast(v ? 'Kept. You’ll see it next time.' : 'Cleared.');
    },
    soopen(id) { S.soOpen[id] = !S.soOpen[id]; schedule(); },
    soperson(id) { S.soWho = S.soWho === id ? '' : id; S.soNote = ''; schedule(); },
    soevery(id, b) { const n = Number(b && b.dataset.val); if (SO_EVERY.some(x => x[0] === n)) soTap({ ['soe_' + id]: n }); },
    sohow(id, b) { const v = (b && b.dataset.val) || ''; if (SO_HOW.some(x => x[0] === v)) soTap({ ['soh_' + id]: v }); },
    sorest(id) { soTap({ ['sor_' + id]: addDays(todayYMD(), 30) }); S.soOpen.away = true; toast('Resting for a month.', () => soTap({ ['sor_' + id]: '' })); },
    sooff(id) { soTap({ ['sox_' + id]: 'yes' }); S.soOpen.away = true; toast('Off the list. Nothing about them is lost.', () => soTap({ ['sox_' + id]: '' })); },
    soback(id) { soTap({ ['sor_' + id]: '', ['sox_' + id]: '' }); toast('Back on the list.'); },
    soaddopen() { S.soAdd = S.soAdd ? null : { c: soCircles()[0].id, e: 30, h: 'text' }; schedule(); if (S.soAdd) focusField('soName'); },
    soaddset(v) { const m = /^([ceh]):(.+)$/.exec(v); if (!m || !S.soAdd) return; S.soAdd[m[1]] = m[1] === 'e' ? Number(m[2]) : m[2]; schedule(); },
    soadd(x, btn) {
      const name = fieldText(btn).replace(/\s+/g, ' ').slice(0, 60), A = S.soAdd; if (!A || !S.db) return;
      if (!name) { toast('Write a name first.'); focusField('soName'); return; }
      const id = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'person') + '-' + Math.random().toString(36).slice(2, 6);
      btn.closest('.linkbox').querySelector('input').value = ''; S.soAdd = null; S.soOpen[A.c] = true;
      soTap({ ['soa_' + id]: JSON.stringify({ n: name, c: A.c, e: A.e, h: A.h }) }); toast(name + ' is on your list.', () => soTap({ ['soa_' + id]: '' }));
    },
    help(id) { startHelp(id); },
    hidehelp(id) { delete S.help[id]; schedule(); },
    copyhelp(id) { const h = S.help[id]; if (h && navigator.clipboard) navigator.clipboard.writeText(h.text).then(() => toast('Copied.')).catch(() => toast('Couldn\'t copy from here.')); },
    speak() { speakDay(); }
  };

  function go(view) {
    if (!isView(view)) view = 'today';
    S.view = view; S.dropArm = null;
    try { if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view); } catch (e) { /* hash is a convenience only */ }
    render(); window.scrollTo(0, 0);
  }

  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const fn = ACT[b.dataset.act]; if (fn) fn(b.dataset.id || '', b);
  });
  /* Enter in a one-line field presses the button beside it. */
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Enter' || !ev.target || ev.target.tagName !== 'INPUT') return;
    const lb = ev.target.closest('.linkbox'); if (lb) { const go = lb.querySelector('button[data-act]'); if (go) { ev.preventDefault(); go.click(); } return; }
    const he = ev.target.closest('.hedit'); if (he) { const go = he.querySelector('button[data-act="hsave"]'); if (go) { ev.preventDefault(); go.click(); } return; }
    const scope = ev.target.closest('.ask, .know, .add') || ev.target.closest('section'); if (!scope) return;
    const btn = scope.querySelector('button[data-act="anstext"], button[data-act="ansmulti"], button[data-act="fixsave"], button[data-act="fbsave"], button[data-act="addloop"], button[data-act="addreading"], button[data-act="remsave"], button[data-act="checksave"]');
    if (btn) { ev.preventDefault(); btn.click(); }
  });
  /* The habit editor keeps what is typed in S.hEdit, so a repaint never loses or resurrects a word. */
  document.addEventListener('input', ev => { const k = ev.target && ev.target.dataset && ev.target.dataset.h; if (k && S.hEdit) S.hEdit[k] = ev.target.value; });
  /* The reminder form's day and time boxes keep the chips beside them in step. */
  const onWhen = ev => { const r = ev.target && ev.target.dataset && ev.target.dataset.r; if (r && S.addR && S.addR[r] !== ev.target.value) { S.addR[r] = ev.target.value; schedule(); } };
  document.addEventListener('input', onWhen); document.addEventListener('change', onWhen);
  window.addEventListener('hashchange', () => { const v = location.hash.replace('#', ''); if (v && v !== S.view && isView(v)) { S.view = v; render(); } });

  /* ---------- Claude extras: help starting, reading aloud, speaking a note ---------- */
  async function startHelp(id) {
    const L = S.loops[id]; if (!L || !S.sample) return;
    if (S.help[id] && S.help[id].busy) return;
    S.help[id] = { text: 'Thinking…', busy: true }; schedule();
    const prompt = 'You are helping someone get started on something they have been putting off. ' +
      (S.config.helpContext ? String(S.config.helpContext) : 'They do best with one small concrete step, plain words, and no pressure.') + '\n\n' +
      'The task: ' + L.title + '\nWhy it matters: ' + (L.why || 'not recorded') + '\nSuggested first step: ' + (L.firstStep || 'not recorded') + (validYMD(L.due) ? '\nDue: ' + L.due : '') + '\n\n' +
      'Write, in plain text with no markdown:\n1) "Ten minutes, three steps:" then three numbered steps, one short sentence each, starting with the very first physical action.\n' +
      '2) If the task involves a message, an email or a call, a short draft to use, under the label "Words to use:". Warm, plain-spoken, a little informal. Use few dashes. Leave a bracketed blank for any fact you do not know; never invent names, numbers or dates.\n' +
      '3) One closing sentence of encouragement that is specific to this task and not cheesy.\nKeep the whole answer under 170 words.';
    try {
      const r = await S.sample(prompt, { modelTier: 'default', cache: false, onText: p => { if (S.help[id]) { S.help[id] = { text: p.text || 'Thinking…', busy: true }; schedule(); } } });
      S.help[id] = { text: (r && r.text) || '', busy: false };
    } catch (e) {
      if (e && e.code === 'not_granted') { S.sample = null; delete S.help[id]; }
      else S.help[id] = { text: e && e.code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : 'Couldn\'t reach Claude just now. Try again in a minute.', busy: false };
    }
    schedule();
  }

  function speakDay() {
    if (!S.tts) return;
    if (S.speaking) { try { S.tts.stop(); } catch (e) { /* already quiet */ } return; }
    const d = day(); if (!d) return;
    const parts = [d.long || '', d.nameTheDay || '', d.weather || ''];
    const one = d.oneThing && d.oneThing.title ? oneChoice(d, S.dayIdx === 0).o : null;
    if (one) parts.push('The one thing: ' + one.title + '. ' + (one.why || '') + ' First two minutes: ' + (one.firstStep || ''));
    const B = S.dayIdx === 0 ? building() : null; if (B) parts.push('Your one habit: ' + planText(B));
    const rm = S.dayIdx === 0 ? todaysReminders(d).filter(r => !r.done) : [];
    if (rm.length) parts.push('Reminders: ' + rm.map(r => (timeText(r.time) ? timeText(r.time) + ', ' : '') + r.title).join('. ') + '.');
    (d.today || []).forEach(it => parts.push((it.time ? it.time + ': ' : '') + it.title + '. ' + (it.note || '')));
    const text = parts.filter(Boolean).join(' ').slice(0, 1950);
    S.tts.speak(text).catch(e => { if (e && e.code === 'not_granted') { S.tts = null; schedule(); } });
  }

  function setupMic() {
    const b = $('micBtn'); if (!S.dict || !b) return;
    b.hidden = false;
    S.dict.onFinal(p => { const ta = $('capText'); ta.value = (ta.value ? ta.value.replace(/\s+$/, '') + ' ' : '') + (p.text || ''); });
    S.dict.onState(p => { S.listening = p.state === 'listening'; b.textContent = S.listening ? 'Stop' : 'Speak'; b.classList.toggle('on', S.listening); });
    b.addEventListener('click', () => {
      if (S.listening) { S.dict.stop().catch(() => {}); return; }
      S.dict.start().catch(e => { if (e && e.code === 'not_granted') b.hidden = true; });
    });
  }

  /* ---------- data ---------- */
  function got(snap) {
    if (!snap || !snap.metadata || !snap.metadata.fromCache) { S.got = true; S.slow = false; clearTimeout(S.timer); }
    schedule();
  }
  const rows = snap => snap.docs.map(d => Object.assign({ id: d.id }, d.data() || {}));

  /* ---------- carrying the page for the morning run (since December 9, 2026) ----------
     Claude's scheduled runs lost the tool that saved this page's database as files, and a run must never read the
     keys into its own log. So the run asks this page, with a document in jobs/, and the page does the carrying:
     - want "export": every collection below, gzipped and sealed to the run's one-time public key (ECDH P-256, then
       HKDF-SHA256 and AES-GCM), so only that run's sandbox can open it, and saved as a picture (a plain PNG holding
       three bytes to a pixel), because the run's tools hand pictures over as files. The job then names the picture.
     - want "apply": the documents the phone's taps changed, sealed by the run with the phone key, in a picture the
       run uploaded. They are written one at a time, meta/sync last, so taps count as brought in only once saved.
     Only inside Claude (never in the app), only for a job asked in the last 20 minutes, one page at a time (a lease).
     tools/landing_sync.py (ask, unpack, pack) is the run's side. Jobs and their pictures are cleared after a day. */
  const CARRY = ['areas', 'stars', 'loops', 'days', 'feeds', 'inbox', 'asks', 'learned', 'checkins', 'readings', 'weeks', 'habits', 'ring', 'meta'];
  const CARRY_FRESH = 20 * 60000, CARRY_KEEP = 24 * 3600000, SEG = /^[A-Za-z0-9_.~:@+-]{1,200}$/;
  const utf8 = s => new TextEncoder().encode(s);
  function b64u(u8) {
    let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    s = String(s || ''); const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
    const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u;
  }
  async function squeeze(u8, how, back) {
    const st = new Blob([u8]).stream().pipeThrough(back ? new DecompressionStream(how) : new CompressionStream(how));
    return new Uint8Array(await new Response(st).arrayBuffer());
  }
  const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  /* A picture that holds bytes: "LXP1", their length, then the bytes, three to a pixel, 512 pixels a row. */
  async function toPicture(bytes) {
    const W = 512, row = W * 3, body = new Uint8Array(8 + bytes.length);
    body.set(utf8('LXP1')); new DataView(body.buffer).setUint32(4, bytes.length); body.set(bytes, 8);
    const H = Math.ceil(body.length / row), raw = new Uint8Array(H * (row + 1));
    for (let y = 0; y < H; y++) raw.set(body.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
    const chunk = (type, data) => {
      const c = new Uint8Array(12 + data.length), v = new DataView(c.buffer);
      v.setUint32(0, data.length); c.set(utf8(type), 4); c.set(data, 8); v.setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)));
      return c;
    };
    const head = new Uint8Array(13), hv = new DataView(head.buffer); hv.setUint32(0, W); hv.setUint32(4, H); head[8] = 8; head[9] = 2;
    return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', await squeeze(raw, 'deflate')), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
  }
  function pictureBytes(rgb) {
    if (String.fromCharCode(rgb[0], rgb[1], rgb[2], rgb[3]) !== 'LXP1') throw new Error('the picture holds nothing from the run');
    const n = new DataView(rgb.buffer, rgb.byteOffset, rgb.byteLength).getUint32(4);
    if (8 + n > rgb.length) throw new Error('the picture is cut short');
    return rgb.slice(8, 8 + n);
  }
  async function pngPixels(buf) {
    const u8 = new Uint8Array(buf), v = new DataView(u8.buffer);
    if (u8.length < 8 || u8[0] !== 137 || u8[1] !== 80 || u8[2] !== 78 || u8[3] !== 71) throw new Error('not a picture');
    let i = 8, W = 0, H = 0; const idat = [];
    while (i + 12 <= u8.length) {
      const n = v.getUint32(i), t = String.fromCharCode(u8[i + 4], u8[i + 5], u8[i + 6], u8[i + 7]);
      if (t === 'IHDR') { W = v.getUint32(i + 8); H = v.getUint32(i + 12); if (u8[i + 16] !== 8 || u8[i + 17] !== 2 || u8[i + 20] !== 0) throw new Error('not the kind of picture the run makes'); }
      else if (t === 'IDAT') idat.push(u8.subarray(i + 8, i + 8 + n));
      else if (t === 'IEND') break;
      i += 12 + n;
    }
    const raw = await squeeze(new Uint8Array(await new Blob(idat).arrayBuffer()), 'deflate', true);
    const row = W * 3, out = new Uint8Array(row * H);
    for (let y = 0; y < H; y++) {
      const f = raw[y * (row + 1)], s = y * (row + 1) + 1, o = y * row;
      if (f > 4) throw new Error('unknown picture filter');
      for (let x = 0; x < row; x++) {
        const a = x >= 3 ? out[o + x - 3] : 0, b = y ? out[o - row + x] : 0, c = x >= 3 && y ? out[o - row + x - 3] : 0;
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        out[o + x] = (raw[s + x] + p) & 255;
      }
    }
    return out;
  }
  function imagePixels(url) {
    return new Promise((ok, no) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
          const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
          const px = g.getImageData(0, 0, c.width, c.height).data, out = new Uint8Array(c.width * c.height * 3);
          for (let i = 0, j = 0; i < px.length; i += 4) { out[j++] = px[i]; out[j++] = px[i + 1]; out[j++] = px[i + 2]; }
          ok(out);
        } catch (e) { no(e); }
      };
      img.onerror = () => no(new Error('the picture could not be loaded'));
      img.src = url;
    });
  }
  async function readPicture(id) {
    const url = '/_blob/' + encodeURIComponent(id);
    try {
      const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) throw new Error('answered ' + r.status);
      return pictureBytes(await pngPixels(await r.arrayBuffer()));
    } catch (e) { return pictureBytes(await imagePixels(url)); }   // where this frame may not fetch, a picture still loads
  }
  async function sealForRun(to, jobId, plain) {
    const sub = crypto.subtle, curve = { name: 'ECDH', namedCurve: 'P-256' };
    let theirs;
    try { theirs = await sub.importKey('raw', unb64u(to), curve, false, []); } catch (e) { throw new Error('the key in the job could not be read'); }
    const mine = await sub.generateKey(curve, true, ['deriveBits']);
    const hk = await sub.importKey('raw', await sub.deriveBits({ name: 'ECDH', public: theirs }, mine.privateKey, 256), 'HKDF', false, ['deriveKey']);
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await sub.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8('the-landing export v1') }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const ct = new Uint8Array(await sub.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(jobId) }, key, plain));
    const out = new Uint8Array(97 + ct.length);
    out.set(utf8('LXE1')); out.set(new Uint8Array(await sub.exportKey('raw', mine.publicKey)), 4); out.set(salt, 69); out.set(iv, 85); out.set(ct, 97);
    return out;
  }
  async function carryExport(db, assets, id, job) {
    if (!assets) throw new Error('this view cannot save files');
    if (typeof job.to !== 'string' || job.to.length > 200) throw new Error('the job has no key to seal to');
    const docs = [], cut = [];
    for (const col of CARRY) {
      let snap = await db.collection(col).limit(1000).get();
      if (snap.metadata && snap.metadata.fromCache) { await new Promise(r => setTimeout(r, 1500)); snap = await db.collection(col).limit(1000).get(); }
      if (snap.metadata && snap.metadata.fromCache) throw new Error(col + ' could not be read in full');
      if (snap.size >= 1000) cut.push(col);
      snap.docs.forEach(d => { if (d.exists) docs.push({ path: col + '/' + d.id, id: d.id, data: d.data() }); });
    }
    const bundle = { v: 1, job: id, at: new Date().toISOString(), docs, cut };
    const sealed = await sealForRun(job.to, id, await squeeze(utf8(JSON.stringify(bundle)), 'gzip'));
    const up = await assets.upload(await toPicture(sealed));
    return { asset: up.id, docs: docs.length, bytes: sealed.length, cut };
  }
  async function carryApply(db, assets, id, job) {
    const app = await db.doc('meta/app').get(), raw = app.exists && (app.data() || {}).key;
    if (!raw) throw new Error('the phone key is missing');
    const key = await crypto.subtle.importKey('raw', unb64u(raw), 'AES-GCM', false, ['decrypt']);
    const box = await readPicture(String(job.asset || ''));
    if (box.length < 17 || String.fromCharCode(box[0], box[1], box[2], box[3]) !== 'LXA1') throw new Error('the picture holds no changes');
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(4, 16), additionalData: utf8(id) }, key, box.subarray(16)); }
    catch (e) { throw new Error('the changes could not be opened with the phone key'); }
    const bundle = JSON.parse(new TextDecoder().decode(await squeeze(new Uint8Array(plain), 'gzip', true)));
    if (!bundle || bundle.job !== id || !Array.isArray(bundle.ops)) throw new Error('the changes answer a different job');
    const ops = bundle.ops.slice().sort((a, b) => ((a && a.path) === 'meta/sync') - ((b && b.path) === 'meta/sync'));
    let saved = 0; const skipped = [];
    for (const op of ops) {
      const p = String((op && op.path) || ''), parts = p.split('/');
      const fine = parts.length === 2 && parts.every(x => SEG.test(x) && x !== '.' && x !== '..') && CARRY.includes(parts[0]) && p !== 'meta/app' && p !== 'meta/github';
      if (!fine || !op.data || typeof op.data !== 'object' || Array.isArray(op.data)) { skipped.push(p.slice(0, 80)); continue; }
      const ref = db.doc(p);
      if (op.mode === 'merge' && op.patch && typeof op.patch === 'object' && !Array.isArray(op.patch)) {
        const now = await ref.get();   // changed since the export? keep that, and put the tapped fields in whole
        await ref.set(now.exists ? Object.assign({}, now.data(), op.patch) : op.data);
      } else await ref.set(op.data);   // "set", and "delete", whose data marks the document deleted so every view hides it
      saved++;
    }
    if (assets) assets.delete(String(job.asset)).catch(() => {});
    return { saved, skipped };
  }
  async function carryTidy(db, assets) {
    const snap = await db.collection('jobs').where('at', '<', new Date(Date.now() - CARRY_KEEP).toISOString()).limit(50).get();
    for (const d of snap.docs) {
      const j = d.data() || {}, a = j.want === 'export' ? j.result && j.result.asset : j.asset;
      if (a && assets) await assets.delete(String(a)).catch(() => {});
      await db.doc('jobs/' + d.id).delete().catch(() => {});
    }
  }
  async function carryJob(db, assets, id, j, holder) {
    if (!(Date.now() - Date.parse(j.at || '') < CARRY_FRESH) || (j.want !== 'export' && j.want !== 'apply')) return;
    const ref = db.doc('jobs/' + id);
    const lease = await ref.acquire({ holder, ttlMs: 180000 });
    if (!lease || !lease.acquired) return;
    const s = await ref.get(), cur = s.exists ? s.data() : null;
    if (!cur || cur.state !== 'asked') return;
    await ref.update({ state: 'working', startedAt: new Date().toISOString() });
    let end;
    try {
      end = { state: 'done', doneAt: new Date().toISOString(), result: cur.want === 'export' ? await carryExport(db, assets, id, cur) : await carryApply(db, assets, id, cur) };
    } catch (e) {
      end = { state: 'failed', doneAt: new Date().toISOString(), why: String((e && (e.message || e.code)) || 'unknown').slice(0, 300) };
    }
    await ref.update(end);
    console.info('The Landing: job', id, end.state, end.why || '');
    carryTidy(db, assets).catch(() => {});
  }
  async function carrier(db) {
    let assets = null;
    try { assets = await window.claude.use('assets'); } catch (e) { assets = null; }
    const holder = 'page-' + Math.random().toString(36).slice(2, 10), busy = new Set();
    db.collection('jobs').where('state', '==', 'asked').onSnapshot(snap => {
      snap.docs.forEach(d => {
        if (busy.has(d.id)) return;
        busy.add(d.id);
        carryJob(db, assets, d.id, d.data() || {}, holder).catch(e => console.warn('The Landing: job', d.id, (e && (e.code || e.message)) || e)).then(() => busy.delete(d.id));
      });
    }, () => {});
  }

  async function boot() {
    const v = location.hash.replace('#', ''); if (isView(v)) S.view = v;
    const wantHealth = v === 'health' && !!window.LandingApp;
    if (wantHealth) S.view = 'checkin';
    render();
    if (wantHealth) setTimeout(openHealth, 0); else setTimeout(healthQuiet, 0);
    const cl = window.claude;
    if (!cl || typeof cl.use !== 'function') { S.nodb = true; render(); return; }
    cl.use('tts').then(t => { if (!t) return; S.tts = t; try { t.onState(p => { S.speaking = p.state === 'speaking'; schedule(); }); } catch (e) { /* no state events */ } schedule(); }).catch(() => {});
    cl.use('dictation').then(d => { if (d) { S.dict = d; setupMic(); } }).catch(() => {});
    cl.use('sample').then(s => { if (s) { S.sample = s; schedule(); } }).catch(() => {});
    let db = null;
    try { db = await cl.use('db'); } catch (e) { db = null; }
    if (!db) { S.nodb = true; render(); return; }
    S.db = db;
    S.timer = setTimeout(() => { if (!S.got) { S.slow = true; schedule(); } }, 10000);
    const onErr = e => { S.err = (e && e.code) || 'unavailable'; clearTimeout(S.timer); schedule(); };
    db.collection('days').orderBy('date', 'desc').limit(10).onSnapshot(snap => { S.days = rows(snap).filter(x => validYMD(x.date)); if (S.dayIdx >= S.days.length) S.dayIdx = 0; got(snap); }, onErr);
    db.collection('loops').limit(800).onSnapshot(snap => { const m = {}; rows(snap).forEach(x => { m[x.id] = x; }); S.loops = m; S.gotLoops = true; got(snap); }, onErr);
    db.collection('feeds').onSnapshot(snap => { S.feeds = rows(snap); got(snap); }, () => {});
    db.collection('inbox').where('handled', '==', false).onSnapshot(snap => { S.inbox = rows(snap).filter(x => !x.deleted); got(snap); }, () => {});
    db.collection('areas').onSnapshot(snap => { S.areas = rows(snap).sort((a, b) => (a.order || 0) - (b.order || 0)); S.areaMap = {}; S.areas.forEach(a => { S.areaMap[a.id] = a; }); schedule(); }, () => {});
    db.collection('stars').onSnapshot(snap => { S.stars = rows(snap).sort((a, b) => (a.order || 0) - (b.order || 0)); schedule(); }, () => {});
    db.doc('meta/status').onSnapshot(s => { S.status = s.exists ? s.data() : null; schedule(); }, () => {});
    /* Check in: questions, the day's one-tap answers, readings, what the page has learned, this week's list, settings, tomorrow's pick. */
    db.collection('asks').limit(400).onSnapshot(snap => { const m = {}; rows(snap).forEach(x => { m[x.id] = x; }); S.asks = m; S.gotAsks = true; got(snap); }, () => {});
    db.collection('checkins').orderBy('date', 'desc').limit(14).onSnapshot(snap => { const m = {}; rows(snap).forEach(x => { const k = validYMD(x.id) ? x.id : x.date; if (validYMD(k)) m[k] = x; }); S.checkins = m; got(snap); }, () => {});
    db.collection('readings').orderBy('at', 'desc').limit(60).onSnapshot(snap => { S.readings = rows(snap).filter(x => !x.deleted); got(snap); }, () => {});
    if (!window.LandingApp) db.collection('ring').orderBy('day', 'desc').limit(21).onSnapshot(snap => { S.ring = rows(snap); schedule(); }, () => {});
    db.collection('learned').limit(200).onSnapshot(snap => { const m = {}; rows(snap).forEach(x => { m[x.id] = x; }); S.learned = m; got(snap); }, () => {});
    db.collection('habits').limit(200).onSnapshot(snap => { const m = {}; rows(snap).forEach(x => { m[x.id] = x; }); S.habits = m; S.gotHabits = true; got(snap); }, () => {});
    S.weekId = mondayOf(todayYMD());
    db.doc('weeks/' + S.weekId).onSnapshot(s => { S.week = s.exists ? s.data() : null; schedule(); }, () => {});
    db.doc('meta/config').onSnapshot(s => { S.config = (s.exists && s.data()) || {}; schedule(); }, () => {});
    db.doc('meta/next').onSnapshot(s => { S.next = s.exists ? s.data() : null; schedule(); }, () => {});
    db.doc('meta/prefs').onSnapshot(s => { S.prefs = (s.exists && s.data()) || {}; schedule(); }, () => {});
    /* Social: the list, and two months of check-ins, which hold every tap made there. Only an answer from the notes themselves
       counts as arrived, never an older copy kept by the browser, because the page writes back what it works out from them. */
    const sure = s => !(s.metadata && s.metadata.fromCache);
    db.doc('meta/social').onSnapshot(s => { S.social = (s.exists && s.data()) || null; if (sure(s)) S.gotSocial = true; schedule(); soFoldSoon(); }, () => {});
    db.collection('checkins').orderBy('date', 'desc').limit(60).onSnapshot(snap => { const m = {}; rows(snap).forEach(x => { if (validYMD(x.date)) m[x.date] = x; }); S.soDays = m; if (sure(snap)) S.gotSoDays = true; schedule(); soFoldSoon(); }, () => {});
    db.doc('meta/notes').onSnapshot(s => { S.notes = (s.exists && s.data()) || {}; schedule(); }, () => {});
    if (!window.LandingApp) db.doc('meta/app').onSnapshot(s => { S.appInfo = s.exists ? s.data() : null; schedule(); }, () => {});
    if (!window.LandingApp) carrier(db).catch(() => {});
  }
  window.addEventListener('landing-sync', schedule);
  setInterval(() => { if (!document.hidden) schedule(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  boot();
})();
