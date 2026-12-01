// Calendar events for the plan: sleep, plus optional caffeine cutoff, light and water reminders.
// Written as an iCalendar (.ics) file or as Google Calendar links. Times are in UTC.
import { mod24, pad, quarter } from '../lib/util.js';
import { zonedToUtc, addDays, localDateStr } from '../lib/time.js';
import { fmtTime } from './format.js';

const HOUR_MS = 3600000;
const NOTE = 'General information only. Not medical or health advice.';

function stamp(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T'
    + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '00Z';
}

const escText = (s) => s.replace(/[\\,;]/g, '\\$&');

const AWAKE_MIN_MS = 2 * HOUR_MS; // the shortest time awake between two nights

/**
 * The first moment after `after` when the clock in `tz` reads `bed` (rounded to the quarter hour).
 * Nights are placed one after another this way, so they never overlap and never skip a day, whatever
 * the traveler's sleep times (late sleepers, daytime sleepers, and bedtimes that cross midnight).
 */
function nextBedtime(after, bed, tz) {
  const h = mod24(quarter(bed));
  const date = localDateStr(tz, after);
  const today = zonedToUtc(date, h, tz);
  return today > after ? today : zonedToUtc(addDays(date, 1), h, tz);
}

const ALERT_MINUTES = 15; // every event reminds the traveler 15 minutes before it starts

/** What can go on the calendar. Sleep is on by default; the traveler opts in to the rest. */
export const EVENT_KINDS = ['sleep', 'caffeine', 'light', 'dim', 'water'];

// An hour of the day (may run past 24 or below 0) on a local date, as a UTC time.
const at = (date, h, tz) => zonedToUtc(addDays(date, Math.floor(h / 24)), mod24(quarter(h)), tz);
// Light windows are drawn on each day's own 24-hour timeline, so an hour such as -2 means 10 pm that
// same evening (the day card shows it that way), not the evening before.
const onDay = (date, h, tz) => zonedToUtc(date, mod24(quarter(h)), tz);

// A night's end: the planned wake time in that place, so a clock change overnight (spring forward or
// fall back) moves the end with it. Falls back to the plain length if the wake time is not near it.
function sleepEnd(start, hours, wake, tz) {
  const plain = start + hours * HOUR_MS;
  if (wake == null) return plain;
  const w = nextBedtime(start, wake, tz);
  return Math.abs(w - plain) <= 1.5 * HOUR_MS ? Math.min(w, plain + HOUR_MS) : plain;
}

/**
 * Calendar events for a plan, as plain objects shared by the .ics file and the Google Calendar links.
 * @param {object} p        the outbound plan
 * @param {object} [back]   the return plan, when one is planned; its times are added too
 * @param {string[]} [kinds] which kinds to include (see EVENT_KINDS); sleep only by default
 */
export function planEvents(p, back, kinds = ['sleep']) {
  const want = new Set(kinds);
  const events = [];
  const sleeps = [];
  // Sleep nights are always worked out (so the daytime items can respect flights), but only kept when wanted.
  const add = (start, hours, title, details, tz, place, wake) => sleeps.push({ kind: 'sleep', start, end: sleepEnd(start, hours, wake, tz), title, details: details + ' ' + NOTE, tz, place });
  const item = (kind, start, minutes, title, details, tz, place) =>
    events.push({ kind, start, end: start + minutes * 60000, title, details: details + ' ' + NOTE, tz, place });
  // Daytime items for one day, kept only while the traveler is on the ground in that place.
  const extras = (date, d, tz, place, cutoff, water, from, until) => {
    const ok = (t) => t >= from && t < until;
    if (want.has('caffeine') && cutoff != null) {
      const t = at(date, cutoff, tz);
      if (ok(t)) item('caffeine', t, 15, 'Last caffeine', "Jet Lag & Recovery: no caffeine after this, to protect tonight's sleep.", tz, place);
    }
    if (want.has('light')) for (const [a, b] of d.seek || []) {
      const t = onDay(date, a, tz);
      if (ok(t)) item('light', t, (b - a) * 60, 'Seek bright light', 'Jet Lag & Recovery: get outdoor light or bright indoor light now.', tz, place);
    }
    if (want.has('dim')) for (const [a, b] of d.avoid || []) {
      const t = onDay(date, a, tz);
      if (ok(t)) item('dim', t, (b - a) * 60, 'Avoid bright light', 'Jet Lag & Recovery: keep lights low and wear sunglasses outside.', tz, place);
    }
    if (want.has('water')) for (const h of water || []) {
      const t = at(date, h, tz);
      if (ok(t)) item('water', t, 5, 'Drink water', 'Jet Lag & Recovery: have a glass of water.', tz, place);
    }
  };
  // Before departure: the first night follows midday of its date; each later night follows the last.
  // A night before an early-morning flight ends when the flight leaves.
  let after = p.pre.length ? zonedToUtc(p.pre[0].date, 12, p.home.tz) : 0;
  for (const d of p.pre) {
    const start = nextBedtime(after, d.bed, p.home.tz);
    const hours = Math.min(p.sleepLen, (p.depUtc - start) / HOUR_MS);
    after = start + Math.max(hours, 0) * HOUR_MS + AWAKE_MIN_MS;
    if (hours >= 1) add(start, hours, 'Sleep (jet lag prep)', 'Jet Lag & Recovery: pre-flight shift.', p.home.tz, p.home.name, hours < p.sleepLen ? null : d.wake);
  }
  for (const d of p.pre) extras(d.date, d, p.home.tz, p.home.name, d.caffCutoff, null, -Infinity, p.depUtc);
  // At the destination: the first night follows landing. With a return flight, these nights stop
  // when it leaves; the nights after that are back home.
  const leaves = back && !back.error ? back.depUtc : Infinity;
  after = p.arrUtc;
  for (const d of p.days) {
    const start = nextBedtime(after, d.bed, p.dest.tz);
    const hours = Math.min(d.night || p.sleepLen, (leaves - start) / HOUR_MS);
    if (hours < 1) break;
    after = start + hours * HOUR_MS + AWAKE_MIN_MS;
    add(start, hours, 'Sleep in ' + p.dest.name,
      `Jet Lag & Recovery: last caffeine ${fmtTime(d.caff.cutoff)}.`, p.dest.tz, p.dest.name, hours < (d.night || p.sleepLen) ? null : d.wake);
  }
  for (const d of p.days) extras(d.date, d, p.dest.tz, p.dest.name, d.caff.window ? d.caff.cutoff : null, d.water?.times, p.arrUtc, leaves);
  if (back && !back.error) {
    after = back.arrUtc;
    for (const d of back.days) {
      const start = nextBedtime(after, d.bed, back.dest.tz);
      const hours = d.night || back.sleepLen;
      after = start + hours * HOUR_MS + AWAKE_MIN_MS;
      add(start, hours, 'Sleep (back home in ' + back.dest.name + ')',
        `Jet Lag & Recovery, return trip: last caffeine ${fmtTime(d.caff.cutoff)}.`, back.dest.tz, back.dest.name, d.wake);
    }
    for (const d of back.days) extras(d.date, d, back.dest.tz, back.dest.name, d.caff.window ? d.caff.cutoff : null, d.water?.times, back.arrUtc, Infinity);
  }
  // A reminder never goes off while the plan has the traveler asleep.
  const asleep = (t) => sleeps.some((s) => t >= s.start && t < s.end);
  const awake = events.filter((e) => !asleep(e.start));
  if (want.has('sleep')) awake.push(...sleeps);
  // Keep the calendar to the days that matter most: 3 days before through 3 days after each travel day.
  const windows = [travelWindow(p)];
  if (back && !back.error) windows.push(travelWindow(back));
  const inWindow = (t) => windows.some(([from, to]) => t >= from && t < to);
  return awake.filter((e) => inWindow(e.start)).sort((x, y) => x.start - y.start);
}

/** Calendar days covered around a flight: from midnight 3 days before departure (local time where the
 *  flight leaves) to midnight after the 3rd day following arrival (local time where it lands). */
export const CALENDAR_DAYS_AROUND_TRAVEL = 3;
function travelWindow(plan) {
  const n = CALENDAR_DAYS_AROUND_TRAVEL;
  const from = zonedToUtc(addDays(localDateStr(plan.home.tz, plan.depUtc), -n), 0, plan.home.tz);
  const to = zonedToUtc(addDays(localDateStr(plan.dest.tz, plan.arrUtc), n + 1), 0, plan.dest.tz);
  return [from, to];
}

/** The sleep events only (kept for callers that want just the nights). */
export const sleepEvents = (p, back) => planEvents(p, back, ['sleep']);

// RFC 5545: lines longer than 75 octets are folded, continuing with a single space.
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '', size = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) { out.push(cur); cur = ' '; size = 1; limit = 75; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

/** Calendar file text. Each event carries a display alert 15 minutes before it starts. */
export function icsText(events) {
  const now = stamp(Date.now());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//All Trips Considered//Jet Lag & Recovery//EN', 'CALSCALE:GREGORIAN'];
  events.forEach((e, i) => lines.push(
    'BEGIN:VEVENT', `UID:${e.start}-${i}@alltripsconsidered.com`, 'DTSTAMP:' + now,
    'DTSTART:' + stamp(e.start), 'DTEND:' + stamp(e.end),
    'SUMMARY:' + escText(e.title), 'DESCRIPTION:' + escText(e.details),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + escText(e.title), `TRIGGER:-PT${ALERT_MINUTES}M`, 'END:VALARM',
    'END:VEVENT'));
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n');
}

/** Download the .ics file. Apple Calendar, Outlook and most calendar apps open it. */
export function downloadIcs(events, destName) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([icsText(events)], { type: 'text/calendar' }));
  a.download = 'jet-lag-plan-' + destName.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.ics';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** A link that opens Google Calendar with one event filled in. Google uses the person's own default reminder. */
export function googleUrl(e) {
  const q = new URLSearchParams({
    action: 'TEMPLATE', text: e.title, dates: stamp(e.start) + '/' + stamp(e.end),
    details: e.details + ` Tip: set a ${ALERT_MINUTES}-minute reminder.`,
  });
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}
