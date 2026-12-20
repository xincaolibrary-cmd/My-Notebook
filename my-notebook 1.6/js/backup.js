// Backup to a file and restore from it.

import { db } from './db.js';
import { state, toRemote, putRecord, requestSync } from './store.js';
import { download } from './util.js';

export async function exportBackup() {
  const notes = (await db.getAll('notes')).filter(n => !n.deleted).map(n => toRemote('note', n));
  const sections = (await db.getAll('sections')).filter(s => !s.deleted).map(s => toRemote('section', s));
  const data = {
    app: 'my-notebook', format: 1, exportedAt: new Date().toISOString(),
    sections, notes, settings: { aiTools: state.settings?.aiTools || [] }
  };
  const date = new Date().toISOString().slice(0, 10);
  download(`my-notebook-backup-${date}.json`, new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  return { notes: notes.length, sections: sections.length };
}

export async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('This file could not be read as a backup.'); }
  if (!data || data.app !== 'my-notebook') throw new Error('This is not a My Notebook backup file.');
  let added = 0, updated = 0;
  const restore = async (type, rec, cur) => {
    if (cur && (cur.updatedAt || 0) >= (rec.updatedAt || 0) && !cur.deleted) return;
    const r = { ...rec, dirty: true, fileId: cur?.fileId || null, acct: cur?.acct || null, baseU: cur?.baseU || 0 };
    delete r.type; delete r.v;
    await putRecord(type, r);
    cur ? updated++ : added++;
  };
  for (const s of data.sections || []) if (s && s.id) await restore('section', s, state.sections.get(s.id));
  for (const n of data.notes || []) if (n && n.id) await restore('note', n, await db.get('notes', n.id));
  requestSync(1000);
  return { added, updated };
}
