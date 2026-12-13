// Pictures in notes. A pasted picture is kept on the device only until it has
// been uploaded to Google Drive; after that the note just points at the Drive file.

import { db, kv } from './db.js';
import { state } from './store.js';
import { tokenFor } from './auth.js';
import * as drive from './drive.js';
import { uid, h } from './util.js';
import { icon } from './icons.js';
import { overlay } from './ui.js';
import { sanitizeHtml } from './sanitize.js';

const urls = new Map();       // 'f:<driveId>' or 'l:<localId>' -> object URL
const inflight = new Map();   // driveId -> Promise<objectURL>
let uploaded = {};            // localId -> { fileId, acct, t }

export async function loadImageState() {
  uploaded = (await kv.get('uploadedImages')) || {};
  const cutoff = Date.now() - 60 * 24 * 3600 * 1000;
  for (const [k, v] of Object.entries(uploaded)) if (v.t < cutoff) delete uploaded[k];
}

export function uploadedMap() { return uploaded; }

export async function registerUploaded(localId, fileId, acct) {
  uploaded[localId] = { fileId, acct, t: Date.now() };
  await kv.set('uploadedImages', uploaded);
  const u = urls.get('l:' + localId);
  if (u) urls.set('f:' + fileId, u);
}

// Replace references to pictures that have since been uploaded.
export function fixLocalRefs(html) {
  if (!html || !html.includes('data-local=')) return html;
  const out = html.replace(/data-local="([^"]+)"/g, (m, id) => {
    const u = uploaded[id];
    if (!u) return m;
    const acct = u.acct.replace(/"/g, '&quot;');
    return `data-file="${u.fileId}" data-acct="${acct}"`;
  });
  return out === html ? html : sanitizeHtml(out);
}

export async function addLocalImage(blob, noteId, name, kind = 'image') {
  const id = uid('i');
  await db.put('blobs', { id, blob, name, noteId, kind, created: Date.now() });
  const url = URL.createObjectURL(blob);
  urls.set('l:' + id, url);
  return { id, url };
}

export async function pendingImageCount() {
  return ((await db.keys('blobs')) || []).length;
}

function placeholder(message) {
  const safe = message.replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="140" viewBox="0 0 480 140"><rect width="480" height="140" rx="10" fill="#e5e7eb"/><text x="240" y="76" font-family="system-ui,sans-serif" font-size="16" fill="#475569" text-anchor="middle">${safe}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// Fill in the picture for an <img class="nb-img">. Returns true if the element's
// attributes were changed (so the note should be saved).
export async function resolveImage(img) {
  const local = img.getAttribute('data-local');
  if (local) {
    const up = uploaded[local];
    if (up) {
      img.removeAttribute('data-local');
      img.setAttribute('data-file', up.fileId);
      img.setAttribute('data-acct', up.acct);
      await resolveImage(img);
      return true;
    }
    if (urls.has('l:' + local)) { img.src = urls.get('l:' + local); return false; }
    const b = await db.get('blobs', local);
    if (b) {
      const u = URL.createObjectURL(b.blob);
      urls.set('l:' + local, u);
      img.src = u;
    } else {
      img.src = placeholder('Picture is still uploading from another device');
      img.classList.add('nb-img-missing');
    }
    return false;
  }
  const file = img.getAttribute('data-file');
  if (!file) return false;
  const acct = img.getAttribute('data-acct') || '';
  if (urls.has('f:' + file)) { img.src = urls.get('f:' + file); img.classList.remove('nb-img-missing'); return false; }
  try {
    const u = await fetchImageUrl(file, acct);
    if (u) { img.src = u; img.classList.remove('nb-img-missing'); }
    else { img.src = placeholder(`Sign in to ${acct} to see this picture`); img.classList.add('nb-img-missing'); }
  } catch (e) {
    img.src = placeholder(e.status === 404 ? 'Picture was deleted from Google Drive' : 'Could not load picture');
    img.classList.add('nb-img-missing');
  }
  return false;
}

async function fetchImageUrl(fileId, acct) {
  if (inflight.has(fileId)) return inflight.get(fileId);
  const p = (async () => {
    const cached = await db.get('imgcache', fileId);
    if (cached) {
      const u = URL.createObjectURL(cached.blob);
      urls.set('f:' + fileId, u);
      return u;
    }
    const token = tokenFor(acct);
    if (!token) return null;
    const blob = await drive.getBlob(token, fileId);
    if (state.prefs.cacheImages) db.put('imgcache', { id: fileId, blob, t: Date.now() }).catch(() => {});
    const u = URL.createObjectURL(blob);
    urls.set('f:' + fileId, u);
    return u;
  })();
  inflight.set(fileId, p);
  try { return await p; } finally { inflight.delete(fileId); }
}

export async function cacheUploadedBlob(fileId, blob) {
  if (state.prefs.cacheImages) await db.put('imgcache', { id: fileId, blob, t: Date.now() });
}

export async function clearImageCache() {
  await db.clear('imgcache');
}

// Shrink very large photos so uploads stay quick (keeps up to 4096 pixels on the long side).
export async function prepareImage(file) {
  try {
    if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
    if (file.size < 6 * 1024 * 1024) return file;
    const bmp = await createImageBitmap(file);
    const max = 4096;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 12 * 1024 * 1024) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise(r => c.toBlob(r, type, 0.9));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export function openImageViewer(src, alt = '') {
  const ov = overlay('img-viewer');
  ov.append(
    h('div', { class: 'ov-head' },
      h('span', { class: 'ov-title', text: 'Picture' }),
      h('button', { class: 'icon-btn', title: 'Close', html: icon('x'), onclick: () => ov.closeOverlay() })),
    h('div', { class: 'viewer-stage', onclick: e => { if (e.target.classList.contains('viewer-stage')) ov.closeOverlay(); } },
      h('img', { src, alt }))
  );
  const esc = e => { if (e.key === 'Escape') { ov.closeOverlay(); document.removeEventListener('keydown', esc); } };
  document.addEventListener('keydown', esc);
}

// The contents of an attached file: from this device if it hasn't uploaded yet, otherwise from Google Drive.
export async function fileBlob(el) {
  const local = el.getAttribute('data-local');
  if (local) {
    const up = uploaded[local];
    if (!up) {
      const b = await db.get('blobs', local);
      if (b) return b.blob;
      throw new Error('This file is still uploading from another device.');
    }
    el.removeAttribute('data-local');
    el.setAttribute('data-file', up.fileId);
    el.setAttribute('data-acct', up.acct);
  }
  const file = el.getAttribute('data-file');
  const acct = el.getAttribute('data-acct') || '';
  const token = tokenFor(acct);
  if (!token) throw new Error(`Sign in to ${acct} to open this file.`);
  try {
    return await drive.getBlob(token, file);
  } catch (e) {
    throw new Error(e.status === 404 ? 'This file was deleted from Google Drive.' : 'Could not download the file from Google Drive.');
  }
}
