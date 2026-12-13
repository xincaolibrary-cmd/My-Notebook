// Reminders inside notes, the calendar view, and reminder alerts.
//
// A reminder lives in a note as
//   <span class="nb-reminder" data-rid="…" data-at="2026-12-20T09:00" data-allday="0"
//         data-repeat="none" data-done="0" data-title="Call the dentist">…</span>
// so it syncs with the note. The calendar collects them from every note.

import { h, escapeHtml } from './util.js';
import { icon } from './icons.js';

export const REPEATS = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };
const DAY = 86400000;

export function parseAt(at) {
  const m = String(at || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0);
}
const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const toAt = (date, time, allDay) => (allDay ? date : `${date}T${time || '09:00'}`);

export function readReminder(el) {
  return {
    id: el.getAttribute('data-rid') || '',
    at: el.getAttribute('data-at') || '',
    allDay: el.getAttribute('data-allday') === '1',
    repeat: el.getAttribute('data-repeat') || 'none',
    done: el.getAttribute('data-done') === '1',
    title: el.getAttribute('data-title') || 'Reminder'
  };
}

export function writeReminder(el, r) {
  el.setAttribute('class', `nb-reminder${r.done ? ' is-done' : ''}`);
  el.setAttribute('data-rid', r.id);
  el.setAttribute('data-at', r.at);
  el.setAttribute('data-allday', r.allDay ? '1' : '0');
  el.setAttribute('data-repeat', r.repeat || 'none');
  el.setAttribute('data-done', r.done ? '1' : '0');
  el.setAttribute('data-title', r.title || 'Reminder');
  el.textContent = chipText(r);
}

export function fmtWhen(r, { short = false } = {}) {
  const d = parseAt(r.at);
  if (!d) return '';
  const now = new Date();
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  let s = d.toLocaleDateString([], opts);
  if (!r.allDay) s += (short ? ' ' : ', ') + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (r.repeat && r.repeat !== 'none' && !short) s += ` · ${REPEATS[r.repeat].toLowerCase()}`;
  return s;
}

export const chipText = r => `⏰ ${r.title} · ${fmtWhen(r)}`;

export function extractReminders(html) {
  if (!html || !html.includes('nb-reminder')) return [];
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return [...doc.querySelectorAll('span.nb-reminder')].map(readReminder).filter(r => r.id && parseAt(r.at));
}

function step(d, repeat, n) {
  const x = new Date(d);
  if (repeat === 'daily') x.setDate(x.getDate() + n);
  else if (repeat === 'weekly') x.setDate(x.getDate() + 7 * n);
  else if (repeat === 'monthly') x.setMonth(x.getMonth() + n);
  else if (repeat === 'yearly') x.setFullYear(x.getFullYear() + n);
  return x;
}

// All times the reminder happens between start and end (Dates).
export function occurrences(r, start, end) {
  const first = parseAt(r.at);
  if (!first) return [];
  if (!r.repeat || r.repeat === 'none') return first >= start && first < end ? [first] : [];
  const out = [];
  let n = 0;
  if (first < start) {
    const per = { daily: DAY, weekly: 7 * DAY, monthly: 28 * DAY, yearly: 365 * DAY }[r.repeat] || DAY;
    n = Math.max(0, Math.floor((start - first) / per) - 2);
  }
  for (let i = 0; i < 2000; i++, n++) {
    const d = step(first, r.repeat, n);
    if (d >= end) break;
    if (d >= start) out.push(d);
  }
  return out;
}

// ---------- Calendar apps ----------
const icsDate = (d, allDay) => (allDay ? ymd(d).replace(/-/g, '') : `${ymd(d).replace(/-/g, '')}T${hm(d).replace(':', '')}00`);
const RRULE = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };

export function icsFor(r, noteTitle = '') {
  const d = parseAt(r.at);
  const end = r.allDay ? new Date(d.getTime() + DAY) : new Date(d.getTime() + 30 * 60000);
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Notebook//EN', 'BEGIN:VEVENT',
    `UID:${r.id}@my-notebook`, `DTSTAMP:${stamp}`,
    r.allDay ? `DTSTART;VALUE=DATE:${icsDate(d, true)}` : `DTSTART:${icsDate(d)}`,
    r.allDay ? `DTEND;VALUE=DATE:${icsDate(end, true)}` : `DTEND:${icsDate(end)}`,
    `SUMMARY:${esc(r.title)}`,
    noteTitle ? `DESCRIPTION:${esc('From the note "' + noteTitle + '" in My Notebook')}` : null,
    RRULE[r.repeat] ? `RRULE:FREQ=${RRULE[r.repeat]}` : null,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(r.title)}`, r.allDay ? 'TRIGGER:PT9H' : 'TRIGGER:-PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'
  ].filter(Boolean);
  return lines.join('\r\n');
}

export function googleCalendarUrl(r, noteTitle = '') {
  const d = parseAt(r.at);
  const end = r.allDay ? new Date(d.getTime() + DAY) : new Date(d.getTime() + 30 * 60000);
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: r.title,
    dates: `${icsDate(d, r.allDay)}/${icsDate(end, r.allDay)}`,
    details: noteTitle ? `From the note "${noteTitle}" in My Notebook` : 'From My Notebook'
  });
  try { p.set('ctz', Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { /* ignore */ }
  if (RRULE[r.repeat]) p.set('recur', `RRULE:FREQ=${RRULE[r.repeat]}`);
  return 'https://calendar.google.com/calendar/render?' + p.toString();
}

// ---------- Calendar view ----------
const cal = { month: null, selected: null };

// items: [{...reminder, noteId, noteTitle}]
export function renderCalendar(container, items, { onOpen, onToggle, onNew }) {
  const today = new Date();
  if (!cal.month) cal.month = new Date(today.getFullYear(), today.getMonth(), 1);
  if (!cal.selected) cal.selected = ymd(today);
  container.innerHTML = '';

  const monthStart = cal.month;
  const gridStart = new Date(monthStart);
  gridStart.setDate(1 - ((monthStart.getDay() + 6) % 7)); // weeks start on Monday
  const gridEnd = new Date(gridStart.getTime());
  gridEnd.setDate(gridEnd.getDate() + 42);

  const byDay = new Map();
  for (const it of items) {
    for (const d of occurrences(it, gridStart, gridEnd)) {
      const k = ymd(d);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push({ ...it, when: d });
    }
  }

  const head = h('div', { class: 'cal-head' },
    h('button', { class: 'icon-btn sm', type: 'button', title: 'Previous month', html: icon('chevLeft', 18), onclick: () => { cal.month = new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1); renderCalendar(container, items, { onOpen, onToggle, onNew }); } }),
    h('div', { class: 'cal-title', text: monthStart.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
    h('button', { class: 'icon-btn sm', type: 'button', title: 'Next month', html: icon('chevRight', 18), onclick: () => { cal.month = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1); renderCalendar(container, items, { onOpen, onToggle, onNew }); } }),
    h('button', { class: 'btn sm', type: 'button', text: 'Today', onclick: () => { cal.month = new Date(today.getFullYear(), today.getMonth(), 1); cal.selected = ymd(today); renderCalendar(container, items, { onOpen, onToggle, onNew }); } }),
    h('button', { class: 'btn sm primary', type: 'button', html: icon('plus', 16) + ' Reminder', onclick: () => onNew(cal.selected) }));

  const grid = h('div', { class: 'cal-grid' });
  const base = new Date(2024, 0, 1); // a Monday
  for (let i = 0; i < 7; i++) {
    const d = new Date(base); d.setDate(base.getDate() + i);
    grid.append(h('div', { class: 'cal-dow', text: d.toLocaleDateString([], { weekday: 'narrow' }) }));
  }
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart); d.setDate(gridStart.getDate() + i);
    const k = ymd(d);
    const list = byDay.get(k) || [];
    const cell = h('button', {
      type: 'button',
      class: `cal-day ${d.getMonth() !== monthStart.getMonth() ? 'other' : ''} ${k === ymd(today) ? 'today' : ''} ${k === cal.selected ? 'sel' : ''}`,
      title: list.length ? `${list.length} reminder${list.length > 1 ? 's' : ''}` : ''
    }, h('span', { class: 'cal-num', text: String(d.getDate()) }));
    if (list.length) {
      const dots = h('span', { class: 'cal-dots' });
      for (const it of list.slice(0, 3)) dots.append(h('i', { class: it.done ? 'done' : it.when < today ? 'late' : '' }));
      cell.append(dots);
    }
    cell.onclick = () => { cal.selected = k; renderCalendar(container, items, { onOpen, onToggle, onNew }); };
    grid.append(cell);
  }

  const itemRow = (it, showDate) => {
    const box = h('input', { type: 'checkbox', checked: !!it.done, title: it.done ? 'Mark as not done' : 'Mark as done' });
    box.onclick = e => { e.stopPropagation(); onToggle(it.noteId, it.id, box.checked); };
    const late = !it.done && it.when < today;
    const when = showDate
      ? it.when.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + (it.allDay ? '' : ' ' + it.when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
      : (it.allDay ? 'All day' : it.when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    const row = h('div', { class: `cal-item ${it.done ? 'done' : ''} ${late ? 'late' : ''}`, role: 'button', tabindex: '0' },
      box,
      h('div', { class: 'cal-item-main' },
        h('div', { class: 'cal-item-title', text: it.title }),
        h('div', { class: 'cal-item-meta' },
          h('span', { text: when + (it.repeat && it.repeat !== 'none' ? ' · ' + REPEATS[it.repeat].toLowerCase() : '') }),
          h('span', { class: 'cal-item-note', html: icon('notes', 12) + escapeHtml(it.noteTitle || 'Untitled') }))));
    row.onclick = () => onOpen(it.noteId, it.id);
    row.onkeydown = e => { if (e.key === 'Enter') onOpen(it.noteId, it.id); };
    return row;
  };

  const sel = parseAt(cal.selected);
  const dayList = (byDay.get(cal.selected) || []).sort((a, b) => a.when - b.when);
  const daySec = h('div', { class: 'cal-section' },
    h('h3', { text: sel.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }) }),
    ...(dayList.length ? dayList.map(it => itemRow(it, false)) : [h('p', { class: 'hint', text: 'No reminders on this day.' })]));

  // Overdue (one-off, not done) and coming up (next 14 days)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const overdue = items.filter(it => !it.done && (!it.repeat || it.repeat === 'none') && parseAt(it.at) < today)
    .map(it => ({ ...it, when: parseAt(it.at) })).sort((a, b) => a.when - b.when);
  const upcoming = [];
  for (const it of items) {
    if (it.done) continue;
    for (const d of occurrences(it, today, new Date(start.getTime() + 15 * DAY))) upcoming.push({ ...it, when: d });
  }
  upcoming.sort((a, b) => a.when - b.when);

  container.append(head, grid, daySec);
  if (overdue.length) container.append(h('div', { class: 'cal-section' }, h('h3', { class: 'late', text: `Overdue (${overdue.length})` }), ...overdue.map(it => itemRow(it, true))));
  container.append(h('div', { class: 'cal-section' }, h('h3', { text: 'Coming up (next 2 weeks)' }),
    ...(upcoming.length ? upcoming.slice(0, 40).map(it => itemRow(it, true)) : [h('p', { class: 'hint', text: 'Nothing coming up. Add a reminder in any note with the Reminder button.' })])));
}

// ---------- Alerts while the app is open ----------
function notifiedStore() {
  try { return JSON.parse(localStorage.getItem('nb-notified') || '{}'); } catch { return {}; }
}

export function startReminderAlerts(getItems, onDue) {
  const tick = () => {
    const now = Date.now();
    const seen = notifiedStore();
    let changed = false;
    for (const it of getItems()) {
      if (it.done) continue;
      for (const d of occurrences(it, new Date(now - DAY), new Date(now + 1000))) {
        const key = `${it.id}@${d.getTime()}`;
        if (seen[key]) continue;
        seen[key] = now;
        changed = true;
        onDue(it, d);
      }
    }
    if (changed) {
      for (const [k, t] of Object.entries(seen)) if (now - t > 45 * DAY) delete seen[k];
      localStorage.setItem('nb-notified', JSON.stringify(seen));
    }
  };
  setTimeout(tick, 3000);
  return setInterval(tick, 30000);
}
