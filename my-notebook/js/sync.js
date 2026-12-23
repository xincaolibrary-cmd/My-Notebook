// Sync engine: keeps this device and Google Drive in step.
//
// Every section, note and the settings are separate small files in
// "My Notebook/records" on Google Drive. Pictures are in "My Notebook/images".
// When the Drive account that receives new records is nearly full, new records
// (and pictures) go to the next Google account in the list instead.
//
// If the same note was changed on two devices before they synced, both
// versions are kept: the other one is saved as "... (conflict copy)".

import * as drive from './drive.js';
import { db, kv } from './db.js';
import {
  state, emit, getRecord, putRecord, dirtyRecords, toRemote, saveAccounts,
  setSyncRequester, updateSettings, clientId
} from './store.js';
import { tokenFor, tokenValid } from './auth.js';
import { uid, fmtDate } from './util.js';
import { registerUploaded, fixLocalRefs, cacheUploadedBlob } from './images.js';

export const NEARLY_FULL_BYTES = 250 * 1024 * 1024; // stop adding new records when less than this is free
const QUOTA_CHECK_MS = 10 * 60 * 1000;

export const syncState = { running: false, lastSync: 0, lastError: '', conflicts: 0 };

const hooks = { beforeSync: async () => {} };
export function setSyncHooks(h) { Object.assign(hooks, h); }

let timer = null;
let again = false;

export function requestSync(delay = 4000) {
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), delay);
}
setSyncRequester(requestSync);

export async function loadSyncState() {
  syncState.lastSync = (await kv.get('lastSync')) || 0;
}

// ---------- Accounts ----------
export function registry() { return state.settings?.accounts || []; }

export function isFull(email) {
  const a = state.accounts[email];
  if (a && a.quotaAt) return !!a.full;
  return (state.settings?.fullAccounts || []).includes(email);
}

// The account that receives new records and pictures.
export function writeAccount() {
  const reg = registry();
  for (const e of reg) if (!isFull(e)) return e;
  return reg[reg.length - 1] || null;
}

export function accountsNotOnThisDevice() { return registry().filter(e => !state.accounts[e]); }
export function expiredAccounts() { return registry().filter(e => state.accounts[e] && !tokenValid(e)); }

function applyQuota(a, q) {
  if (!q) return;
  const limit = Number(q.limit) || 0;
  const usage = Number(q.usage) || 0;
  a.quota = { limit, usage };
  a.quotaAt = Date.now();
  a.full = limit > 0 && limit - usage < NEARLY_FULL_BYTES;
}

async function syncFullList(email) {
  const list = new Set(state.settings.fullAccounts || []);
  const full = !!state.accounts[email]?.full;
  if (full === list.has(email)) return;
  if (full) list.add(email); else list.delete(email);
  await updateSettings({ fullAccounts: [...list] });
}

// Called after Google sign-in gives us a token.
export async function acceptToken({ token, expiresIn }, { allowNew = false, expected = '' } = {}) {
  const info = await drive.about(token);
  const email = info?.user?.emailAddress;
  if (!email) throw new Error('Could not read the Google account address.');
  if (!registry().includes(email) && !allowNew && registry().length) {
    throw new Error(`${email} is not one of this notebook's Google accounts. Please sign in again and choose ${expected || registry()[0]}. To add a new account, use "Add another Google account" in Settings.`);
  }
  const a = state.accounts[email] || (state.accounts[email] = { email });
  a.name = info.user.displayName || '';
  a.token = token;
  delete a.signedOut;
  a.exp = Date.now() + Math.max(60, (expiresIn || 3599) - 60) * 1000;
  applyQuota(a, info.storageQuota);
  await saveAccounts();
  if (!registry().includes(email)) {
    await updateSettings({ accounts: [...registry(), email] });
  }
  await syncFullList(email);
  emit('accounts');
  requestSync(50);
  return email;
}

export async function signOutDevice() {
  for (const a of Object.values(state.accounts)) { a.token = null; a.exp = 0; a.signedOut = true; } // no automatic sign-in after this
  await saveAccounts();
  emit('accounts');
}

function expire(email) {
  const a = state.accounts[email];
  if (a) { a.token = null; a.exp = 0; saveAccounts(); }
}

// ---------- Status for the sync chip ----------
export function computeStatus() {
  if (!clientId()) return { kind: 'local', text: 'Saved on this device only' };
  if (!Object.keys(state.accounts).length) return { kind: 'local', text: 'Connect Google Drive to sync' };
  if (!navigator.onLine) return { kind: 'offline', text: 'Offline · changes are saved here' };
  if (syncState.running) return { kind: 'syncing', text: 'Syncing…' };
  const expired = expiredAccounts();
  if (expired.length) return { kind: 'auth', text: 'Sign in to sync', email: expired[0] };
  if (syncState.lastError) return { kind: 'error', text: 'Sync problem · tap for details' };
  const waiting = dirtyRecords().length;
  if (waiting) return { kind: 'ok', text: `${waiting} change${waiting > 1 ? 's' : ''} waiting to sync` };
  if (syncState.lastSync) return { kind: 'ok', text: `Synced ${fmtDate(syncState.lastSync).toLowerCase()}` };
  return { kind: 'ok', text: 'Ready to sync' };
}

// ---------- Pending Drive deletions ----------
async function queueDelete(acct, fileId) {
  if (!acct || !fileId) return;
  const list = (await kv.get('pendingDeletes')) || [];
  if (!list.some(d => d.fileId === fileId)) list.push({ acct, fileId, tries: 0 });
  await kv.set('pendingDeletes', list);
}
export { queueDelete };

function isLinkedFile(fileId) {
  if (state.settings?.fileId === fileId) return true;
  for (const s of state.sections.values()) if (s.fileId === fileId) return true;
  for (const n of state.notes.values()) if (n.fileId === fileId) return true;
  return false;
}

async function processDeletes() {
  const list = (await kv.get('pendingDeletes')) || [];
  if (!list.length) return;
  const remaining = [];
  for (const d of list) {
    if (isLinkedFile(d.fileId)) continue; // still in use: never delete
    const token = tokenFor(d.acct);
    if (!token) { remaining.push(d); continue; }
    try {
      await drive.deleteFile(token, d.fileId);
    } catch (e) {
      if (e instanceof drive.AuthError) expire(d.acct);
      if (++d.tries < 6) remaining.push(d);
    }
  }
  await kv.set('pendingDeletes', remaining);
}

// ---------- Main sync ----------
export async function syncNow() {
  clearTimeout(timer);
  if (syncState.running) { again = true; return; }
  if (!navigator.onLine) { emit('sync'); return; }
  const emails = [...new Set([...registry(), ...Object.keys(state.accounts)])].filter(tokenValid);
  if (!emails.length) { emit('sync'); return; }
  syncState.running = true;
  syncState.lastError = '';
  emit('sync');
  try {
    await hooks.beforeSync();
    for (const email of emails) {
      try {
        await prepare(email);
        await pull(email);
      } catch (e) { handleError(email, e); }
    }
    await uploadImages();
    await push();
    await processDeletes();
    if (!syncState.lastError) {
      syncState.lastSync = Date.now();
      await kv.set('lastSync', syncState.lastSync);
    }
  } catch (e) {
    console.error(e);
    syncState.lastError = e.message || String(e);
  } finally {
    syncState.running = false;
    emit('sync');
    if (again) { again = false; requestSync(300); }
  }
}

function handleError(email, e) {
  console.warn('Sync', email, e);
  if (e instanceof drive.AuthError) { expire(email); return; }
  syncState.lastError = e.message || String(e);
}

async function prepare(email) {
  const a = state.accounts[email];
  const token = tokenFor(email);
  if (!a.dataId || !a.imagesId || !a.filesId) {
    Object.assign(a, await drive.ensureFolders(token));
    await saveAccounts();
  }
  if (!a.quotaAt || Date.now() - a.quotaAt > QUOTA_CHECK_MS) {
    const info = await drive.about(token);
    applyQuota(a, info.storageQuota);
    await saveAccounts();
    await syncFullList(email);
  }
}

export async function refreshQuota(email) {
  const token = tokenFor(email);
  if (!token) return;
  const a = state.accounts[email];
  const info = await drive.about(token);
  applyQuota(a, info.storageQuota);
  await saveAccounts();
  await syncFullList(email);
}

const TYPE_ORDER = { settings: 0, section: 1, note: 2 };

async function pull(email) {
  const a = state.accounts[email];
  const token = tokenFor(email);
  const since = a.watermark ? new Date(Date.parse(a.watermark) - 15000).toISOString() : null;
  const files = await drive.listRecords(token, a.dataId, since);
  files.sort((x, y) =>
    ((TYPE_ORDER[x.appProperties?.nbType] ?? 9) - (TYPE_ORDER[y.appProperties?.nbType] ?? 9)) ||
    (x.modifiedTime || '').localeCompare(y.modifiedTime || ''));
  let wm = a.watermark || '';
  for (const f of files) {
    const ap = f.appProperties || {};
    if (ap.nbType && ap.nbId && TYPE_ORDER[ap.nbType] !== undefined) {
      await applyRemote(email, token, f, ap.nbType, ap.nbId, Number(ap.nbU) || 0);
    }
    if ((f.modifiedTime || '') > wm) wm = f.modifiedTime;
  }
  a.watermark = wm;
  await saveAccounts();
}

function regIndex(email) {
  const i = registry().indexOf(email);
  return i < 0 ? 999 : i;
}

// Which of two copies of the same version to keep (both devices must agree).
function preferNew(newAcct, newId, oldAcct, oldId) {
  const a = regIndex(newAcct), b = regIndex(oldAcct);
  if (a !== b) return a > b; // copies move forward to newer accounts
  return newId > oldId;
}

async function relink(L, email, fileId) {
  if (L.fileId && L.fileId !== fileId) await queueDelete(L.acct, L.fileId);
  L.fileId = fileId;
  L.acct = email;
}

async function applyRemote(email, token, f, type, id, u) {
  if (type === 'settings') return applySettings(email, token, f, u);
  const L = await getRecord(type, id);
  if (!L) return adopt(email, token, f, type, null, u);

  const linkedNow = !L.fileId;
  if (linkedNow) { L.fileId = f.id; L.acct = email; }
  const isOurFile = L.fileId === f.id;
  const base = L.baseU || 0;

  if (!L.dirty) {
    if (u > (L.updatedAt || 0)) return adopt(email, token, f, type, L, u);
    if (!isOurFile) {
      if (u < (L.updatedAt || 0)) { await queueDelete(email, f.id); return; }
      // Same version stored twice (e.g. after moving to another account).
      if (preferNew(email, f.id, L.acct, L.fileId)) { await relink(L, email, f.id); L.baseU = u; await putRecord(type, L); }
      else await queueDelete(email, f.id);
      return;
    }
    if (linkedNow || base !== u) { L.baseU = Math.max(base, u); await putRecord(type, L); }
    return;
  }

  // Changed on this device and not uploaded yet.
  if (u <= base) {
    if (!isOurFile && u < base) await queueDelete(email, f.id);
    else if (linkedNow) await putRecord(type, L);
    return;
  }
  // Changed on another device too.
  const R = await drive.getJson(token, f.id);
  if (type === 'note') return resolveNoteConflict(email, f, L, R, u);
  if (u > (L.updatedAt || 0)) return adoptData(email, f, type, R, L, u);
  await relink(L, email, f.id);
  L.baseU = u;
  await putRecord(type, L);
}

async function adopt(email, token, f, type, L, u) {
  const R = await drive.getJson(token, f.id);
  return adoptData(email, f, type, R, L, u);
}

async function adoptData(email, f, type, R, L, u) {
  if (!R || R.id === undefined) return;
  const cur = await getRecord(type, R.id);
  // The user edited this record while we were downloading: deal with it next time.
  if (cur && L && cur.updatedAt !== L.updatedAt) return;
  if (cur && !L && cur.dirty) return;
  const rec = { ...R, fileId: f.id, acct: email, baseU: u || Number(R.updatedAt) || 0, dirty: false };
  delete rec.type;
  delete rec.v;
  const prev = cur || L;
  if (prev && prev.fileId && prev.fileId !== f.id) await queueDelete(prev.acct, prev.fileId);
  await putRecord(type, rec);
  if (type === 'note') emit('remote-note', { id: rec.id });
}

async function resolveNoteConflict(email, f, L, R, u) {
  const same = (R.html || '') === (L.html || '') && (R.title || '') === (L.title || '') &&
    (R.sectionId || null) === (L.sectionId || null) && !!R.trashed === !!L.trashed &&
    !!R.deleted === !!L.deleted && !!R.pinned === !!L.pinned;
  if (same || (R.deleted && !L.deleted)) {
    // Nothing really clashes (or it was deleted elsewhere while edited here: keep the edit).
    await relink(L, email, f.id);
    L.baseU = u;
    await putRecord('note', L);
    return;
  }
  if (L.deleted && !R.deleted) return adoptData(email, f, 'note', R, L, u);

  const cur = await getRecord('note', L.id);
  if (!cur || cur.updatedAt !== L.updatedAt) return;
  const now = Date.now();
  const copy = {
    ...L, id: uid('n'), title: `${L.title || 'Untitled'} (conflict copy)`,
    createdAt: now, updatedAt: now, dirty: true, fileId: null, acct: null, baseU: 0
  };
  await putRecord('note', copy);
  await adoptData(email, f, 'note', R, L, u);
  syncState.conflicts++;
  emit('conflict', { id: L.id, copyId: copy.id });
}

async function applySettings(email, token, f, u) {
  const L = state.settings;
  if (L.fileId === f.id && (L.baseU || 0) >= u) return;
  const R = await drive.getJson(token, f.id);
  const neverSynced = !L.baseU && !L.fileId;
  const remoteNewer = neverSynced || u > (L.updatedAt || 0);
  const accounts = [...new Set([...(R.accounts || []), ...(L.accounts || [])])];
  const fullAccounts = remoteNewer ? (R.fullAccounts || []) : (L.fullAccounts || []);
  const aiTools = remoteNewer ? (R.aiTools || L.aiTools) : L.aiTools;

  // Settings live in the main (first) account. If two copies exist, every
  // device must pick the same one to keep.
  const main = accounts[0];
  let fileId = L.fileId, acct = L.acct, baseU = L.baseU || 0;
  let keepRemote;
  if (!fileId || fileId === f.id) keepRemote = true;
  else if ((email === main) !== (acct === main)) keepRemote = email === main;
  else keepRemote = f.id > fileId;
  if (keepRemote) {
    if (fileId && fileId !== f.id) await queueDelete(acct, fileId);
    fileId = f.id; acct = email; baseU = u;
  } else {
    await queueDelete(email, f.id);
  }
  const sameAccounts = accounts.length === (R.accounts || []).length;
  const dirty = !(remoteNewer && sameAccounts && fileId === f.id) || (!!L.dirty && !remoteNewer);
  const rec = {
    ...L, id: 'settings', aiTools, accounts, fullAccounts,
    updatedAt: Math.max(u, L.updatedAt || 0) + (dirty && remoteNewer ? 1 : 0),
    fileId, acct, baseU, dirty
  };
  const newAccounts = accounts.filter(e => !(L.accounts || []).includes(e));
  await putRecord('settings', rec);
  if (newAccounts.length) emit('accounts');
}

// ---------- Upload ----------
async function push() {
  for (const [type, id] of dirtyRecords()) {
    const L = await getRecord(type, id);
    if (!L || !L.dirty) continue;
    let target = L.acct;
    if (type === 'settings') target = registry()[0] || L.acct;
    if (!target) target = writeAccount();
    if (!target || !tokenValid(target)) continue;
    try {
      await pushOne(type, L, target);
    } catch (e) {
      if (e instanceof drive.StorageFullError && type === 'settings') {
        // The account list must stay in the main account, where every device looks for it.
        syncState.lastError = `The Google Drive for ${target} (your main account) is completely full. Free a little space in it so your account list can sync to your other devices.`;
      } else if (e instanceof drive.StorageFullError) {
        const a = state.accounts[target];
        if (a) { a.full = true; a.quotaAt = Date.now(); await saveAccounts(); await syncFullList(target); }
        const next = writeAccount();
        if (next && next !== target && tokenValid(next)) {
          try { await pushOne(type, L, next); } catch (e2) { handleError(next, e2); }
        } else {
          syncState.lastError = `The Google Drive for ${target} is full. Add another Google account in Settings to keep syncing.`;
        }
      } else {
        handleError(target, e);
      }
    }
  }
}

async function pushOne(type, L, target) {
  const token = tokenFor(target);
  const a = state.accounts[target];
  if (!a.dataId) { Object.assign(a, await drive.ensureFolders(token)); await saveAccounts(); }
  if (type === 'note' && L.html && L.html.includes('data-local=')) {
    const fixed = fixLocalRefs(L.html);
    if (fixed !== L.html) {
      L.html = fixed;
      const cur = await getRecord('note', L.id);
      if (cur && cur.updatedAt === L.updatedAt) { cur.html = fixed; await putRecord('note', cur); }
    }
  }
  const payload = toRemote(type, L);
  const props = { nbType: type, nbId: L.id, nbU: String(L.updatedAt) };
  let res = null;
  if (L.fileId && L.acct === target) {
    try { res = await drive.updateJson(token, L.fileId, payload, props); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  if (!res) {
    try {
      res = await drive.createJson(token, a.dataId, `${type}-${L.id}.json`, payload, props);
    } catch (e) {
      if (e.status !== 404) throw e;
      Object.assign(a, await drive.ensureFolders(token)); // folder was removed in Drive
      await saveAccounts();
      res = await drive.createJson(token, a.dataId, `${type}-${L.id}.json`, payload, props);
    }
    if (L.fileId && L.fileId !== res.id) await queueDelete(L.acct, L.fileId);
  }
  const cur = await getRecord(type, L.id);
  if (cur) {
    cur.fileId = res.id;
    cur.acct = target;
    cur.baseU = L.updatedAt;
    if (cur.updatedAt === L.updatedAt) cur.dirty = false;
    await putRecord(type, cur);
  }
}

const folderFor = (a, b) => (b.kind === 'file' ? a.filesId || a.imagesId : a.imagesId);

async function uploadImages() {
  const pending = await db.getAll('blobs');
  for (const b of pending) {
    if (!b.fileId) {
      let target = writeAccount();
      if (!target || !tokenValid(target)) continue;
      const a = state.accounts[target];
      try {
        const res = await drive.uploadBlob(tokenFor(target), folderFor(a, b), b.name || `picture-${b.id}`, b.blob, { nbRole: b.kind === 'file' ? 'file' : 'image', nbNote: b.noteId || '' });
        b.fileId = res.id; b.acct = target;
      } catch (e) {
        if (e instanceof drive.StorageFullError) {
          a.full = true; a.quotaAt = Date.now(); await saveAccounts(); await syncFullList(target);
          const next = writeAccount();
          if (next && next !== target && tokenValid(next)) {
            try {
              const na = state.accounts[next];
              if (!na.filesId) Object.assign(na, await drive.ensureFolders(tokenFor(next)));
              const res = await drive.uploadBlob(tokenFor(next), folderFor(na, b), b.name || `picture-${b.id}`, b.blob, { nbRole: b.kind === 'file' ? 'file' : 'image', nbNote: b.noteId || '' });
              b.fileId = res.id; b.acct = next;
            } catch (e2) { handleError(next, e2); continue; }
          } else {
            syncState.lastError = `The Google Drive for ${target} is full. Add another Google account in Settings to keep syncing.`;
            continue;
          }
        } else { handleError(target, e); continue; }
      }
      await db.put('blobs', b);
    }
    await finishImage(b);
  }
}

async function finishImage(b) {
  await registerUploaded(b.id, b.fileId, b.acct);
  emit('image-uploaded', { localId: b.id, fileId: b.fileId, acct: b.acct });
  if (b.noteId) {
    const n = await getRecord('note', b.noteId);
    if (n && n.html && n.html.includes(`data-local="${b.id}"`)) {
      n.html = fixLocalRefs(n.html);
      n.updatedAt = Math.max(Date.now(), (n.updatedAt || 0) + 1);
      n.dirty = true;
      await putRecord('note', n);
    }
  }
  if (b.kind !== 'file') await cacheUploadedBlob(b.fileId, b.blob);
  await db.del('blobs', b.id);
}

// Drive file ids of pictures used in a piece of note HTML.
export function imageRefs(html) {
  if (!html || !html.includes('data-file')) return [];
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return [...doc.querySelectorAll('img[data-file], figure[data-file]')].map(el => ({
    fileId: el.getAttribute('data-file'), acct: el.getAttribute('data-acct') || ''
  }));
}
