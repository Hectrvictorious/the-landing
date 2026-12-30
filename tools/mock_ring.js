/* A pretend COLMI ring, for testing the Health page in a browser with no ring and no Bluetooth.
   tools/test_health.py loads this before the page's own scripts. It answers the page the way a ring does (the same
   16-byte messages ring.js reads), invents a plausible few days of heart rate and steps, and stands in for the
   page's database so what would be sent to Claude can be checked. Options come from window.__MOCK_RING__:
     name            the ring's Bluetooth name (default R02_A1B2)
     unsupported     the ring connects but doesn't offer the COLMI channel
     endsEarly       the ring ends each live reading by itself after 20 messages
     ring2           a COLMI Ring 2: it warms up longer before a live reading, and measures only when the reading is
                     started the way its own app starts it (69 01 00, 69 03 25)
     o2Plain         with ring2: blood oxygen measures only when started the plain way (69 03 01)
     o2Never         blood oxygen never gives a number, only zeros
     noBig           no large-data channel (no sleep, no blood oxygen log)
     o2On            the ring already checks blood oxygen by itself (otherwise it says it doesn't)
     allOn           the ring already checks HRV, stress and skin temperature by itself (otherwise it says it doesn't)
     halfHourly      the ring logs heart rate every half hour instead of every five minutes
     noTemp          the ring has no temperature sensor: it says no to the temperature setting and log
     tempWay         how the ring sends its days of skin temperature. By default as the real rings do: each day as an
                     answer of its own, oldest first and today last. 'together': all days in one answer; 'finished':
                     today only when asked for it by itself; 'one': one day for each request, the oldest first
     noHrv           the ring's firmware has no HRV: it says no to the HRV setting and log
     keeps           how many days of heart rate, steps, stress and HRV the ring still has, today included (4 when not
                     said; the real rings keep 7)
     stressToday     asked for an earlier day's stress, the ring answers with today's
     cutShort        [day, times]: that day's heart rate (so many days ago) breaks off after ten of its messages, the
                     first so many times it is asked for
     ringFields      what The Landing's morning run takes besides the old fields (meta/config.ringFields), e.g. ['hrv']
     unlinked        the phone isn't linked to The Landing (Health should stay locked)
     remembered      Chrome already knows this ring (getDevices finds it)
     watch           Chrome's experimental web features are on (watchAdvertisements works)
     noGetDevices    they are off: Chrome can't look a ring up again (no getDevices)
     outOfRange      the ring starts out of range; window.__mockRange(true) brings it back
     noneFound       Chrome's list closes with no ring picked (asleep, or paired in the phone's Bluetooth settings)
   Nothing here is used by the real app. */
(() => {
  'use strict';
  const MODE = window.__MOCK_RING__ || {};
  const SERVICE = '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e', WRITE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e', NOTIFY = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
  const NAMED = { device_information: '0000180a-0000-1000-8000-00805f9b34fb', battery_service: '0000180f-0000-1000-8000-00805f9b34fb', heart_rate: '0000180d-0000-1000-8000-00805f9b34fb',
    firmware_revision_string: '00002a26-0000-1000-8000-00805f9b34fb', hardware_revision_string: '00002a27-0000-1000-8000-00805f9b34fb' };
  const norm = u => NAMED[u] || String(u).toLowerCase();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const pk = (cmd, data) => { const p = new Uint8Array(16); p[0] = cmd; (data || []).forEach((b, i) => { p[i + 1] = b & 255; }); let s = 0; for (let i = 0; i < 15; i++) s += p[i]; p[15] = s & 255; return p; };
  const bcd = n => ((Math.floor(n / 10) % 10) << 4) | (n % 10);
  const u32 = (p, at) => (p[at] | (p[at + 1] << 8) | (p[at + 2] << 16) | (p[at + 3] << 24)) >>> 0;
  const log = window.__ringLog = [];
  const state = window.__ringState = { settings: { enabled: true, minutes: MODE.halfHourly ? 30 : 5 }, o2: !!MODE.o2On, o2Writes: [], bigAsks: [], clock: null, continues: 0, starts: 0, stops: 0, finds: 0, liveStarts: [],
    hrv: !!MODE.allOn, stress: !!MODE.allOn, temp: !!MODE.allOn, autoWrites: [], heartAsks: [], stepAsks: [], hrvAsks: [], stressAsks: [] };
  const KEEPS = MODE.keeps || 4;

  /* a made-up day: asleep until 6:30, a walk at 7:30, ordinary the rest; nothing logged after "now" today */
  const dayStartLocal = off => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - off); return d; };
  function heartFor(off) {
    const now = new Date(), v = [];
    for (let i = 0; i < 288; i++) {
      const min = i * 5;
      if (off === 0 && min > now.getHours() * 60 + now.getMinutes()) { v.push(0); continue; }
      if (i % 17 === 3 || (MODE.halfHourly && i % 6)) { v.push(0); continue; }      // the odd missed reading
      let bpm = min < 390 ? 56 + ((i * 7) % 5) : min >= 450 && min < 490 ? 112 + ((i * 3) % 14) : 68 + ((i * 11) % 15);
      if (off === 1) bpm += 2;
      v.push(bpm);
    }
    return v;
  }
  function stepRowsFor(off) {
    const now = new Date(), d = dayStartLocal(off), rows = [];
    const slots = [[30, 900], [31, 1150], [32, 400], [48, 300], [49, 220], [70, 650], [71, 800], [84, 120]];
    slots.forEach(([slot, steps]) => {
      if (off === 0 && slot * 15 > now.getHours() * 60 + now.getMinutes()) return;
      const n = Math.max(20, steps - off * 50);
      rows.push({ slot: slot, steps: n, meters: Math.round(n * 0.74), cal: Math.round(n * 41) });
    });
    return { d: d, rows: rows };
  }

  /* a made-up night for each of the last two days: to bed at 11:10 PM, up at 6:50 AM, in stages that add up */
  const NIGHT = [[2, 40], [3, 55], [2, 30], [4, 25], [5, 5], [2, 60], [3, 40], [4, 30], [2, 45], [5, 10], [2, 40], [4, 40], [2, 40]];
  function sleepPacket() {
    const days = [];
    [1, 0].forEach(ago => {
      const st = NIGHT.map(([k, m]) => [k, Math.max(1, m - ago * 5)]);
      const start = 23 * 60 + 10, end = start + st.reduce((a, x) => a + x[1], 0) - 1440;
      days.push([ago, 4 + st.length * 2, start & 255, start >> 8, end & 255, end >> 8].concat(...st));
    });
    const body = [days.length].concat(...days);
    return new Uint8Array([0xbc, 0x27, body.length & 255, body.length >> 8, 0x12, 0x34].concat(body));
  }
  /* the ring's own blood oxygen checks: one low and high an hour, at night only; nothing yet for later today */
  function oxygenPacket() {
    const body = [];
    const nowH = new Date().getHours();
    [1, 0].forEach(ago => {
      body.push(ago);
      for (let h = 0; h < 24; h++) {
        const on = h < 7 && (ago > 0 || h < nowH);
        body.push(on ? 94 + (h % 2) : 0, on ? 97 + (h % 3 === 0 ? 1 : 0) : 0);
      }
    });
    return new Uint8Array([0xbc, 0x2a, body.length & 255, body.length >> 8, 0x56, 0x78].concat(body));
  }

  /* stress and HRV, one reading every half hour from midnight; nothing yet for later today. Stress is low at night,
     middling by day, with a busy hour at 2 PM; HRV is higher at night. */
  const nowHalf = () => { const n = new Date(); return Math.floor((n.getHours() * 60 + n.getMinutes()) / 30); };
  function halfValues(kind, off) {
    const v = [];
    for (let i = 0; i < 48; i++) {
      if (off === 0 && i >= nowHalf()) { v.push(0); continue; }
      if (kind === 'stress') v.push(i < 14 ? 18 + (i % 5) : i === 28 || i === 29 ? 72 : 38 + (i % 9));
      else v.push(i < 14 ? 52 + (i % 6) - off : 34 + (i % 7));
    }
    return v;
  }
  function sendHalves(cmd, v, ago) {
    send(pk(cmd, [0, 5, 30]));
    send(pk(cmd, [1, ago].concat(v.slice(0, 12))));
    for (let n = 2; n <= 4; n++) send(pk(cmd, [n].concat(v.slice(12 + (n - 2) * 13, 12 + (n - 1) * 13))));
  }
  /* skin temperature, on the hour and at half past: about 34 °C at night and 33 by day (r = (°C - 20) * 10). Each day is
     50 bytes, as on the real rings: how many days ago, 30 (the minutes between readings), and 48 readings. "ask" is the
     last byte of the request: 255 for every day the ring keeps, or a number of days ago. */
  function tempAnswers(ask) {
    const day = ago => [ago, 30].concat(Array.from({ length: 48 }, (_, half) => (ago === 0 && half >= nowHalf() ? 0 : half < 14 ? 140 + (half % 3) : 130 + (half % 4))));
    const kept = [3, 2, 1, 0].filter(ago => ago <= ask);
    const days = MODE.tempWay === 'one' ? kept.slice(0, 1) : MODE.tempWay === 'finished' && ask ? kept.filter(ago => ago) : kept;
    const bodies = MODE.tempWay === 'together' ? [[].concat(...days.map(day))] : days.map(day);
    return bodies.map(body => new Uint8Array([0xbc, 0x25, body.length & 255, body.length >> 8, 0x9a, 0xbc].concat(body)));
  }

  /* ---------- the Bluetooth objects ---------- */
  class Char extends EventTarget {
    constructor(uuid, props, text) { super(); this.uuid = uuid; this.properties = props; this.value = null; this.text = text; }
    async startNotifications() { return this; }
    async stopNotifications() { return this; }
    async readValue() { const b = new TextEncoder().encode(this.text || ''); return new DataView(b.buffer); }
    async writeValueWithoutResponse(v) {
      const u = new Uint8Array(v.buffer.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)); await wait(3);
      if (!device.gatt.connected) throw new DOMException('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError');      // as Chrome does
      ring.receive(u);
    }
    async writeValueWithResponse(v) { return this.writeValueWithoutResponse(v); }
    async writeValue(v) { return this.writeValueWithoutResponse(v); }
  }
  const tx = new Char(WRITE, { write: true, writeWithoutResponse: true, notify: false });
  const rx = new Char(NOTIFY, { write: false, writeWithoutResponse: false, notify: true });
  /* the large-data channel: a request goes in whole, and each answer comes back in pieces of 20 bytes */
  const BIG_S = 'de5bf728-d711-4e47-af26-65e3012a5dc7', BIG_W = 'de5bf72a-d711-4e47-af26-65e3012a5dc7', BIG_N = 'de5bf729-d711-4e47-af26-65e3012a5dc7';
  const bigRx = new Char(BIG_N, { write: false, writeWithoutResponse: false, notify: true });
  const bigTx = new Char(BIG_W, { write: true, writeWithoutResponse: true, notify: false });
  bigTx.writeValueWithoutResponse = async v => {
    const u = new Uint8Array(v.buffer.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength));
    log.push('big out ' + Array.from(u, b => b.toString(16).padStart(2, '0')).join(' '));
    state.bigAsks.push(Array.from(u));
    await wait(3);
    const kind = u[0] === 0xbc ? u[1] : 0;
    const answers = kind === 0x27 ? [sleepPacket()] : kind === 0x2a ? [oxygenPacket()] : kind === 0x25 && !MODE.noTemp ? tempAnswers(u[6]) : [];
    for (const whole of answers) for (let i = 0; i < whole.length; i += 20) {
      const piece = whole.slice(i, i + 20);
      outQ = outQ.then(async () => { await wait(4); if (!device.gatt.connected) return; bigRx.value = new DataView(piece.buffer); bigRx.dispatchEvent(new Event('characteristicvaluechanged')); });
    }
  };
  const service = (uuid, chars) => ({ uuid: uuid, isPrimary: true, async getCharacteristic(c) { const k = norm(c); if (chars[k]) return chars[k]; throw new DOMException('No Characteristics matching UUID found in Service.', 'NotFoundError'); } });
  const SERVICES = {};
  if (!MODE.unsupported) SERVICES[SERVICE] = service(SERVICE, { [WRITE]: tx, [NOTIFY]: rx });
  if (!MODE.unsupported && !MODE.noBig) SERVICES[BIG_S] = service(BIG_S, { [BIG_W]: bigTx, [BIG_N]: bigRx });
  SERVICES[NAMED.device_information] = service(NAMED.device_information, {
    [NAMED.firmware_revision_string]: new Char(NAMED.firmware_revision_string, { read: true }, 'RY02_3.00.06_240523'),
    [NAMED.hardware_revision_string]: new Char(NAMED.hardware_revision_string, { read: true }, 'RY02_V3.0')
  });
  let outQ = Promise.resolve();
  function send(p) {
    outQ = outQ.then(async () => {
      await wait(4);
      if (!device.gatt.connected) return;
      log.push('in  ' + Array.from(p, b => b.toString(16).padStart(2, '0')).join(' '));
      rx.value = new DataView(p.buffer);
      rx.dispatchEvent(new Event('characteristicvaluechanged'));
    });
  }

  /* ---------- the ring's side of the conversation ---------- */
  /* A live reading: after one start the ring sends a message every quarter second (the real ones, every half second)
     until it is told to stop: zeros while it warms up, then readings. Any start, even a "continue" (69 xx 03) for a
     reading already under way, begins again from the warm-up, as the real rings do. The COLMI Ring 2 warms up for
     about 15 seconds (heart rate) and 25 (blood oxygen); here 16 and 24 messages, so 4 and 6 seconds. */
  const live = { kind: 0, left: 0, n: 0, timer: 0 };
  let noteTimer = 0, stepsToday = 0;
  function stopAll() { clearInterval(live.timer); live.kind = 0; clearInterval(noteTimer); }
  function startLive(kind, sub) {
    state.starts++; state.liveStarts.push([kind, sub]);
    if (sub === 3) state.continues++;
    clearInterval(live.timer);
    const warm = MODE.ring2 ? (kind === 1 ? 16 : 24) : (kind === 1 ? 3 : 2);
    const asItsAppAsks = !(kind === 3 && MODE.o2Never) && (!MODE.ring2 || (kind === 1 ? sub === 0 : sub === (MODE.o2Plain ? 1 : 0x25)));
    live.kind = kind; live.left = MODE.endsEarly ? 20 : Infinity; live.n = 0;
    live.timer = setInterval(() => {
      if (!live.kind || live.left <= 0) { clearInterval(live.timer); live.kind = 0; return; }
      live.left--; live.n++;
      const v = !asItsAppAsks || live.n <= warm ? 0 : kind === 1 ? 70 + (live.n % 7) : 96 + (live.n % 3);
      if (kind === 1) send(pk(105, [1, 0, v]));
      else if (kind === 3) send(pk(105, [3, 0, v, v ? 1 : 0]));
    }, 250);
  }
  const ring = {
    receive(p) {
      log.push('out ' + Array.from(p, b => b.toString(16).padStart(2, '0')).join(' '));
      switch (p[0]) {
        case 1: state.clock = Array.from(p.slice(1, 8)); send(pk(1)); send(pk(47, [0xf1])); break;
        case 3: send(pk(3, [64, 0])); send(pk(115, [12, 64, 0])); break;
        case 22:
          if (p[1] === 1) send(pk(22, [1, state.settings.enabled ? 1 : 2, state.settings.minutes]));
          else { state.settings = { enabled: p[2] === 1, minutes: p[3] }; send(pk(22, [2])); }
          break;
        case 21: {
          const want = u32(p, 1);
          const t = dayStartLocal(0), today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / 1000;
          const off = Math.round((today - want) / 86400);
          state.heartAsks.push(off);
          if (off < 0 || off >= KEEPS) { send(pk(21, [255])); break; }
          const v = heartFor(off);
          const cut = MODE.cutShort && MODE.cutShort[0] === off && state.heartAsks.filter(x => x === off).length <= MODE.cutShort[1];
          send(pk(21, [0, 24, 5]));
          send(pk(21, [1, want & 255, (want >>> 8) & 255, (want >>> 16) & 255, (want >>> 24) & 255].concat(v.slice(0, 9))));
          for (let k = 2; k < (cut ? 10 : 24); k++) send(pk(21, [k].concat(v.slice(9 + (k - 2) * 13, 9 + (k - 1) * 13).concat(new Array(13).fill(0)).slice(0, 13))));
          break;
        }
        case 67: {
          const off = p[1]; state.stepAsks.push(off);
          if (off >= KEEPS) { send(pk(67, [255])); break; }
          const x = stepRowsFor(off);
          if (!x.rows.length) { send(pk(67, [255])); break; }
          send(pk(67, [0xf0, x.rows.length, 1]));
          x.rows.forEach((r, i) => {
            const c = Math.round(r.cal / 10);
            send(pk(67, [bcd(x.d.getFullYear() % 100), bcd(x.d.getMonth() + 1), bcd(x.d.getDate()), r.slot, i, x.rows.length, c & 255, c >> 8, r.steps & 255, r.steps >> 8, r.meters & 255, r.meters >> 8]));
          });
          if (off === 0) stepsToday = x.rows.reduce((a, r) => a + r.steps, 0);
          break;
        }
        case 44:
          if (p[1] === 1) send(pk(44, [1, state.o2 ? 1 : 0]));
          else { state.o2 = p[2] === 1; state.o2Writes.push(p[2]); send(pk(44, [2, p[2]])); }
          break;
        case 54: case 56:
          if (p[0] === 56 && MODE.noHrv) { send(pk(p[0] | 128)); break; }
          if (p[1] === 1) send(pk(p[0], [1, state[p[0] === 54 ? 'stress' : 'hrv'] ? 1 : 0]));
          else { state[p[0] === 54 ? 'stress' : 'hrv'] = p[2] === 1; state.autoWrites.push([p[0], p[2]]); send(pk(p[0], [2, p[2]])); }
          break;
        case 58:
          if (MODE.noTemp || p[1] !== 3) { send(pk(58 | 128)); break; }
          if (p[2] === 1) send(pk(58, [3, 1, state.temp ? 1 : 0]));
          else { state.temp = p[3] === 1; state.autoWrites.push([58, p[3]]); send(pk(58, [3, 2, p[3]])); }
          break;
        case 55: {
          state.stressAsks.push(p[1]);
          const off = MODE.stressToday ? 0 : p[1];
          if (off >= KEEPS) { send(pk(55, [255])); break; }
          sendHalves(55, halfValues('stress', off), off);
          break;
        }
        case 57: {
          if (MODE.noHrv) { send(pk(57 | 128)); break; }
          const off = u32(p, 1); state.hrvAsks.push(off);
          if (off >= KEEPS) { send(pk(57, [255])); break; }
          sendHalves(57, halfValues('hrv', off), off);
          break;
        }
        case 105: startLive(p[1], p[2]); break;
        case 106: state.stops++; clearInterval(live.timer); live.kind = 0; send(pk(106)); break;
        case 80: state.finds++; send(pk(80, [0x55, 0xaa])); break;
        default: send(pk(p[0] | 128));
      }
    }
  };

  const device = new EventTarget();
  device.id = 'mock-ring-1';
  device.name = MODE.name || 'R02_A1B2';
  let inRange = !MODE.outOfRange;
  window.__mockRange = v => { inRange = !!v; };
  window.__watches = 0;
  if (MODE.watch) {
    /* a ring in range and not connected says it is there a few times a second */
    device.watchAdvertisements = async opts => {
      window.__watches++;
      const signal = opts && opts.signal;
      const t = setInterval(() => {
        if (signal && signal.aborted) { clearInterval(t); return; }
        if (inRange && !device.gatt.connected) device.dispatchEvent(new Event('advertisementreceived'));
      }, 300);
      if (signal) signal.addEventListener('abort', () => clearInterval(t));
    };
  }
  const server = { device: device, connected: true, async getPrimaryService(u) { const s = SERVICES[norm(u)]; if (s) return s; throw new DOMException('No Services matching UUID found in Device.', 'NotFoundError'); } };
  device.gatt = {
    connected: false, device: device,
    async connect() {
      if (!inRange) { await wait(400); throw new DOMException('Connection failed for unknown reason.', 'NetworkError'); }
      await wait(40); this.connected = true;
      clearInterval(noteTimer);
      noteTimer = setInterval(() => { stepsToday += 3; const m = Math.round(stepsToday * 0.74), k = Math.round(stepsToday * 41); send(pk(115, [18, stepsToday >> 16, stepsToday >> 8, stepsToday, k >> 16, k >> 8, k, m >> 16, m >> 8, m])); }, 1500);
      return server;
    },
    disconnect() { if (!this.connected) return; this.connected = false; stopAll(); device.dispatchEvent(new Event('gattserverdisconnected')); }
  };
  window.__mockDrop = () => device.gatt.disconnect();
  window.__mockWalkAway = () => { inRange = false; device.gatt.disconnect(); };
  window.__btRequests = [];
  const bt = {
    async getAvailability() { return true; },
    async requestDevice(opts) {
      window.__btRequests.push(JSON.parse(JSON.stringify(opts))); await wait(20);
      if (MODE.noneFound) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');
      return device;
    },
    async getDevices() { return MODE.remembered ? [device] : []; }
  };
  if (MODE.noGetDevices) delete bt.getDevices;     // Chrome's Experimental Web Platform features are off
  Object.defineProperty(navigator, 'bluetooth', { value: bt, configurable: true });

  /* the page's database, standing in for The Landing's sealed channel */
  const sent = window.__sent = [];
  const fakeDb = { doc: path => ({
    set: async d => { sent.push({ path: path, data: JSON.parse(JSON.stringify(d)) }); },
    get: async () => { const v = path === 'meta/config' && MODE.ringFields ? { ringFields: MODE.ringFields } : undefined; return { exists: v !== undefined, data: () => v }; }
  }) };
  let real = null;
  Object.defineProperty(window, 'claude', {
    configurable: true,
    get() { return { use: async n => (n === 'db' ? (MODE.unlinked ? null : fakeDb) : real && real.use ? real.use(n) : null) }; },
    set(v) { real = v; }
  });
})();
