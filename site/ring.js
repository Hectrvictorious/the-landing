/* The Landing — the ring's language.

   A COLMI smart ring talks over Bluetooth in 16-byte messages. The first byte says what a message is about and the
   last is a checksum: the other fifteen bytes added up, kept to one byte. This file builds the messages the Health
   page sends and reads the ones the ring sends back. Nothing here touches Bluetooth or the page; health.js does that.

   Worked out from two open-source projects that talk to these rings: colmi_r02_client by Wesley Ellis
   (https://github.com/tahnok/colmi_r02_client, MIT licence) and Gadgetbridge's COLMI support
   (https://gadgetbridge.org). The ring has no time zones: it keeps whatever clock it is given. Like Gadgetbridge and
   the ring maker's own app, this page gives it the phone's local time, so the ring's days are this phone's days.
   A time read from the ring is "clock time": the local date and time written as if it were UTC.

   The COLMI Ring 2 (an R09 or an RT12 inside, both Realtek) calls itself "COLMI Ring 2" instead of R02_ and four
   letters, and speaks this same language: people who have read one say so, and tools/test_ring.js checks a message
   recorded from one. It also presents itself as an input device, so once a phone pairs it in its own Bluetooth
   settings (the QRing app does that), the phone keeps it connected and it stops showing itself to Chrome until it
   is forgotten there.

   Sleep, and the blood oxygen the ring measures by itself, come over a second channel (the "large-data" one): one
   request, then a long answer that may arrive in several pieces. Its layout is the one Gadgetbridge reads, which
   the open-ring project (https://github.com/gabrielbsandim/open-ring) checked against a COLMI Ring 2 and the QRing app.

   Heart rate variability (HRV) and stress come on the main channel, one reading every half hour, the way
   Gadgetbridge reads them from these rings (HRV needs a recent firmware). Skin temperature comes over the large-data
   channel, two readings an hour, each day as an answer of its own; Gadgetbridge has it only from the R05 and R09, so a
   ring without the sensor simply doesn't answer, and the page says so.

   Nothing personal is in this file. */
(function (root) {
  'use strict';
  const SERVICE = '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e';
  const WRITE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
  const NOTIFY = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
  /* Asked for as well, only so that a ring which doesn't answer on the R02's channel can still say what it has.
     Chrome lets a page see only the channels it names here, so a few other ring makers' are named too. */
  const OTHER_SERVICES = [
    ['Nordic serial channel', '6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
    ['COLMI large-data channel', 'de5bf728-d711-4e47-af26-65e3012a5dc7'],
    ['Device information', 'device_information'],
    ['Battery', 'battery_service'],
    ['Heart rate', 'heart_rate'],
    ['FFF0 serial channel', '0000fff0-0000-1000-8000-00805f9b34fb'],
    ['Yucheng channel', 'be940000-7333-be46-b7ae-689e71722bd5'],
    ['Da Fit channel', '0000feea-0000-1000-8000-00805f9b34fb'],
    ['FEE7 channel', '0000fee7-0000-1000-8000-00805f9b34fb']
  ];
  const CMD = { SET_TIME: 1, BATTERY: 3, BLINK: 16, HR_LOG: 21, HR_SETTINGS: 22, SPO2_SETTINGS: 44, PACKET_SIZE: 47,
    STRESS_SETTINGS: 54, STRESS_LOG: 55, HRV_SETTINGS: 56, HRV_LOG: 57, TEMP_SETTINGS: 58, STEPS: 67, FIND: 80, LIVE: 105, LIVE_STOP: 106, NOTE: 115 };
  const LIVE = { HEART_RATE: 1, SPO2: 3 };
  /* The large-data channel: requests go to WRITE, answers come back on NOTIFY. */
  const BIG = { SERVICE: 'de5bf728-d711-4e47-af26-65e3012a5dc7', WRITE: 'de5bf72a-d711-4e47-af26-65e3012a5dc7', NOTIFY: 'de5bf729-d711-4e47-af26-65e3012a5dc7', TEMP: 0x25, SLEEP: 0x27, SPO2: 0x2a };
  /* Sleep stages, as the ring numbers them. */
  const STAGE = { LIGHT: 2, DEEP: 3, REM: 4, AWAKE: 5 };
  /* What the ring says on its own (messages that start with 115): */
  const NOTE = { NEW_HR: 1, NEW_SPO2: 3, NEW_STEPS: 4, BATTERY: 12, ACTIVITY: 18 };

  function packet(cmd, data) {
    const p = new Uint8Array(16);
    p[0] = cmd & 255;
    if (data) for (let i = 0; i < data.length && i < 14; i++) p[i + 1] = data[i] & 255;
    let s = 0; for (let i = 0; i < 15; i++) s += p[i];
    p[15] = s & 255;
    return p;
  }
  function checksumOk(p) { if (!p || p.length !== 16) return false; let s = 0; for (let i = 0; i < 15; i++) s += p[i]; return (s & 255) === p[15]; }
  const bcd = n => ((Math.floor(n / 10) % 10) << 4) | (n % 10);
  const unbcd = b => ((b >> 4) & 15) * 10 + (b & 15);
  /* the two check bytes of the large-data channel (a CRC-16, the kind MODBUS uses) */
  const crc16 = bytes => { let c = 0xffff; for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1; } return c; };
  const u32 = (p, at) => (p[at] | (p[at + 1] << 8) | (p[at + 2] << 16) | (p[at + 3] << 24)) >>> 0;
  const be24 = (p, at) => (p[at] << 16) | (p[at + 1] << 8) | p[at + 2];
  const hex = p => Array.from(p || [], b => b.toString(16).padStart(2, '0')).join(' ');
  /* the ring's clock for a moment on this phone, in milliseconds, and back */
  const clock = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
  const fromClock = ms => { const u = new Date(ms); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds()); };

  /* ---------- what the page sends ---------- */
  const build = {
    /* the phone's local time; the last byte picks English (the ring has no screen, but it is told anyway) */
    setTime(date) {
      const d = date || new Date();
      return packet(CMD.SET_TIME, [bcd(d.getFullYear() % 100), bcd(d.getMonth() + 1), bcd(d.getDate()), bcd(d.getHours()), bcd(d.getMinutes()), bcd(d.getSeconds()), 1]);
    },
    battery: () => packet(CMD.BATTERY),
    blink: () => packet(CMD.BLINK),
    /* the ring's green light stays on for a few seconds */
    find: () => packet(CMD.FIND, [0x55, 0xaa]),
    /* the day to read, as the ring's clock at that day's midnight, in seconds */
    hrLog: startSec => packet(CMD.HR_LOG, [startSec & 255, (startSec >>> 8) & 255, (startSec >>> 16) & 255, (startSec >>> 24) & 255]),
    hrSettingsRead: () => packet(CMD.HR_SETTINGS, [1]),
    hrSettingsWrite: (enabled, minutes) => packet(CMD.HR_SETTINGS, [2, enabled ? 1 : 2, Math.max(1, Math.min(255, minutes | 0))]),
    /* 0 is today, 1 the day before, and so on */
    steps: dayOffset => packet(CMD.STEPS, [dayOffset & 255, 0x0f, 0x00, 0x5f, 0x01]),
    /* A live reading starts the way the ring maker's own app (QRing) starts one: heart rate 69 01 00, blood oxygen
       69 03 25. Then nothing more is sent until the stop. A ring hears every start (and the "continue" some
       open-source clients send) as a new reading, and the newer rings warm up for 15 to 25 seconds before their first
       number, so a reminder every few seconds would keep them warming up for ever. "how" overrides the third byte:
       1 is the plain "start" that the open-source clients send, which some rings want instead. */
    liveStart: (kind, how) => packet(CMD.LIVE, [kind, how != null ? how : kind === LIVE.HEART_RATE ? 0 : 0x25]),
    liveStop: kind => packet(CMD.LIVE_STOP, [kind, 0, 0]),
    /* whether the ring measures blood oxygen by itself (mostly at night), and turning that on or off */
    spo2SettingsRead: () => packet(CMD.SPO2_SETTINGS, [1]),
    spo2SettingsWrite: on => packet(CMD.SPO2_SETTINGS, [2, on ? 1 : 0]),
    /* the same for stress and HRV (read 1, write 2), and for skin temperature, whose messages carry a 3 first */
    stressSettingsRead: () => packet(CMD.STRESS_SETTINGS, [1]),
    stressSettingsWrite: on => packet(CMD.STRESS_SETTINGS, [2, on ? 1 : 0]),
    hrvSettingsRead: () => packet(CMD.HRV_SETTINGS, [1]),
    hrvSettingsWrite: on => packet(CMD.HRV_SETTINGS, [2, on ? 1 : 0]),
    tempSettingsRead: () => packet(CMD.TEMP_SETTINGS, [3, 1]),
    tempSettingsWrite: on => packet(CMD.TEMP_SETTINGS, [3, 2, on ? 1 : 0]),
    /* a day's stress and HRV, 0 for today: the number of days ago, for HRV as four bytes, low first */
    stressLog: daysAgo => packet(CMD.STRESS_LOG, [daysAgo & 255]),
    hrvLog: daysAgo => packet(CMD.HRV_LOG, [daysAgo & 255, 0, 0, 0]),
    /* a request on the large-data channel: seven bytes, not sixteen, as Gadgetbridge sends it. The last one says which
       days: 255 for all the ring keeps, or a number of days ago. */
    bigData: (type, days) => { const d = days == null ? 255 : days & 255, c = crc16([d]); return new Uint8Array([0xbc, type & 255, 0x01, 0x00, c & 255, c >> 8, d]); }
  };

  /* ---------- what the ring sends back ---------- */
  const read = {
    battery: p => ({ level: p[1], charging: p[2] !== 0 }),
    /* a live reading, about two a second while the ring measures. error 0: a good reading, and a value of 0 means it
       is still warming up; 1: the ring isn't sitting right on the finger; 2: a passing hiccup, wait for the next one */
    live: p => ({ kind: p[1], error: p[2], value: p[3] }),
    hrSettings: p => ({ enabled: p[2] === 1 ? true : p[2] === 2 ? false : null, minutes: p[3] }),
    spo2Settings: p => ({ enabled: p[2] === 1 }),
    stressSettings: p => ({ enabled: p[2] === 1 }),
    hrvSettings: p => ({ enabled: p[2] === 1 }),
    /* the ring answers with a 3 first, then what was asked, then on or off */
    tempSettings: p => (p[1] === 3 ? { enabled: p[3] === 1 } : null),
    /* something the ring says without being asked: new readings are ready, its battery, or the day's running totals */
    note(p) {
      const kind = p[1];
      if (kind === NOTE.BATTERY) return { kind: kind, battery: { level: p[2], charging: p[3] === 1 } };
      /* the day's running totals. Calories come in calories, a thousandth of a kcal, at the same rate as the ring's
         quarter-hour log (a few dozen a step). Read as tenths of a kcal, today came out a hundred times too high. */
      if (kind === NOTE.ACTIVITY) return { kind: kind, steps: be24(p, 2), kcal: Math.round(be24(p, 5) / 1000), meters: be24(p, 8) };
      return { kind: kind };
    }
  };

  /* One day's heart-rate log comes as several messages: first a count of messages and the minutes between readings,
     then the day's start (clock time, in seconds) with the first nine readings, then thirteen readings in each message
     after that. A reading of 0 means none was taken then. */
  function hrLogReader() {
    let size = 0, range = 5, start = 0;
    const values = [];
    const result = extra => {
      const per = range >= 1 && range <= 60 ? range : 5;
      const slots = Math.floor(1440 / per);
      const v = values.slice(0, slots).map(x => (x == null ? 0 : x));
      return Object.assign({ done: true, start: start, range: per, values: v }, extra || {});
    };
    return {
      feed(p) {
        const sub = p[1];
        if (sub === 255) return { done: true, none: true };
        if (sub === 0) {
          size = p[2]; range = p[3] || 5;
          return size < 2 ? { done: true, none: true } : null;
        }
        if (sub === 1) { start = u32(p, 2); for (let i = 0; i < 9; i++) values[i] = p[6 + i]; }
        else { const at = 9 + (sub - 2) * 13; for (let i = 0; i < 13; i++) values[at + i] = p[2 + i]; }
        return size && sub >= size - 1 ? result() : null;
      },
      /* if the ring goes quiet before the last message, keep what came */
      partial: () => (start ? result({ partial: true }) : { done: true, none: true, partial: true })
    };
  }

  /* One day's steps come as a header, then one message per quarter hour that had movement. Each carries its date,
     which quarter hour it was, calories, steps and distance in metres. "clock" is that quarter hour's start. */
  function stepsReader() {
    let first = true, newCalories = false;
    const rows = [];
    return {
      feed(p) {
        if (first && p[1] === 255) return { done: true, none: true, rows: [] };
        if (first && p[1] === 240) { newCalories = p[3] === 1; first = false; return null; }
        first = false;
        const r = {
          year: 2000 + unbcd(p[1]), month: unbcd(p[2]), day: unbcd(p[3]), slot: p[4], index: p[5], count: p[6],
          cal: (p[7] | (p[8] << 8)) * (newCalories ? 10 : 1), steps: p[9] | (p[10] << 8), meters: p[11] | (p[12] << 8)
        };
        r.clock = Date.UTC(r.year, r.month - 1, r.day, Math.floor(r.slot / 4), (r.slot % 4) * 15);
        rows.push(r);
        return r.index >= r.count - 1 ? { done: true, rows: rows } : null;
      },
      partial: () => ({ done: true, rows: rows, partial: true })
    };
  }

  /* A day of stress or HRV comes as five messages, numbered 0 to 4, one reading every half hour from midnight:
     message 0 says the log is coming, message 1 says which day it is for (byte 2, how many days ago) and carries the
     first twelve readings (bytes 3 to 14), and each one after it thirteen more (bytes 2 to 14). 255 instead of a number
     means there is no log. A reading of 0 means none was taken then. "values" has 48 places, one per half hour, and
     "ago" is the day the ring named. */
  function halfHourReader() {
    const values = new Array(48).fill(0);
    let any = false, ago = null;
    return {
      feed(p) {
        const n = p[1];
        if (n === 255) return { done: true, none: true, values: values };
        if (n === 0) return null;
        if (n === 1) ago = p[2];
        const from = n === 1 ? 3 : 2, at = n === 1 ? 0 : 12 + (n - 2) * 13;
        for (let i = from; i < 15; i++) { const slot = at + i - from; if (slot < 48) { values[slot] = p[i]; if (p[i]) any = true; } }
        return n >= 4 ? { done: true, values: values, any: any, ago: ago } : null;
      },
      partial: () => (any ? { done: true, values: values, any: true, ago: ago, partial: true } : null)
    };
  }

  /* ---------- the large-data channel ---------- */
  const u16 = (p, at) => p[at] | (p[at + 1] << 8);
  /* An answer starts with bc, its kind, its length (two bytes, low first) and two check bytes; it is complete once
     six plus that many bytes have come, in however many pieces Bluetooth splits it into. A ring may send several
     answers in a row, so each piece gives back the answers it completes: mostly none or one, two when it ends one and
     holds all of the next. An answer that lost a piece is let go when the next of its kind begins. */
  function bigReader() {
    const NONE = new Uint8Array(0), begins = p => p.length >= 6 && p[0] === 0xbc;
    let buf = NONE;
    return {
      feed(chunk) {
        const out = [];
        if (!chunk || !(buf.length || begins(chunk))) return out;
        if (begins(chunk) && chunk[1] === buf[1]) buf = NONE;
        const all = new Uint8Array(buf.length + chunk.length); all.set(buf); all.set(chunk, buf.length); buf = all;
        while (begins(buf) && buf.length >= 6 + u16(buf, 2)) { const n = 6 + u16(buf, 2); out.push(buf.slice(0, n)); buf = buf.slice(n); }
        if (buf[0] !== 0xbc) buf = NONE;          // what is left isn't the start of another answer
        return out;
      }
    };
  }

  /* Sleep: how many nights, then for each night how many days ago it ended (0 is the night that ended this morning),
     how many bytes describe it, when it started and ended (minutes after midnight; a start later than the end was
     the evening before), then pairs of stage and minutes, in order. "start" comes back negative when it was the
     evening before, so a night always runs from start to end. */
  function sleepNights(p) {
    const out = [];
    if (!p || p.length < 7 || p[0] !== 0xbc || p[1] !== BIG.SLEEP || u16(p, 2) < 2) return out;
    let i = 7;
    for (let n = p[6]; n > 0 && i + 6 <= p.length; n--) {
      const ago = p[i], bytes = p[i + 1], start = u16(p, i + 2), end = u16(p, i + 4);
      const stages = [];
      for (let j = 4, k = i + 6; j + 1 < bytes && k + 1 < p.length; j += 2, k += 2) if (p[k + 1]) stages.push([p[k], p[k + 1]]);
      i += 2 + bytes;
      if (start >= 1440 || end >= 1440 || start === end || !stages.length) continue;     // not a night: skip it
      out.push({ ago: ago, start: start > end ? start - 1440 : start, end: end, stages: stages });
    }
    return out;
  }

  /* Blood oxygen the ring measured by itself: for each day, oldest first and today last, how many days ago it was,
     then 24 pairs of lowest and highest, one pair an hour. 0 means it took none that hour. */
  function oxygenDays(p) {
    const out = [];
    if (!p || p.length < 7 || p[0] !== 0xbc || p[1] !== BIG.SPO2) return out;
    const len = u16(p, 2);
    let i = 6, ago = -1;
    while (ago !== 0 && i - 6 < len && i < p.length) {
      ago = p[i]; i++;
      const hours = [];
      for (let h = 0; h < 24 && i + 1 < p.length; h++) {
        const lo = p[i], hi = p[i + 1]; i += 2;
        if (lo >= 70 && hi <= 100 && lo <= hi) hours.push([h, lo, hi]);
        if (i - 6 >= len) break;
      }
      out.push({ ago: ago, hours: hours });
    }
    return out;
  }

  /* Skin temperature the ring measured by itself. Asked for all its days, the ring sends each one as an answer of its
     own, oldest first and today last, so one answer is usually one day; several days in one answer are read too. A day
     is how many days ago it was, the minutes between readings (30), then 48 readings from midnight on; the last day may
     stop early. A reading r is r / 10 + 20 degrees Celsius; 0 means none. Each day comes back as [half hour (0 to 47),
     degrees Celsius] pairs, readings outside 25 to 42 left out. A day that doesn't say 30 isn't laid out this way, so it
     is left out: no reading is better than one at the wrong hour. */
  const TEMP_DAY = 50, TEMP_STEP = 30;
  function tempDays(p) {
    const out = [];
    if (!p || p.length < 7 || p[0] !== 0xbc || p[1] !== BIG.TEMP) return out;
    const end = Math.min(p.length, 6 + u16(p, 2));
    for (let i = 6; i < end; i += TEMP_DAY) {
      if (i + 1 < end && p[i + 1] !== TEMP_STEP) continue;
      const halves = [];
      for (let k = 0; k < 48 && i + 2 + k < end; k++) {
        const r = p[i + 2 + k], c = Math.round((r / 10 + 20) * 10) / 10;
        if (r && c >= 25 && c <= 42) halves.push([k, c]);
      }
      out.push({ ago: p[i], halves: halves });
    }
    return out;
  }

  const api = { SERVICE, WRITE, NOTIFY, OTHER_SERVICES, CMD, LIVE, NOTE, BIG, STAGE, packet, checksumOk, bcd, unbcd, crc16, u32, be24, hex, clock, fromClock, build, read, hrLogReader, stepsReader, halfHourReader, bigReader, sleepNights, oxygenDays, tempDays };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Ring = api;
})(typeof self !== 'undefined' ? self : this);
