// Calendar events for the plan: sleep, plus optional caffeine cutoff, light and water reminders.
// Written as an iCalendar (.ics) file or as Google Calendar links. Times are in UTC.
import { mod24, pad, quarter } from '../lib/util.js';
import { zonedToUtc, addDays } from '../lib/time.js';
import { fmtTime } from './format.js';

const HOUR_MS = 3600000;
const NOTE = 'General information only. Not medical or health advice.';

function stamp(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T'
    + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '00Z';
}

const escText = (s) => s.replace(/[\\,;]/g, '\\$&');

// A bedtime before noon belongs to the early hours of the next calendar day.
function sleepStart(date, bed, tz) {
  return zonedToUtc(mod24(bed) < 12 ? addDays(date, 1) : date, mod24(quarter(bed)), tz);
}

const ALERT_MINUTES = 15; // every event reminds the traveler shortly before bedtime

/** What can go on the calendar. Sleep is on by default; the traveler opts in to the rest. */
export const EVENT_KINDS = ['sleep', 'caffeine', 'light', 'dim', 'water'];

// An hour of the day (may run past 24 or below 0) on a local date, as a UTC time.
const at = (date, h, tz) => zonedToUtc(addDays(date, Math.floor(h / 24)), mod24(quarter(h)), tz);

/**
 * Calendar events for a plan, as plain objects shared by the .ics file and the Google Calendar links.
 * @param {object} p        the outbound plan
 * @param {object} [back]   the return plan, when one is planned
 * @param {Set|string[]} [kinds] which kinds to include (see EVENT_KINDS); sleep only by default
 */
export function planEvents(p, back, kinds = ['sleep']) {
  const want = new Set(kinds);
  const events = [];
  const add = (kind, start, minutes, title, details, tz, place) =>
    events.push({ kind, start, end: start + minutes * 60000, title, details: details + ' ' + NOTE, tz, place });
  const extras = (date, d, tz, place, cutoff, water) => {
    if (want.has('caffeine') && cutoff != null) {
      add('caffeine', at(date, cutoff, tz), 15, 'Last caffeine', 'Jet Lag & Recovery: no caffeine after this, to protect tonight\'s sleep.', tz, place);
    }
    if (want.has('light')) for (const [a, b] of d.seek || []) {
      add('light', at(date, a, tz), (b - a) * 60, 'Seek bright light', 'Jet Lag & Recovery: get outdoor light or bright indoor light now.', tz, place);
    }
    if (want.has('dim')) for (const [a, b] of d.avoid || []) {
      add('dim', at(date, a, tz), (b - a) * 60, 'Avoid bright light', 'Jet Lag & Recovery: keep lights low and wear sunglasses outside.', tz, place);
    }
    if (want.has('water')) for (const t of water || []) {
      add('water', at(date, t, tz), 5, 'Drink water', 'Jet Lag & Recovery: have a glass of water.', tz, place);
    }
  };
  for (const d of p.pre) {
    if (want.has('sleep')) add('sleep', sleepStart(d.date, d.bed, p.home.tz), p.sleepLen * 60, 'Sleep (jet lag prep)', 'Jet Lag & Recovery: pre-flight shift.', p.home.tz, p.home.name);
    extras(d.date, d, p.home.tz, p.home.name, d.caffCutoff, null);
  }
  const days = (plan, title, label) => {
    for (const d of plan.days) {
      if (want.has('sleep')) add('sleep', sleepStart(d.date, d.bed, plan.dest.tz), (d.night || plan.sleepLen) * 60, title,
        `${label}: last caffeine ${fmtTime(d.caff.cutoff)}.`, plan.dest.tz, plan.dest.name);
      extras(d.date, d, plan.dest.tz, plan.dest.name, d.caff.window ? d.caff.cutoff : null, d.water?.times);
    }
  };
  days(p, 'Sleep in ' + p.dest.name, 'Jet Lag & Recovery');
  if (back && !back.error) days(back, 'Sleep (back home in ' + back.dest.name + ')', 'Jet Lag & Recovery, return trip');
  return events.sort((x, y) => x.start - y.start);
}

/** The sleep events only (kept for callers that want just the nights). */
export const sleepEvents = (p, back) => planEvents(p, back, ['sleep']);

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
  return lines.join('\r\n');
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
