// Google Drive REST calls. The app only ever sees files it created itself
// (the "drive.file" permission), inside a folder called "My Notebook".

import { sleep } from './util.js';

const API = () => (window.NOTEBOOK_CONFIG && window.NOTEBOOK_CONFIG.testApi) || 'https://www.googleapis.com';
const FOLDER = 'application/vnd.google-apps.folder';

export class AuthError extends Error {}
export class StorageFullError extends Error {}

async function call(token, url, opts = {}, attempt = 0) {
  let res;
  try {
    res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
  } catch (e) {
    if (attempt < 2) { await sleep(800 * (attempt + 1)); return call(token, url, opts, attempt + 1); }
    throw new Error('Could not reach Google Drive. Check your internet connection.');
  }
  if (res.ok) return res;
  if (res.status === 401) throw new AuthError('Google sign-in has expired.');
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || '';
  const msg = body?.error?.message || res.statusText;
  if (/storageQuotaExceeded/i.test(reason + ' ' + msg)) throw new StorageFullError(msg);
  const retryable = res.status === 429 || res.status >= 500 || /rateLimitExceeded|userRateLimitExceeded/i.test(reason);
  if (retryable && attempt < 3) { await sleep(1000 * 2 ** attempt + Math.random() * 400); return call(token, url, opts, attempt + 1); }
  const err = new Error(`Google Drive: ${msg}`);
  err.status = res.status;
  err.reason = reason;
  throw err;
}

const q = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export async function about(token) {
  const r = await call(token, `${API()}/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage)`);
  return r.json();
}

export async function listFiles(token, query, fields = 'id,name,modifiedTime,appProperties,size') {
  const out = [];
  let pageToken = '';
  do {
    const p = new URLSearchParams({ q: query, fields: `nextPageToken,files(${fields})`, pageSize: '1000', spaces: 'drive' });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await (await call(token, `${API()}/drive/v3/files?${p}`)).json();
    out.push(...(r.files || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return out;
}

async function findFolder(token, role, parentId) {
  let query = `mimeType='${FOLDER}' and trashed=false and appProperties has { key='nbRole' and value='${role}' }`;
  if (parentId) query += ` and '${q(parentId)}' in parents`;
  const files = await listFiles(token, query, 'id,name,createdTime');
  files.sort((a, b) => (a.createdTime || '').localeCompare(b.createdTime || ''));
  return files[0]?.id || null;
}

async function createFolder(token, name, role, parentId) {
  const meta = { name, mimeType: FOLDER, appProperties: { nbRole: role } };
  if (parentId) meta.parents = [parentId];
  const r = await call(token, `${API()}/drive/v3/files?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta)
  });
  return (await r.json()).id;
}

export async function ensureFolders(token) {
  const rootId = (await findFolder(token, 'root')) || (await createFolder(token, 'My Notebook', 'root'));
  const dataId = (await findFolder(token, 'data', rootId)) || (await createFolder(token, 'records', 'data', rootId));
  const imagesId = (await findFolder(token, 'images', rootId)) || (await createFolder(token, 'images', 'images', rootId));
  const filesId = (await findFolder(token, 'files', rootId)) || (await createFolder(token, 'attachments', 'files', rootId));
  return { rootId, dataId, imagesId, filesId };
}

export function listRecords(token, dataId, sinceIso) {
  let query = `'${q(dataId)}' in parents and trashed=false`;
  if (sinceIso) query += ` and modifiedTime > '${sinceIso}'`;
  return listFiles(token, query);
}

export function listImages(token, imagesId) {
  return listFiles(token, `'${q(imagesId)}' in parents and trashed=false`, 'id,name,createdTime,size');
}

function multipart(meta, media, mime) {
  const b = 'nbpart' + Math.random().toString(36).slice(2);
  const body = new Blob([
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${b}\r\nContent-Type: ${mime}\r\n\r\n`, media, `\r\n--${b}--`
  ]);
  return { body, type: `multipart/related; boundary=${b}` };
}

export async function createJson(token, parentId, name, obj, appProperties) {
  const m = multipart({ name, parents: [parentId], mimeType: 'application/json', appProperties }, JSON.stringify(obj), 'application/json');
  const r = await call(token, `${API()}/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime`, {
    method: 'POST', headers: { 'Content-Type': m.type }, body: m.body
  });
  return r.json();
}

export async function updateJson(token, fileId, obj, appProperties) {
  const m = multipart({ appProperties }, JSON.stringify(obj), 'application/json');
  const r = await call(token, `${API()}/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,modifiedTime`, {
    method: 'PATCH', headers: { 'Content-Type': m.type }, body: m.body
  });
  return r.json();
}

export async function uploadBlob(token, parentId, name, blob, appProperties) {
  const mime = blob.type || 'application/octet-stream';
  if (blob.size > 5 * 1024 * 1024) {
    // Big files: resumable upload (falls back to a single request if the browser can't see the upload address).
    const init = await call(token, `${API()}/upload/drive/v3/files?uploadType=resumable&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime },
      body: JSON.stringify({ name, parents: [parentId], appProperties })
    });
    const loc = init.headers.get('Location');
    if (loc) {
      let res;
      try { res = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': mime }, body: blob }); } catch { throw new Error('The upload to Google Drive was interrupted. It will try again at the next sync.'); }
      if (res.status === 403) {
        let body = null; try { body = await res.json(); } catch { /* ignore */ }
        if (/storageQuotaExceeded/i.test(JSON.stringify(body || ''))) throw new StorageFullError('storage full');
      }
      if (!res.ok) throw new Error(`Google Drive upload failed (${res.status}).`);
      return res.json();
    }
  }
  const m = multipart({ name, parents: [parentId], appProperties }, blob, mime);
  const r = await call(token, `${API()}/upload/drive/v3/files?uploadType=multipart&fields=id`, {
    method: 'POST', headers: { 'Content-Type': m.type }, body: m.body
  });
  return r.json();
}

export async function getJson(token, fileId) {
  const r = await call(token, `${API()}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  return r.json();
}

export async function getBlob(token, fileId) {
  const r = await call(token, `${API()}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  return r.blob();
}

export async function deleteFile(token, fileId) {
  try {
    await call(token, `${API()}/drive/v3/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
  } catch (e) {
    if (e.status === 404) return;
    throw e;
  }
}
