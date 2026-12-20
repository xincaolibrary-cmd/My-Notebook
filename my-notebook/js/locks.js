// Section passwords.
// A section with a password (and everything inside it, including its
// sub-sections) stays hidden until the password is entered on this device.
// Unlocking lasts until the app is closed, "Lock" is chosen, or the app has
// been in the background for a while.
//
// Only a salted PBKDF2 hash of the password is stored (and synced), so the
// password itself is never saved anywhere. A recovery code, shown once when
// the password is set, can replace a forgotten password; it is stored the
// same way (as a hash only). Note: this hides notes inside the
// app; it does not encrypt the note files kept in Google Drive.

import { state, updateSection, emit } from './store.js';

const ITERATIONS = 210000;
const AUTO_LOCK_MS = 5 * 60 * 1000; // re-lock after 5 minutes in the background
const unlocked = new Set();          // section ids unlocked in this session only

const enc = new TextEncoder();
const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return toB64(bits);
}

export function hasLock(id) {
  const s = id && state.sections.get(id);
  return !!(s && !s.deleted && s.lock && s.lock.hash);
}

export const isUnlocked = id => unlocked.has(id);

// The nearest section (itself or a parent) that is locked right now, or null.
export function lockedAncestor(sectionId) {
  const seen = new Set();
  let id = sectionId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const s = state.sections.get(id);
    if (!s) return null;
    if (hasLock(id) && !unlocked.has(id)) return s;
    id = s.parentId || null;
  }
  return null;
}

export const isHidden = sectionId => !!lockedAncestor(sectionId);
export const noteHidden = n => !!(n && n.sectionId && isHidden(n.sectionId));

export async function checkPassword(id, password) {
  const s = state.sections.get(id);
  const l = s?.lock;
  if (!l?.hash) return true;
  try {
    return (await derive(password, fromB64(l.salt), l.it || ITERATIONS)) === l.hash;
  } catch {
    return false;
  }
}

// ---- Recovery codes ----
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I mix-ups

export function newRecoveryCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const c = [...bytes].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
  return c.match(/.{4}/g).join('-');
}

const normCode = code => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');

export function hasRecovery(id) {
  return !!state.sections.get(id)?.lock?.rhash;
}

async function hashCode(code) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { rsalt: toB64(salt), rhash: await derive(normCode(code), salt, ITERATIONS) };
}

export async function checkRecoveryCode(id, code) {
  const l = state.sections.get(id)?.lock;
  if (!l?.rhash || !normCode(code)) return false;
  try {
    return (await derive(normCode(code), fromB64(l.rsalt), l.it || ITERATIONS)) === l.rhash;
  } catch {
    return false;
  }
}

// Set (or change) the password. Pass a recovery code to store a new one;
// otherwise an existing recovery code is kept.
export async function setPassword(id, password, { recoveryCode } = {}) {
  const old = state.sections.get(id)?.lock || {};
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  const lock = { v: 1, alg: 'PBKDF2-SHA256', it: ITERATIONS, salt: toB64(salt), hash };
  if (recoveryCode) Object.assign(lock, await hashCode(recoveryCode));
  else if (old.rhash) Object.assign(lock, { rsalt: old.rsalt, rhash: old.rhash });
  await updateSection(id, { lock });
  unlocked.add(id);
  emit('locks');
}

// Replace only the recovery code (the password stays the same).
export async function setRecoveryCode(id, code) {
  const cur = state.sections.get(id)?.lock;
  if (!cur?.hash) return;
  await updateSection(id, { lock: { ...cur, it: cur.it || ITERATIONS, ...(await hashCode(code)) } });
}

// Forgotten password: a correct recovery code sets a new password and a new
// recovery code (the old code has been used, so it is replaced).
export async function resetWithRecoveryCode(id, code, newPassword) {
  if (!(await checkRecoveryCode(id, code))) return null;
  const fresh = newRecoveryCode();
  await setPassword(id, newPassword, { recoveryCode: fresh });
  return fresh;
}

export async function removePassword(id) {
  await updateSection(id, { lock: null });
  unlocked.delete(id);
  emit('locks');
}

export async function unlock(id, password) {
  if (!(await checkPassword(id, password))) return false;
  unlocked.add(id);
  emit('locks');
  return true;
}

export function lockSection(id) {
  unlocked.delete(id);
  emit('locks');
}

export function lockAll() {
  if (!unlocked.size) return;
  unlocked.clear();
  emit('locks');
}

export const anyUnlocked = () => [...unlocked].some(hasLock);

// Lock everything again when the app has been in the background for a while.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) lockAll();
});
