#!/usr/bin/env node
/* Checks site/ring.js against messages recorded from real rings, taken from the tests and notes of colmi_r02_client
   (https://github.com/tahnok/colmi_r02_client, MIT licence), and one from a COLMI Ring 2 (see that check for where it
   was published). Run: node tools/test_ring.js
   The ring keeps local time, so these run in a fixed time zone (set below) to give the same answer anywhere. */
'use strict';
if (process.env.TZ !== 'America/New_York') {
  const r = require('child_process').spawnSync(process.execPath, [__filename], { stdio: 'inherit', env: Object.assign({}, process.env, { TZ: 'America/New_York' }) });
  process.exit(r.status === null ? 1 : r.status);
}
const assert = require('assert');
const Ring = require('../site/ring.js');
const bytes = s => Uint8Array.from(Buffer.from(s, 'latin1'));
const same = (a, b) => assert.deepStrictEqual(Array.from(a), Array.from(b));
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('checksum is the sum of the first fifteen bytes', () => {
  same(Ring.build.battery(), [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3]);
  assert(Ring.checksumOk(bytes('\x03@\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00C')));
  assert(!Ring.checksumOk(bytes('\x03@\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00D')));
});

t('set time, in the phone\'s local time', () => {
  // the reference's recorded message for midnight, 1 January 2024
  same(Ring.build.setTime(new Date(2024, 0, 1, 0, 0, 0)), bytes('\x01$\x01\x01\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x00('));
  // 4:00 UTC that day is 23:00 the evening before in New York
  same(Ring.build.setTime(new Date('2024-01-01T04:00:00Z')).slice(0, 8), [1, 0x23, 0x12, 0x31, 0x23, 0x00, 0x00, 1]);
});

t('clock time goes there and back', () => {
  const d = new Date(2026, 11, 9, 7, 45, 0);
  assert.strictEqual(Ring.clock(d), Date.UTC(2026, 11, 9, 7, 45, 0));
  assert.strictEqual(Ring.fromClock(Ring.clock(d)).getTime(), d.getTime());
  assert.strictEqual(Ring.clock(new Date(2026, 6, 4)) / 1000, Date.UTC(2026, 6, 4) / 1000);   // summer time too
});

t('what the ring says on its own', () => {
  // recorded: battery notices that arrived in the middle of other replies
  assert.deepStrictEqual(Ring.read.note(bytes('s\x0c\x15\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x94')), { kind: 12, battery: { level: 21, charging: false } });
  assert.deepStrictEqual(Ring.read.note(bytes('s\x0cd\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\xe4')), { kind: 12, battery: { level: 100, charging: true } });
  // the day's running totals: 12,345 steps, 456,700 calories (456.7 kcal), 9,012 m
  const live = Ring.packet(115, [18, 0x00, 0x30, 0x39, 0x06, 0xf7, 0xfc, 0x00, 0x23, 0x34]);
  assert.deepStrictEqual(Ring.read.note(live), { kind: 18, steps: 12345, kcal: 457, meters: 9012 });
  assert.deepStrictEqual(Ring.read.note(Ring.packet(115, [1])), { kind: 1 });
  same(Ring.build.find().slice(0, 4), [80, 0x55, 0xaa, 0]);
});

t('battery', () => {
  assert.deepStrictEqual(Ring.read.battery(bytes('\x03@\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00C')), { level: 64, charging: false });
});

t('live reading and live error', () => {
  // started the way the ring maker's app (QRing) starts them: heart rate 69 01 00 and blood oxygen 69 03 25, the bytes
  // the RingLife project verified on a COLMI Ring 2 (https://github.com/CristianPale/ringlife, docs/protocol.md)
  same(Ring.build.liveStart(Ring.LIVE.HEART_RATE), [105, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 106]);
  same(Ring.build.liveStart(Ring.LIVE.SPO2), Buffer.from('69032500000000000000000000000091', 'hex'));
  assert.strictEqual(Ring.build.liveContinue, undefined);     // nothing interrupts a reading: a ring hears it as a new start
  // the Ring 2's blood oxygen reading, in the layout RingLife documents: 97 %
  assert.deepStrictEqual(Ring.read.live(Ring.packet(105, [3, 0, 0x61, 1])), { kind: 3, error: 0, value: 97 });
  const stop = Ring.build.liveStop(Ring.LIVE.SPO2);
  assert.strictEqual(stop[0], 106); assert.strictEqual(stop[1], 3); assert.strictEqual(stop[15], 106 + 3);
  assert.deepStrictEqual(Ring.read.live(bytes('i\x01\x00N\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\xb8')), { kind: 1, error: 0, value: 78 });
  assert.strictEqual(Ring.read.live(bytes('i\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00k')).error, 1);
});

t('heart-rate logging setting', () => {
  assert.deepStrictEqual(Ring.read.hrSettings(bytes('\x16\x01\x01<\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00T')), { enabled: true, minutes: 60 });
  assert.deepStrictEqual(Ring.read.hrSettings(bytes('\x16\x01\x02<\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00U')), { enabled: false, minutes: 60 });
  same(Ring.build.hrSettingsWrite(true, 10).slice(0, 4), [22, 2, 1, 10]);
});

t('a day of heart-rate log', () => {
  const log = [
    '\x15\x00\x18\x05\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x002', '\x15\x01\x80\xad\xb6f\x00\x00\x00\x00\x00\x00\x00\x00\x00_',
    '\x15\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x17', '\x15\x03\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x18',
    '\x15\x04\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x19', '\x15\x05\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1a',
    '\x15\x06\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1b', '\x15\x07\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1c',
    '\x15\x08\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1d', '\x15\t\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1e',
    '\x15\n\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1f', '\x15\x0b\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00 ',
    '\x15\x0c\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00!', '\x15\r\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00"',
    '\x15\x0e\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00#', '\x15\x0f\x00\x00Y\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00}',
    '\x15\x10\x00k\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x90', '\x15\x11`\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00k\xf1',
    '\x15\x12\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\'', '\x15\x13\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00P\x00\x00x',
    '\x15\x14\x00\x00\x00\x00\x00\x00\x00\x00\x00F\x00\x00\x00o', '\x15\x15\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00*',
    '\x15\x16\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00+', '\x15\x17\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00,'
  ].map(bytes);
  log.forEach(p => assert(Ring.checksumOk(p), 'recorded message checksum'));
  const r = Ring.hrLogReader(); let out = null;
  log.forEach((p, i) => { const x = r.feed(p); if (i < log.length - 1) assert.strictEqual(x, null); else out = x; });
  assert(out && out.done && !out.none);
  assert.strictEqual(out.start, 1723248000);            // 10 Aug 2024, 00:00 on the ring's clock
  assert.strictEqual(out.range, 5);
  assert.strictEqual(out.values.length, 288);
  const nz = []; out.values.forEach((v, i) => { if (v) nz.push([i, v]); });
  assert.deepStrictEqual(nz, [[180, 89], [192, 107], [204, 96], [216, 107], [240, 80], [252, 70]]);   // same as colmi_r02_client
  assert.deepStrictEqual(Ring.hrLogReader().feed(bytes('\x15\xff\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x14')), { done: true, none: true });
  same(Ring.build.hrLog(1723248000).slice(0, 5), [21, 0x80, 0xad, 0xb6, 0x66]);
});

t('a heart-rate log message from a COLMI Ring 2', () => {
  // Recorded from a COLMI Ring 2 (an R09 inside) on 10 November 2026 and published in the open-ring project's protocol
  // notes (https://github.com/gabrielbsandim/open-ring, docs/protocols/realsil-colmi.md): the first message of a day's
  // log, with the day's start on the ring's clock and one reading, 73.
  const p = Uint8Array.from([0x15, 0x01, 0x80, 0x5e, 0xf2, 0x6a, 0x49, 0, 0, 0, 0, 0, 0, 0, 0, 0x99]);
  assert(Ring.checksumOk(p));
  const r = Ring.hrLogReader();
  assert.strictEqual(r.feed(p), null);
  const out = r.partial();
  assert.strictEqual(out.start, 1794268800);               // 10 Nov 2026, 00:00 on the ring's clock
  const day = Ring.fromClock(out.start * 1000);
  assert.deepStrictEqual([day.getFullYear(), day.getMonth() + 1, day.getDate(), day.getHours()], [2026, 11, 10, 0]);
  assert.strictEqual(out.values[0], 73);
  // and the page asks for that day with the same four bytes the ring sent back
  same(Ring.build.hrLog(Math.floor(Ring.clock(new Date(2026, 10, 10)) / 1000)).slice(0, 5), [21, 0x80, 0x5e, 0xf2, 0x6a]);
});

t('a day of steps', () => {
  const r = Ring.stepsReader(); let out = null;
  ['C\xf0\x05\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x009', 'C#\x08\x13\x10\x00\x05\xc8\x000\x00\x1b\x00\x00\x00\xa9',
    'C#\x08\x13\x14\x01\x05\xb6\x18\xaa\x04i\x03\x00\x00\x83', 'C#\x08\x13\x18\x02\x058\x04\xe1\x00\x95\x00\x00\x00R',
    'C#\x08\x13\x1c\x03\x05\x05\x02l\x00H\x00\x00\x00`', 'C#\x08\x13L\x04\x05\xef\x01c\x00D\x00\x00\x00m'].map(bytes)
    .forEach(p => { const x = r.feed(p); if (x) out = x; });
  assert(out && out.done && out.rows.length === 5);
  const a = out.rows[0];
  assert.deepStrictEqual([a.year, a.month, a.day, a.slot, a.cal, a.steps, a.meters], [2023, 8, 13, 16, 2000, 48, 27]);
  assert.strictEqual(out.rows[1].steps, 1194); assert.strictEqual(out.rows[1].cal, 63260); assert.strictEqual(out.rows[1].meters, 873);
  assert.strictEqual(a.clock, Date.UTC(2023, 7, 13, 4, 0));
  assert.strictEqual(Ring.fromClock(a.clock).getHours(), 4);
  assert.deepStrictEqual(Ring.stepsReader().feed(bytes('C\xff\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00B')), { done: true, none: true, rows: [] });
  same(Ring.build.steps(2).slice(0, 7), [67, 2, 0x0f, 0x00, 0x5f, 0x01, 0]);
});

t('blood oxygen can also start the plain way, and the ring can check it by itself', () => {
  // 69 03 01 is the start other COLMI clients send (colmi-ring-tools lists 6903010000000000000000000000006d)
  assert.strictEqual(Ring.hex(Ring.build.liveStart(Ring.LIVE.SPO2, 1)).replace(/ /g, ''), '6903010000000000000000000000006d');
  same(Ring.build.spo2SettingsRead().slice(0, 3), [0x2c, 1, 0]);
  same(Ring.build.spo2SettingsWrite(true).slice(0, 3), [0x2c, 2, 1]);
  same(Ring.build.spo2SettingsWrite(false).slice(0, 3), [0x2c, 2, 0]);
  assert.deepStrictEqual(Ring.read.spo2Settings(Ring.packet(0x2c, [1, 1])), { enabled: true });
  assert.deepStrictEqual(Ring.read.spo2Settings(Ring.packet(0x2c, [1, 0])), { enabled: false });
});

t('the large-data channel: a request, and answers put together from pieces', () => {
  // Gadgetbridge's sleep request, which the open-ring notes checked on a COLMI Ring 2: BC 27 01 00 FF 00 FF
  same(Ring.build.bigData(Ring.BIG.SLEEP), [0xbc, 0x27, 0x01, 0x00, 0xff, 0x00, 0xff]);
  same(Ring.build.bigData(Ring.BIG.SPO2), [0xbc, 0x2a, 0x01, 0x00, 0xff, 0x00, 0xff]);
  // for some days only: Gadgetbridge's own temperature request (2), and the one QRing sends for today (0)
  same(Ring.build.bigData(Ring.BIG.TEMP, 2), [0xbc, 0x25, 0x01, 0x00, 0x3e, 0x81, 0x02]);
  same(Ring.build.bigData(Ring.BIG.TEMP, 0), [0xbc, 0x25, 0x01, 0x00, 0xbf, 0x40, 0x00]);
  assert.strictEqual(Ring.crc16(new TextEncoder().encode('123456789')), 0x4b37);  // the published check for this CRC

  const whole = Uint8Array.from([0xbc, 0x27, 0x05, 0x00, 0xaa, 0xbb, 1, 2, 3, 4, 5]), next = Uint8Array.from([0xbc, 0x27, 0x02, 0x00, 0xcc, 0xdd, 6, 7]);
  const feed = (r, p) => r.feed(p).map(a => Array.from(a));
  const r = Ring.bigReader();
  assert.deepStrictEqual(feed(r, whole.slice(0, 4)), []);                       // too short to start: ignored
  assert.deepStrictEqual(feed(r, whole.slice(0, 7)), []);
  assert.deepStrictEqual(feed(r, whole.slice(7)), [Array.from(whole)]);
  assert.deepStrictEqual(feed(r, next), [Array.from(next)]);                    // another answer right after it
  assert.deepStrictEqual(feed(Ring.bigReader(), whole), [Array.from(whole)]);    // all in one piece
  assert.deepStrictEqual(feed(Ring.bigReader(), Uint8Array.from([0x15, 1, 2, 3, 4, 5, 6])), []);   // not large data
  // a piece that ends one answer and begins, or holds, the next
  const both = Uint8Array.from([...whole, ...next]);
  assert.deepStrictEqual(feed(Ring.bigReader(), both), [Array.from(whole), Array.from(next)]);
  const cut = Ring.bigReader();
  assert.deepStrictEqual([feed(cut, both.slice(0, 8)), feed(cut, both.slice(8, 14)), feed(cut, both.slice(14))], [[], [Array.from(whole)], [Array.from(next)]]);
  // an answer that lost its last piece is let go when the next one begins, so neither spoils the other
  const lost = Ring.bigReader();
  assert.deepStrictEqual([feed(lost, whole.slice(0, 7)), feed(lost, next)], [[], [Array.from(next)]]);
});

t('a night of sleep, started the evening before', () => {
  // one night, ended this morning: 23:10 to 06:50, light 40, deep 55, REM 25, awake 5, light 335
  const start = 23 * 60 + 10, end = 6 * 60 + 50;
  const day = [0, 4 + 10, start & 255, start >> 8, end & 255, end >> 8, 2, 40, 3, 55, 4, 25, 5, 5, 2, 255];
  const body = [1].concat(day);
  const p = Uint8Array.from([0xbc, 0x27, body.length, 0, 0, 0].concat(body));
  const nights = Ring.sleepNights(p);
  assert.strictEqual(nights.length, 1);
  assert.deepStrictEqual(nights[0], { ago: 0, start: start - 1440, end: end, stages: [[2, 40], [3, 55], [4, 25], [5, 5], [2, 255]] });
  // an empty answer, and a day whose times can't be a time of day, give nothing
  assert.deepStrictEqual(Ring.sleepNights(Uint8Array.from([0xbc, 0x27, 0, 0, 0xff, 0xff])), []);
  const odd = Uint8Array.from([0xbc, 0x27, 9, 0, 0, 0, 1, 0, 6, 0xff, 0xff, 0x10, 0, 2, 30]);
  assert.deepStrictEqual(Ring.sleepNights(odd), []);
  assert.deepStrictEqual(Ring.sleepNights(Uint8Array.from([0xbc, 0x2a, 2, 0, 0, 0, 1, 0])), []);   // not sleep
});

t('the blood oxygen the ring measured by itself, an hour at a time', () => {
  const day = ago => [ago].concat(...Array.from({ length: 24 }, (_, h) => (h < 3 ? [94 + h, 97] : [0, 0])));
  const body = day(1).concat(day(0));
  const p = Uint8Array.from([0xbc, 0x2a, body.length, 0, 0, 0].concat(body));
  const days = Ring.oxygenDays(p);
  assert.strictEqual(days.length, 2);
  assert.deepStrictEqual(days[0], { ago: 1, hours: [[0, 94, 97], [1, 95, 97], [2, 96, 97]] });
  assert.strictEqual(days[1].ago, 0);
  // a reading that isn't blood oxygen (too low, or the low above the high) is left out
  const bad = [0, 40, 97, 99, 95].concat(new Array(44).fill(0));
  assert.deepStrictEqual(Ring.oxygenDays(Uint8Array.from([0xbc, 0x2a, bad.length, 0, 0, 0].concat(bad)))[0].hours, []);
});

t('HRV, stress and skin temperature settings, as Gadgetbridge sends them', () => {
  // stress 36 and HRV 38: read 1, write 2 and on or off; skin temperature 3A carries a 3 first
  same(Ring.build.stressSettingsRead().slice(0, 3), [0x36, 1, 0]);
  same(Ring.build.stressSettingsWrite(true).slice(0, 3), [0x36, 2, 1]);
  same(Ring.build.hrvSettingsRead().slice(0, 3), [0x38, 1, 0]);
  same(Ring.build.hrvSettingsWrite(false).slice(0, 3), [0x38, 2, 0]);
  same(Ring.build.tempSettingsRead().slice(0, 4), [0x3a, 3, 1, 0]);
  same(Ring.build.tempSettingsWrite(true).slice(0, 4), [0x3a, 3, 2, 1]);
  assert.deepStrictEqual(Ring.read.hrvSettings(Ring.packet(0x38, [1, 1])), { enabled: true });
  assert.deepStrictEqual(Ring.read.stressSettings(Ring.packet(0x36, [1, 0])), { enabled: false });
  assert.deepStrictEqual(Ring.read.tempSettings(Ring.packet(0x3a, [3, 1, 1])), { enabled: true });
  assert.strictEqual(Ring.read.tempSettings(Ring.packet(0x3a, [2, 1, 1])), null);
  // the logs: both take the days ago, HRV as four bytes, low first
  same(Ring.build.stressLog(0), [0x37, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x37]);
  same(Ring.build.stressLog(3), [0x37, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x3a]);
  same(Ring.build.hrvLog(2).slice(0, 6), [0x39, 2, 0, 0, 0, 0]);
});

t('a day of stress or HRV, a reading every half hour', () => {
  const v = Array.from({ length: 48 }, (_, i) => (i % 5 === 4 ? 0 : 20 + i));
  const r = Ring.halfHourReader();
  assert.strictEqual(r.feed(Ring.packet(0x37, [0, 5, 30])), null);                         // the log is coming
  assert.strictEqual(r.feed(Ring.packet(0x37, [1, 2].concat(v.slice(0, 12)))), null);        // two days ago; twelve, from byte 3
  assert.strictEqual(r.feed(Ring.packet(0x37, [2].concat(v.slice(12, 25)))), null);          // thirteen, from byte 2
  assert.strictEqual(r.feed(Ring.packet(0x37, [3].concat(v.slice(25, 38)))), null);
  const out = r.feed(Ring.packet(0x37, [4].concat(v.slice(38, 51))));
  assert(out && out.done && out.any);
  assert.deepStrictEqual(out.values, v);
  assert.strictEqual(out.ago, 2);                                                            // the day the ring says it is for
  assert.strictEqual(Ring.halfHourReader().feed(Ring.packet(0x39, [255])).none, true);      // no log
  const half = Ring.halfHourReader(); half.feed(Ring.packet(0x39, [1, 1, 50]));
  assert.deepStrictEqual([half.partial().values[0], half.partial().ago], [50, 1]);           // the ring went quiet: keep what came
  assert.strictEqual(Ring.halfHourReader().partial(), null);
});

t('skin temperature: every day the ring keeps, each reading at its own half hour', () => {
  // a day is 50 bytes: how many days ago, 30 (the minutes between readings), then 48 readings from midnight on
  // r / 10 + 20 degrees Celsius: 140 is 34.0; 0 is no reading
  const day = (ago, f) => [ago, 30].concat(Array.from({ length: 48 }, (_, k) => f(k)));
  const answer = body => Uint8Array.from([0xbc, 0x25, body.length & 255, body.length >> 8, 0, 0].concat(body));
  // turned on at 10:30 PM, a full week since, and today up to 8 AM
  const week = [day(6, k => (k >= 45 ? 141 : 0))].concat([5, 4, 3, 2, 1].map(ago => day(ago, k => 130 + (k % 10))), [day(0, k => (k < 16 ? 142 : 0))]);
  const days = Ring.tempDays(answer([].concat(...week)));
  assert.deepStrictEqual(days.map(d => [d.ago, d.halves.length]), [[6, 3], [5, 48], [4, 48], [3, 48], [2, 48], [1, 48], [0, 16]]);
  assert.deepStrictEqual(days[0].halves, [[45, 34.1], [46, 34.1], [47, 34.1]]);
  assert.deepStrictEqual([days[1].halves[0], days[1].halves[1], days[1].halves[47]], [[0, 33], [1, 33.1], [47, 33.7]]);
  assert.deepStrictEqual(days[6].halves[15], [15, 34.2]);
  // a day with no reading at all (the ring on its charger) doesn't end the week, and nothing of it lands on another day
  const gap = Ring.tempDays(answer([].concat(day(2, () => 140), day(1, () => 0), day(0, k => (k ? 0 : 139)))));
  assert.deepStrictEqual(gap.map(d => [d.ago, d.halves.length]), [[2, 48], [1, 0], [0, 1]]);
  // an answer with a single day in it, which is how the rings send them; today may stop early or have nothing yet
  assert.deepStrictEqual(Ring.tempDays(answer(day(3, () => 140))).map(d => [d.ago, d.halves.length]), [[3, 48]]);
  assert.deepStrictEqual(Ring.tempDays(answer([0, 30, 140, 141])), [{ ago: 0, halves: [[0, 34], [1, 34.1]] }]);
  assert.deepStrictEqual([[0, 30], [0]].map(b => Ring.tempDays(answer(b))), [[{ ago: 0, halves: [] }], [{ ago: 0, halves: [] }]]);
  assert.deepStrictEqual(Ring.tempDays(answer([])), []);
  // a day laid out another way is left out, and so are readings that can't be skin and answers about something else
  assert.deepStrictEqual(Ring.tempDays(Uint8Array.from([0xbc, 0x25, 10, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9])), []);
  assert.deepStrictEqual(Ring.tempDays(answer([1].concat(new Array(49).fill(140)))), []);
  assert.deepStrictEqual(Ring.tempDays(Uint8Array.from([0xbc, 0x2a, 2, 0, 0, 0, 0, 30])), []);
  assert.deepStrictEqual(Ring.tempDays(answer(day(0, k => (k === 0 ? 30 : k === 1 ? 250 : 0))))[0].halves, []);
});

console.log(n + ' checks passed');
