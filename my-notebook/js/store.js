// App state: sections, notes, settings and on-device preferences.
// Everything is saved on the device first (IndexedDB) and marked "dirty"
// until the sync engine has copied it to Google Drive.

import { db, kv } from './db.js';
import { uid } from './util.js';

export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => {
  const l = e => fn(e.detail);
  bus.addEventListener(type, l);
  return () => bus.removeEventListener(type, l);
};

export const SECTION_COLORS = ['#5b5bd6', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6', '#64748b', '#14b8a6', '#f97316'];

export const DEFAULT_AI = [
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/new', copy: true },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', copy: true },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', copy: true },
  { id: 'copilot', name: 'Copilot', url: 'https://copilot.microsoft.com/', copy: true }
];

export const state = {
  sections: new Map(), // id -> full section record
  notes: new Map(),    // id -> light index entry (no html)
  settings: null,      // synced settings record (AI buttons, account list)
  accounts: {},        // on-device Google account info, keyed by email
  prefs: {},           // on-device preferences
  deviceId: null
};

// Fields that only matter on this device and are never uploaded.
const LOCAL_FIELDS = ['acct', 'fileId', 'baseU', 'dirty'];

export function toRemote(type, rec) {
  const o = { ...rec };
  for (const k of LOCAL_FIELDS) delete o[k];
  o.type = type;
  o.v = 1;
  return o;
}

function indexEntry(n) {
  return {
    id: n.id,
    sectionId: n.sectionId || null,
    title: n.title || '',
    text: (n.text || '').slice(0, 20000),
    createdAt: n.createdAt || 0,
    updatedAt: n.updatedAt || 0,
    pinned: !!n.pinned,
    trashed: n.trashed || 0,
    deleted: !!n.deleted,
    dirty: !!n.dirty,
    acct: n.acct || null,
    fileId: n.fileId || null,
    reminders: Array.isArray(n.reminders) ? n.reminders : []
  };
}

export async function loadAll() {
  let deviceId = await kv.get('deviceId');
  if (!deviceId) { deviceId = uid('d'); await kv.set('deviceId', deviceId); }
  state.deviceId = deviceId;
  state.prefs = Object.assign(
    { theme: 'auto', cacheImages: false, signIn: 'auto', sort: 'updated', dismissed: {}, clientId: '' },
    (await kv.get('prefs')) || {}
  );
  state.accounts = (await kv.get('accounts')) || {};
  state.settings = (await kv.get('settings')) || {
    id: 'settings', aiTools: DEFAULT_AI.map(t => ({ ...t })), accounts: [], fullAccounts: [],
    createdAt: Date.now(), updatedAt: 0, dirty: false, acct: null, fileId: null, baseU: 0
  };
  if (!state.settings.fullAccounts) state.settings.fullAccounts = [];
  state.sections.clear();
  for (const s of await db.getAll('sections')) state.sections.set(s.id, s);
  state.notes.clear();
  for (const n of await db.getAll('notes')) state.notes.set(n.id, indexEntry(n));
}

// ---- requestSync is wired up by the sync module (avoids a circular import)
export let requestSync = () => {};
export function setSyncRequester(fn) { requestSync = fn; }

// ---- Generic record access (used by sync) ----
export async function getRecord(type, id) {
  if (type === 'settings') return state.settings ? { ...state.settings } : null;
  return db.get(type === 'note' ? 'notes' : 'sections', id);
}

export async function putRecord(type, rec) {
  if (type === 'settings') {
    state.settings = rec;
    await kv.set('settings', rec);
    emit('settings');
    return;
  }
  if (type === 'note') {
    await db.put('notes', rec);
    state.notes.set(rec.id, indexEntry(rec));
    emit('notes', { id: rec.id });
  } else {
    await db.put('sections', rec);
    state.sections.set(rec.id, rec);
    emit('sections');
  }
}

export function dirtyRecords() {
  const out = [];
  if (state.settings?.dirty) out.push(['settings', 'settings']);
  for (const s of state.sections.values()) if (s.dirty) out.push(['section', s.id]);
  for (const n of state.notes.values()) if (n.dirty) out.push(['note', n.id]);
  return out;
}

const nextTime = prev => Math.max(Date.now(), (prev || 0) + 1);

// ---- Sections ----
export function liveSections() {
  return [...state.sections.values()].filter(s => !s.deleted);
}

export function childSections(parentId) {
  return liveSections().filter(s => (s.parentId || null) === (parentId || null))
    .sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name));
}

export function descendantIds(id) {
  const out = [id];
  for (let i = 0; i < out.length; i++) {
    for (const c of liveSections()) if (c.parentId === out[i]) out.push(c.id);
  }
  return out;
}

export async function createSection({ name, parentId = null, color }) {
  const sibs = childSections(parentId);
  const now = Date.now();
  const s = {
    id: uid('s'), name, parentId, color: color || SECTION_COLORS[state.sections.size % SECTION_COLORS.length],
    order: sibs.length ? Math.max(...sibs.map(x => x.order || 0)) + 1 : 0,
    createdAt: now, updatedAt: now, deleted: false,
    dirty: true, acct: null, fileId: null, baseU: 0
  };
  await putRecord('section', s);
  requestSync();
  return s;
}

export async function updateSection(id, patch) {
  const cur = state.sections.get(id);
  if (!cur) return;
  const s = { ...cur, ...patch, updatedAt: nextTime(cur.updatedAt), dirty: true };
  await putRecord('section', s);
  requestSync();
  return s;
}

// ---- Notes ----
export async function createNote({ sectionId = null, title = '', html = '' } = {}) {
  const now = Date.now();
  const n = {
    id: uid('n'), sectionId, title, html, text: '', reminders: [], createdAt: now, updatedAt: now,
    pinned: false, trashed: 0, deleted: false,
    dirty: true, acct: null, fileId: null, baseU: 0
  };
  await putRecord('note', n);
  return n;
}

export const getNote = id => db.get('notes', id);

export async function updateNote(id, patch, { sync = true } = {}) {
  const cur = await db.get('notes', id);
  if (!cur) return null;
  const n = { ...cur, ...patch, updatedAt: nextTime(cur.updatedAt), dirty: true };
  await putRecord('note', n);
  if (sync) requestSync();
  return n;
}

// Remove a note that was never uploaded (e.g. an empty note the user abandoned).
export async function discardNote(id) {
  const cur = await db.get('notes', id);
  if (!cur) return;
  if (cur.fileId) return updateNote(id, { deleted: true, html: '', text: '', title: '' });
  await db.del('notes', id);
  state.notes.delete(id);
  emit('notes', { id });
}

// ---- Settings (synced) ----
export async function updateSettings(patch) {
  const cur = state.settings;
  const s = { ...cur, ...patch, updatedAt: nextTime(cur.updatedAt), dirty: true };
  await putRecord('settings', s);
  requestSync();
  return s;
}

// ---- On-device preferences and account info ----
export async function savePrefs(patch) {
  Object.assign(state.prefs, patch);
  await kv.set('prefs', state.prefs);
  emit('prefs');
}

export async function saveAccounts() {
  await kv.set('accounts', state.accounts);
  emit('accounts');
}

export function clientId() {
  return (state.prefs.clientId || window.NOTEBOOK_CONFIG?.googleClientId || '').trim();
}
