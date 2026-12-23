// My Notebook: main screen (sections, note list, editor) and start-up.

import { $, h, debounce, fmtDate, htmlToText } from './util.js';
import { icon } from './icons.js';
import {
  state, on, loadAll, liveSections, childSections, descendantIds, createSection, updateSection,
  createNote, updateNote, getNote, savePrefs, clientId, SECTION_COLORS
} from './store.js';
import { db } from './db.js';
import { Editor } from './editor.js';
import { modal, promptText, confirmBox, menu, toast } from './ui.js';
import {
  syncNow, requestSync, syncState, computeStatus, setSyncHooks, loadSyncState,
  accountsNotOnThisDevice, isFull, registry, writeAccount, queueDelete, imageRefs
} from './sync.js';
import { consumeRedirectResult, loadGoogleScript, tokenValid } from './auth.js';
import { connectAccount, handleRedirectResult, setFlushHook } from './accounts.js';
import { loadImageState } from './images.js';
import { openSettings } from './settings.js';
import { renderCalendar, startReminderAlerts, extractReminders, fmtWhen, occurrences } from './calendar.js';
import { noteToMarkdown } from './markdown.js';
import { openShareDialog, openMarkdownDialog } from './share.js';
import { sanitizeHtml } from './sanitize.js';
import { fontByKey } from './format.js';
import {
  hasLock, isUnlocked, isHidden, noteHidden, lockedAncestor, checkPassword, setPassword, removePassword,
  unlock, lockSection, lockAll, anyUnlocked,
  newRecoveryCode, hasRecovery, setRecoveryCode, resetWithRecoveryCode
} from './locks.js';
import { NoteZoom } from './zoom.js';
import { renewOnTap, renewOnResume, setRenewFlush } from './renew.js';

const app = $('#app');
const view = { kind: 'all', sectionId: null, noteId: null, query: '' };
const collapsed = new Set(JSON.parse(localStorage.getItem('nb-collapsed') || '[]'));
const narrowMq = window.matchMedia('(max-width: 699px)');
const drawerMq = window.matchMedia('(max-width: 1099px)');
let editor, zoom;

// ---------- Layout ----------
function showPane(p) {
  app.classList.toggle('show-editor', p === 'editor');
  app.classList.toggle('show-list', p !== 'editor');
}
function openDrawer() { app.classList.add('drawer-open'); $('#scrim').hidden = false; }
function closeDrawer() { app.classList.remove('drawer-open'); $('#scrim').hidden = true; }

function applyTheme() {
  document.documentElement.dataset.theme = state.prefs.theme || 'auto';
  document.documentElement.dataset.width = state.prefs.pageWidth || 'full';
  // Default font and text size for notes on this device.
  const root = document.documentElement.style;
  const f = fontByKey(state.prefs.noteFont || '');
  if (f) root.setProperty('--nb-note-font', f[2]); else root.removeProperty('--nb-note-font');
  const pt = Number(state.prefs.noteSize) || 0;
  if (pt) root.setProperty('--nb-note-size', pt + 'pt'); else root.removeProperty('--nb-note-size');
}

// ---------- Counts and lists ----------
// Notes in a locked section (or inside a locked parent section) are left out
// everywhere – lists, search, counts, calendar – until it is unlocked.
function liveNotes() { return [...state.notes.values()].filter(n => !n.deleted && !noteHidden(n)); }

function counts() {
  const direct = new Map();
  let all = 0, trash = 0;
  for (const n of liveNotes()) {
    if (n.trashed) { trash++; continue; }
    all++;
    direct.set(n.sectionId, (direct.get(n.sectionId) || 0) + 1);
  }
  const own = id => direct.get(id) || 0;
  return { all, trash, own };
}

// ---------- Section passwords ----------
function passwordField(label, autocomplete = 'current-password') {
  const input = h('input', { class: 'input', type: 'password', autocomplete });
  return { input, el: h('div', { class: 'field' }, h('label', { text: label }), input) };
}

function errorLine() { return h('p', { class: 'hint lock-error', role: 'alert' }); }

// Ask for a section's password. Resolves true when it was right.
async function askUnlock(s) {
  const pw = passwordField('Password');
  const err = errorLine();
  const ok = await modal({
    title: `🔒 ${s.name}`,
    body: h('div', {}, h('p', { class: 'dlg-msg', text: 'This section is locked. Enter its password to see its notes.' }), pw.el, err),
    className: 'lock-dlg',
    actions: [{ label: 'Forgot password?', value: 'forgot', id: 'forgotBtn' }, { label: 'Cancel', value: false }, { label: 'Unlock', primary: true, value: true, id: 'dlgOk',
      validate: async () => {
        if (await unlock(s.id, pw.input.value)) return true;
        err.textContent = 'That password is not right.';
        pw.input.select();
        return false;
      } }],
    onOpen: dlg => {
      setTimeout(() => pw.input.focus(), 30);
      pw.input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('#dlgOk').click(); } });
    }
  });
  if (ok === 'forgot') return forgotPassword(s);
  return ok === true;
}

// ---------- Recovery codes ----------
// Show a recovery code once, with ways to keep it.
async function showRecoveryCode(s, code, intro) {
  const codeEl = h('div', { class: 'recovery-code', text: code });
  const copyBtn = h('button', { class: 'btn sm', type: 'button', html: icon('copy', 16) + '<span>Copy</span>' });
  copyBtn.onclick = () => navigator.clipboard?.writeText(code).then(() => toast('Recovery code copied.')).catch(() => toast('Could not copy. Please write the code down.'));
  const saveBtn = h('button', { class: 'btn sm', type: 'button', html: icon('download', 16) + '<span>Save as file</span>' });
  saveBtn.onclick = () => {
    const text = `My Notebook – recovery code\nSection: ${s.name}\nCode: ${code}\nCreated: ${new Date().toLocaleString()}\n\nUse it with "Forgot password?" when the section asks for its password.\n`;
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: `Recovery code - ${s.name.replace(/[^\p{L}\p{N} ._-]/gu, '')}.txt` });
    document.body.append(a); a.click(); a.remove();
  };
  const tick = h('input', { type: 'checkbox', id: 'rcSaved' });
  await modal({
    title: 'Your recovery code',
    body: h('div', {},
      h('p', { class: 'dlg-msg', text: intro }),
      codeEl,
      h('div', { class: 'recovery-btns' }, copyBtn, saveBtn),
      h('p', { class: 'hint', text: 'This code is shown only now. Keep it somewhere safe and separate from this device – on paper, or in a password manager. Anyone with the code can open this section.' }),
      h('label', { class: 'recovery-tick' }, tick, h('span', { text: 'I have saved my recovery code' }))),
    actions: [{ label: 'Done', primary: true, value: true, id: 'rcDone' }],
    onOpen: dlg => {
      const done = dlg.querySelector('#rcDone');
      done.disabled = true;
      tick.onchange = () => { done.disabled = !tick.checked; };
      // Closing with Esc or the X is not allowed until the box is ticked.
      dlg.addEventListener('cancel', e => { if (!tick.checked) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
      dlg.querySelector('.dlg-head .icon-btn').hidden = true;
    }
  });
}

async function forgotPassword(s) {
  if (!hasRecovery(s.id)) {
    await modal({
      title: 'No recovery code for this section',
      body: h('div', {},
        h('p', { class: 'dlg-msg', text: `"${s.name}" was locked before recovery codes were added to the app, so it has no recovery code.` }),
        h('p', { class: 'dlg-msg', text: 'If you remember the password, open the section and choose ⋯ → "New recovery code…" so this cannot happen again. If you don\'t, the lock can still be removed by hand – see "Forgotten section password" in the README file of the app.' })),
      actions: [{ label: 'OK', primary: true, value: true }]
    });
    return false;
  }
  const code = h('input', { class: 'input recovery-input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX-XXXX' });
  const pw = passwordField('New password', 'new-password');
  const pw2 = passwordField('Type it again', 'new-password');
  const err = errorLine();
  let fresh = null;
  const ok = await modal({
    title: `Reset password for "${s.name}"`,
    body: h('div', {},
      h('p', { class: 'dlg-msg', text: 'Enter the recovery code you saved when you set the password, then choose a new password.' }),
      h('div', { class: 'field' }, h('label', { text: 'Recovery code' }), code),
      pw.el, pw2.el, err),
    actions: [{ label: 'Cancel', value: false }, { label: 'Reset password', primary: true, value: true,
      validate: async () => {
        if (pw.input.value.length < 4) { err.textContent = 'Use at least 4 characters for the new password.'; return false; }
        if (pw.input.value !== pw2.input.value) { err.textContent = 'The two new passwords are different.'; return false; }
        err.textContent = 'Checking…';
        fresh = await resetWithRecoveryCode(s.id, code.value, pw.input.value);
        if (fresh) return true;
        err.textContent = 'That recovery code is not right.';
        return false;
      } }],
    onOpen: () => setTimeout(() => code.focus(), 30)
  });
  if (!ok || !fresh) return false;
  await showRecoveryCode(s, fresh, `The password for "${s.name}" has been changed and the section is unlocked. Your old recovery code no longer works – here is your new one.`);
  return true;
}

async function newRecoveryCodeFor(s) {
  const cur = passwordField('Password');
  const err = errorLine();
  const ok = await modal({
    title: `New recovery code for "${s.name}"`,
    body: h('div', {},
      h('p', { class: 'dlg-msg', text: hasRecovery(s.id) ? 'A new code will replace the old one, which will stop working.' : 'A recovery code lets you set a new password if you forget this one.' }),
      cur.el, err),
    actions: [{ label: 'Cancel', value: false }, { label: 'Create code', primary: true, value: true,
      validate: async () => {
        if (await checkPassword(s.id, cur.input.value)) return true;
        err.textContent = 'That password is not right.';
        return false;
      } }],
    onOpen: () => setTimeout(() => cur.input.focus(), 30)
  });
  if (!ok) return;
  const code = newRecoveryCode();
  await setRecoveryCode(s.id, code);
  await showRecoveryCode(s, code, `Use this code with "Forgot password?" if you ever forget the password for "${s.name}".`);
}

// Unlock every locked section above (and including) this one, one at a time.
async function ensureUnlocked(sectionId) {
  for (let s = lockedAncestor(sectionId); s; s = lockedAncestor(sectionId)) {
    if (!(await askUnlock(s))) return false;
  }
  return true;
}

async function setSectionPassword(s) {
  const changing = hasLock(s.id);
  const cur = passwordField('Current password');
  const pw = passwordField(changing ? 'New password' : 'Password', 'new-password');
  const pw2 = passwordField('Type it again', 'new-password');
  const err = errorLine();
  const ok = await modal({
    title: changing ? `Change password for "${s.name}"` : `Lock "${s.name}" with a password`,
    body: h('div', {},
      h('p', { class: 'dlg-msg', text: 'The section, its sub-sections and their notes will be hidden until the password is entered. You will need it on each of your devices.' }),
      changing ? cur.el : null, pw.el, pw2.el,
      h('p', { class: 'hint', text: 'After locking, you will get a recovery code to keep safe: it is the only way to set a new password if you forget this one. This hides the notes in the app; it does not encrypt the copies in your Google Drive.' }),
      err),
    actions: [{ label: 'Cancel', value: false }, { label: changing ? 'Change password' : 'Lock section', primary: true, value: true,
      validate: async () => {
        if (changing && !(await checkPassword(s.id, cur.input.value))) { err.textContent = 'The current password is not right.'; return false; }
        if (pw.input.value.length < 4) { err.textContent = 'Use at least 4 characters.'; return false; }
        if (pw.input.value !== pw2.input.value) { err.textContent = 'The two passwords are different.'; return false; }
        return true;
      } }],
    onOpen: () => setTimeout(() => (changing ? cur : pw).input.focus(), 30)
  });
  if (!ok) return;
  if (changing) {
    await setPassword(s.id, pw.input.value);
    toast(hasRecovery(s.id) ? 'Password changed. Your recovery code still works.' : 'Password changed.');
    if (!hasRecovery(s.id)) await newRecoveryCodeAfterChange(s);
    return;
  }
  const code = newRecoveryCode();
  await setPassword(s.id, pw.input.value, { recoveryCode: code });
  await showRecoveryCode(s, code, `"${s.name}" is now locked. If you forget the password, this recovery code lets you set a new one.`);
}

// Sections locked before recovery codes existed get one when the password changes.
async function newRecoveryCodeAfterChange(s) {
  const code = newRecoveryCode();
  await setRecoveryCode(s.id, code);
  await showRecoveryCode(s, code, 'Here is a recovery code for this section. If you forget the password, it lets you set a new one.');
}

async function removeSectionPassword(s) {
  const cur = passwordField('Current password');
  const err = errorLine();
  const ok = await modal({
    title: `Remove password from "${s.name}"`,
    body: h('div', {}, cur.el, err),
    actions: [{ label: 'Cancel', value: false }, { label: 'Remove password', danger: true, value: true,
      validate: async () => {
        if (await checkPassword(s.id, cur.input.value)) return true;
        err.textContent = 'That password is not right.';
        return false;
      } }],
    onOpen: () => setTimeout(() => cur.input.focus(), 30)
  });
  if (!ok) return;
  await removePassword(s.id);
  toast('Password removed.');
}

// After something was locked: close whatever is no longer allowed on screen.
async function afterLockChange() {
  if (view.noteId && noteHidden(state.notes.get(view.noteId))) {
    await editor.flush();
    view.noteId = null;
    editor.showEmpty();
    if (narrowMq.matches) showPane('list');
  }
  if (view.kind === 'section' && isHidden(view.sectionId)) { view.kind = 'all'; view.sectionId = null; }
  renderAll();
}

function sectionName(id) {
  const s = id && state.sections.get(id);
  return s && !s.deleted ? s.name : '';
}

function currentNotes() {
  let list = liveNotes();
  if (view.query) {
    const words = view.query.toLowerCase().split(/\s+/).filter(Boolean);
    list = list.filter(n => !n.trashed && words.every(w => (n.title + '\n' + n.text).toLowerCase().includes(w)));
  } else if (view.kind === 'trash') {
    list = list.filter(n => n.trashed);
  } else {
    list = list.filter(n => !n.trashed);
    // A section shows only its own notes; notes in its sub-sections are
    // reached by opening the sub-section (listed above the notes).
    if (view.kind === 'section') list = list.filter(n => n.sectionId === view.sectionId);
  }
  const sort = state.prefs.sort || 'updated';
  const cmp = sort === 'title'
    ? (a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, { sensitivity: 'base' })
    : sort === 'created' ? (a, b) => b.createdAt - a.createdAt : (a, b) => b.updatedAt - a.updatedAt;
  return list.sort((a, b) => (view.kind !== 'trash' && b.pinned - a.pinned) || cmp(a, b));
}

function snippet(n) {
  let t = (n.text || '').replace(/\s+/g, ' ').trim();
  if (view.query) {
    const w = view.query.toLowerCase().split(/\s+/).filter(Boolean)[0];
    const i = t.toLowerCase().indexOf(w);
    if (i > 40) t = '…' + t.slice(i - 30);
  }
  return t.slice(0, 140);
}

// ---------- Sidebar ----------
function navItem({ ic, label, count, active, onClick, extraClass = '' }) {
  const b = h('button', { class: `nav-item ${active ? 'active' : ''} ${extraClass}`, type: 'button', onclick: onClick });
  b.innerHTML = icon(ic, 18);
  b.append(h('span', { class: 'nav-label', text: label }), h('span', { class: 'count', text: count ? String(count) : '' }));
  return b;
}

function renderSidebar() {
  const tree = $('#sectionTree');
  const c = counts();
  tree.innerHTML = '';
  tree.append(navItem({ ic: 'notes', label: 'All notes', count: c.all, active: view.kind === 'all' && !view.query, onClick: () => selectView('all') }));
  tree.append(navItem({ ic: 'calendar', label: 'Calendar', count: dueCount(), active: view.kind === 'calendar' && !view.query, onClick: () => selectView('calendar'), extraClass: dueCount() ? 'has-due' : '' }));
  tree.append(h('div', { class: 'tree-heading' },
    h('span', { text: 'Sections' }),
    h('button', { class: 'icon-btn sm', type: 'button', title: 'New section', html: icon('plus', 16), onclick: () => newSection(null) })));
  const level = (parentId, depth) => {
    for (const s of childSections(parentId)) {
      const kids = childSections(s.id).length > 0;
      const row = h('div', { class: `section-row ${view.kind === 'section' && view.sectionId === s.id && !view.query ? 'active' : ''}`, style: { paddingLeft: `${6 + depth * 16}px` } });
      const toggle = h('button', { class: `twisty ${kids ? '' : 'invisible'} ${collapsed.has(s.id) ? '' : 'open'}`, type: 'button', title: 'Show or hide sub-sections', html: icon('chevRight', 14) });
      toggle.onclick = e => {
        e.stopPropagation();
        collapsed.has(s.id) ? collapsed.delete(s.id) : collapsed.add(s.id);
        localStorage.setItem('nb-collapsed', JSON.stringify([...collapsed]));
        renderSidebar();
      };
      const locked = isHidden(s.id);
      const main = h('button', { class: 'section-main', type: 'button', onclick: () => selectView('section', s.id) },
        h('span', { class: 'sec-dot', style: { background: s.color || SECTION_COLORS[0] } }),
        h('span', { class: 'nav-label', text: s.name }),
        hasLock(s.id) ? h('span', { class: `sec-lock ${isUnlocked(s.id) ? 'open' : ''}`, title: isUnlocked(s.id) ? 'Unlocked for now' : 'Locked', html: icon(isUnlocked(s.id) ? 'unlock' : 'lock', 14) }) : null,
        h('span', { class: 'count', text: !locked && c.own(s.id) ? String(c.own(s.id)) : '' }));
      const more = h('button', { class: 'icon-btn sm row-more', type: 'button', title: 'Section options', html: icon('more', 16) });
      more.onclick = e => { e.stopPropagation(); sectionMenu(more, s); };
      row.append(toggle, main, more);
      row.addEventListener('contextmenu', e => { e.preventDefault(); sectionMenu(more, s); });
      tree.append(row);
      // Sub-sections of a locked section stay out of sight until it is unlocked.
      if (kids && !collapsed.has(s.id) && !locked) level(s.id, depth + 1);
    }
  };
  level(null, 0);
  if (!liveSections().length) tree.append(h('p', { class: 'tree-empty', text: 'Create sections to group different kinds of notes – for example Work, Health, Recipes.' }));
  if (anyUnlocked()) {
    tree.append(h('button', { class: 'btn ghost sm lock-all', type: 'button', html: icon('lock', 16) + '<span>Lock sections again</span>', onclick: () => { lockAll(); toast('Locked sections are locked again.'); } }));
  }
  tree.append(h('div', { class: 'tree-spacer' }));
  tree.append(navItem({ ic: 'trash', label: 'Trash', count: c.trash, active: view.kind === 'trash' && !view.query, onClick: () => selectView('trash') }));
}

async function newSection(parentId) {
  const name = await promptText({ title: parentId ? 'New sub-section' : 'New section', label: 'Name', placeholder: 'e.g. Work, Health, Travel', okLabel: 'Create' });
  if (!name || !name.trim()) return;
  const s = await createSection({ name: name.trim(), parentId });
  if (parentId) { collapsed.delete(parentId); localStorage.setItem('nb-collapsed', JSON.stringify([...collapsed])); }
  selectView('section', s.id);
}

function sectionMenu(anchor, s) {
  if (isHidden(s.id)) {
    menu(anchor, [{ label: 'Unlock…', icon: 'unlock', onClick: async () => { if (await ensureUnlocked(s.id)) renderAll(); } }], { align: 'right' });
    return;
  }
  const lockItems = hasLock(s.id)
    ? [
        { label: 'Lock now', icon: 'lock', onClick: () => lockSection(s.id) },
        { label: 'Change password…', icon: 'lock', onClick: () => setSectionPassword(s) },
        { label: 'New recovery code…', icon: 'refresh', onClick: () => newRecoveryCodeFor(s) },
        { label: 'Remove password…', icon: 'unlock', onClick: () => removeSectionPassword(s) }
      ]
    : [{ label: 'Lock with password…', icon: 'lock', onClick: () => setSectionPassword(s) }];
  const sibs = childSections(s.parentId);
  const i = sibs.findIndex(x => x.id === s.id);
  const swap = async j => {
    const other = sibs[j];
    if (!other) return;
    const so = s.order ?? i, oo = other.order ?? j;
    await updateSection(s.id, { order: oo === so ? oo + (j > i ? 1 : -1) : oo });
    await updateSection(other.id, { order: so });
    renderSidebar();
  };
  menu(anchor, [
    { label: 'Rename', icon: 'type', onClick: async () => {
      const n = await promptText({ title: 'Rename section', value: s.name, okLabel: 'Save' });
      if (n && n.trim()) { await updateSection(s.id, { name: n.trim() }); renderAll(); }
    } },
    { label: 'Colour', icon: 'dot', onClick: () => menu(anchor, SECTION_COLORS.map(c => ({ label: c, swatch: c, checked: s.color === c, onClick: async () => { await updateSection(s.id, { color: c }); renderSidebar(); } }))) },
    { label: 'New sub-section', icon: 'folderPlus', onClick: () => newSection(s.id) },
    { label: 'Move into…', icon: 'move', onClick: () => moveSection(s) },
    { label: 'Move up', icon: 'chevLeft', disabled: i <= 0, onClick: () => swap(i - 1) },
    { label: 'Move down', icon: 'chevDown', disabled: i >= sibs.length - 1, onClick: () => swap(i + 1) },
    { sep: true },
    ...lockItems,
    { sep: true },
    { label: 'Delete section', icon: 'trash', danger: true, onClick: () => deleteSection(s) }
  ], { align: 'right' });
}

function sectionOptions(excludeIds = new Set(), noneLabel = 'No section') {
  const opts = [h('option', { value: '', text: noneLabel })];
  const walk = (pid, depth) => {
    for (const s of childSections(pid)) {
      if (excludeIds.has(s.id)) continue;
      opts.push(h('option', { value: s.id, text: `${'   '.repeat(depth)}${s.name}` }));
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  return opts;
}

async function moveSection(s) {
  const sel = h('select', { class: 'input' }, ...sectionOptions(new Set(descendantIds(s.id)), 'Top level'));
  sel.value = s.parentId || '';
  const ok = await modal({ title: `Move "${s.name}"`, body: h('div', { class: 'field' }, h('label', { text: 'Put it inside' }), sel), actions: [{ label: 'Cancel', value: false }, { label: 'Move', primary: true, value: true }] });
  if (!ok) return;
  await updateSection(s.id, { parentId: sel.value || null, order: Date.now() });
  renderSidebar();
}

async function deleteSection(s) {
  const ids = descendantIds(s.id);
  // Locked sub-sections must be unlocked first, so their notes go to the Trash too.
  for (const id of ids) if (isHidden(id) && !(await ensureUnlocked(id))) return;
  const n = liveNotes().filter(x => !x.trashed && ids.includes(x.sectionId)).length;
  const sub = ids.length - 1;
  const msg = `"${s.name}"${sub ? ` and its ${sub} sub-section${sub > 1 ? 's' : ''}` : ''} will be deleted.` + (n ? ` Its ${n} note${n > 1 ? 's' : ''} will move to the Trash, where you can restore them.` : '');
  if (!(await confirmBox({ title: 'Delete section?', message: msg, okLabel: 'Delete', danger: true }))) return;
  for (const note of liveNotes()) if (!note.trashed && ids.includes(note.sectionId)) await updateNote(note.id, { trashed: Date.now() });
  for (const id of ids) await updateSection(id, { deleted: true });
  if (view.kind === 'section' && ids.includes(view.sectionId)) selectView('all');
  else renderAll();
}

// ---------- Note list ----------
function renderList() {
  const list = $('#noteList');
  const notes = currentNotes();
  const title = view.query ? 'Search results' : view.kind === 'trash' ? 'Trash' : view.kind === 'calendar' ? 'Calendar' : view.kind === 'section' ? sectionName(view.sectionId) || 'Section' : 'All notes';
  $('#listTitle').textContent = title;
  $('#newNoteBtn').hidden = (view.kind === 'trash' || view.kind === 'calendar') && !view.query;
  $('#sortBtn').hidden = view.kind === 'calendar' && !view.query;
  list.innerHTML = '';
  list.classList.toggle('is-calendar', view.kind === 'calendar' && !view.query);
  if (view.kind === 'calendar' && !view.query) {
    renderCalendar(list, reminderItems(), {
      onOpen: openReminder,
      onToggle: (noteId, rid, done) => setReminder(noteId, rid, { done }),
      onNew: date => newReminderNote(date)
    });
    return;
  }
  if (view.kind === 'trash' && !view.query && notes.length) {
    list.append(h('div', { class: 'list-tools' },
      h('span', { class: 'hint', text: 'Notes in the Trash can be restored.' }),
      h('button', { class: 'btn sm danger', type: 'button', text: 'Empty Trash', onclick: emptyTrash })));
  }
  const subs = view.kind === 'section' && !view.query ? childSections(view.sectionId) : [];
  const parentId = view.kind === 'section' && !view.query ? state.sections.get(view.sectionId)?.parentId : null;
  if (parentId && sectionName(parentId)) {
    list.append(h('button', { class: 'sub-up', type: 'button', html: icon('chevLeft', 16) + `<span></span>`, onclick: () => selectView('section', parentId) }));
    list.lastChild.querySelector('span').textContent = sectionName(parentId);
  }
  if (subs.length) {
    const c = counts();
    const box = h('div', { class: 'sub-list', role: 'list', 'aria-label': 'Sub-sections' });
    for (const s of subs) {
      const locked = isHidden(s.id);
      const n = locked ? 0 : c.own(s.id);
      const kids = childSections(s.id).length;
      const meta = locked ? 'Locked' : [n ? `${n} note${n > 1 ? 's' : ''}` : 'No notes', kids ? `${kids} sub-section${kids > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
      const row = h('button', { class: 'sub-item', type: 'button', role: 'listitem', onclick: () => selectView('section', s.id) },
        h('span', { class: 'sub-ic', style: { color: s.color || SECTION_COLORS[0] }, html: icon(locked ? 'lock' : 'folder', 18) }),
        h('span', { class: 'sub-name', text: s.name }),
        h('span', { class: 'sub-meta', text: meta }),
        h('span', { class: 'sub-go', html: icon('chevRight', 16) }));
      box.append(row);
    }
    list.append(box);
  }
  if (!notes.length) {
    list.append(h('div', { class: 'list-empty' },
      h('p', { text: view.query ? 'No notes match your search.' : view.kind === 'trash' ? 'The Trash is empty.' : subs.length ? 'No notes in this section itself yet.' : 'No notes here yet.' }),
      !view.query && view.kind !== 'trash' ? h('button', { class: 'btn primary', type: 'button', html: icon('plus', 16) + ' New note', onclick: newNote }) : null));
    return;
  }
  const showSection = view.kind !== 'section' || view.query;
  for (const n of notes) {
    const item = h('div', { class: `note-item ${n.id === view.noteId ? 'active' : ''}`, role: 'listitem', tabindex: '0', 'data-id': n.id });
    const secName = showSection ? sectionName(n.sectionId) : '';
    const sec = secName ? state.sections.get(n.sectionId) : null;
    item.append(
      h('div', { class: 'ni-top' },
        n.pinned && view.kind !== 'trash' ? h('span', { class: 'ni-pin', html: icon('pin', 14), title: 'Pinned' }) : null,
        h('span', { class: 'ni-title', text: n.title || 'Untitled' }),
        n.dirty && registry().length ? h('span', { class: 'ni-unsynced', title: 'Not synced yet' }) : null),
      h('div', { class: 'ni-snip', text: snippet(n) || ' ' }),
      h('div', { class: 'ni-meta' },
        h('span', { text: fmtDate(view.kind === 'trash' ? n.trashed : (state.prefs.sort === 'created' ? n.createdAt : n.updatedAt)) }),
        sec ? h('span', { class: 'ni-sec' }, h('span', { class: 'sec-dot', style: { background: sec.color } }), secName) : null));
    item.onclick = () => openNote(n.id);
    item.onkeydown = e => { if (e.key === 'Enter') openNote(n.id); };
    item.addEventListener('contextmenu', e => { e.preventDefault(); noteMenu(item, n.id); });
    list.append(item);
  }
}

function renderAll() {
  renderSidebar();
  renderList();
  renderBanner();
  renderSyncChip();
}
const renderSoon = debounce(renderAll, 120);

async function selectView(kind, sectionId = null) {
  if (kind === 'section' && isHidden(sectionId) && !(await ensureUnlocked(sectionId))) return;
  view.kind = kind;
  view.sectionId = sectionId;
  if (view.query) { view.query = ''; $('#searchInput').value = ''; }
  localStorage.setItem('nb-view', JSON.stringify({ kind, sectionId }));
  closeDrawer();
  showPane('list');
  renderAll();
}

async function openNote(id) {
  const n = state.notes.get(id);
  if (n && n.sectionId && isHidden(n.sectionId) && !(await ensureUnlocked(n.sectionId))) return;
  view.noteId = id;
  localStorage.setItem('nb-note', id);
  await editor.open(id);
  zoom.apply(id);
  renderList();
  if (narrowMq.matches) {
    showPane('editor');
    if (history.state?.nb !== 'note') history.pushState({ nb: 'note' }, '');
  }
}

async function newNote() {
  const sectionId = view.kind === 'section' ? view.sectionId : null;
  if (view.query) { view.query = ''; $('#searchInput').value = ''; }
  if (view.kind === 'trash' || view.kind === 'calendar') selectView('all');
  const n = await createNote({ sectionId });
  await openNote(n.id);
  const active = document.activeElement;
  if (!active || active === document.body || active.id === 'newNoteBtn' || !$('#editorWrap').contains(active)) $('#noteTitle').focus();
}

async function backToList() {
  await editor.leave();
  showPane('list');
  renderAll();
}

// ---------- Reminders and calendar ----------
function reminderItems() {
  const out = [];
  for (const n of state.notes.values()) {
    if (n.deleted || n.trashed || !n.reminders?.length || noteHidden(n)) continue;
    for (const r of n.reminders) out.push({ ...r, noteId: n.id, noteTitle: n.title || 'Untitled' });
  }
  return out;
}

function dueCount() {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  let c = 0;
  for (const it of reminderItems()) {
    if (it.done) continue;
    const first = new Date(it.at.length > 10 ? it.at : it.at + 'T00:00');
    if ((!it.repeat || it.repeat === 'none') ? first < end : occurrences(it, new Date(now.getFullYear(), now.getMonth(), now.getDate()), end).length) c++;
  }
  return c;
}

async function openReminder(noteId, rid) {
  await openNote(noteId);
  setTimeout(() => editor.flashReminder(rid), 250);
}

async function setReminder(noteId, rid, patch) {
  if (editor.note && editor.note.id === noteId && editor.updateReminder(rid, patch)) { await editor.flush(); return; }
  const n = await getNote(noteId);
  if (!n) return;
  const doc = new DOMParser().parseFromString(`<body>${n.html || ''}</body>`, 'text/html');
  const el = doc.querySelector(`span.nb-reminder[data-rid="${CSS.escape(rid)}"]`);
  if (!el) return;
  if ('done' in patch) { el.setAttribute('data-done', patch.done ? '1' : '0'); el.classList.toggle('is-done', !!patch.done); }
  const html = sanitizeHtml(doc.body.innerHTML);
  await updateNote(noteId, { html, reminders: extractReminders(html), text: htmlToText(html) });
}

async function newReminderNote(date) {
  const n = await createNote({ sectionId: null, title: '' });
  await openNote(n.id);
  const r = await editor.addReminder({ date });
  if (!r) { await editor.close(); view.noteId = null; if (narrowMq.matches) showPane('list'); renderAll(); return; }
  if (!$('#noteTitle').value.trim()) { $('#noteTitle').value = r.title; editor.queueSave(); }
  await editor.flush();
  renderAll();
}

async function systemNotify(title, body, noteId) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opts = { body, tag: `nb-${noteId}-${title}`, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { noteId } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch { /* fall back below */ }
  try {
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); openNote(noteId); n.close(); };
  } catch { /* not supported here */ }
}

function reminderDue(it) {
  toast(`⏰ ${it.title} (${fmtWhen(it, { short: true })})`, { timeout: 30000, action: { label: 'Open', onClick: () => openReminder(it.noteId, it.id) } });
  systemNotify(`⏰ ${it.title}`, `${fmtWhen(it)} · ${it.noteTitle}`, it.noteId);
  renderSidebar();
}

async function noteForExport(id) {
  if (editor.note && editor.note.id === id) {
    await editor.flush();
    return { ...(await getNote(id)), html: editor.serialize(), title: $('#noteTitle').value.trim() };
  }
  return getNote(id);
}

// ---------- Note actions ----------
async function noteMenu(anchor, id) {
  const n = state.notes.get(id);
  if (!n) return;
  if (n.trashed) {
    menu(anchor, [
      { label: 'Restore', icon: 'restore', onClick: () => restoreNote(id) },
      { label: 'Delete forever', icon: 'trash', danger: true, onClick: () => deleteForever([id]) }
    ], { align: 'right' });
    return;
  }
  menu(anchor, [
    { label: n.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onClick: async () => { await editor.flush(); await updateNote(id, { pinned: !n.pinned }); } },
    { label: 'Move to section…', icon: 'move', onClick: () => moveNote(id) },
    { label: 'Duplicate', icon: 'copy', onClick: () => duplicateNote(id) },
    { label: 'Copy text', icon: 'copy', onClick: async () => {
      const full = await getNote(id);
      const text = [full.title, htmlToText(full.html || '')].filter(Boolean).join('\n\n');
      navigator.clipboard?.writeText(text).then(() => toast('Note text copied.')).catch(() => toast('Could not copy.'));
    } },
    { label: 'Share…', icon: 'share', onClick: async () => {
      const n = await noteForExport(id);
      openShareDialog({ title: n.title || 'Untitled', text: [n.title, htmlToText(n.html || '')].filter(Boolean).join('\n\n'), markdown: noteToMarkdown(n) });
    } },
    { label: 'Export as Markdown…', icon: 'fileText', onClick: async () => {
      const n = await noteForExport(id);
      openMarkdownDialog({ title: n.title || 'Untitled', markdown: noteToMarkdown(n) });
    } },
    { label: 'Print or save as PDF', icon: 'print', onClick: async () => { if (view.noteId !== id) await openNote(id); setTimeout(() => window.print(), 300); } },
    { sep: true },
    { label: 'Move to Trash', icon: 'trash', danger: true, onClick: () => trashNote(id) }
  ], { align: 'right' });
}

async function moveNote(id) {
  const n = state.notes.get(id);
  const sel = h('select', { class: 'input' }, ...sectionOptions());
  sel.value = n.sectionId || '';
  const ok = await modal({ title: 'Move note', body: h('div', { class: 'field' }, h('label', { text: 'Section' }), sel), actions: [{ label: 'Cancel', value: false }, { label: 'Move', primary: true, value: true }] });
  if (!ok) return;
  await editor.flush();
  await updateNote(id, { sectionId: sel.value || null });
  toast(`Moved to ${sectionName(sel.value) || 'No section'}.`);
}

async function duplicateNote(id) {
  await editor.flush();
  const full = await getNote(id);
  const n = await createNote({ sectionId: full.sectionId, title: `${full.title || 'Untitled'} (copy)`, html: full.html });
  await updateNote(n.id, { text: full.text });
  openNote(n.id);
}

async function trashNote(id) {
  await editor.flush();
  await updateNote(id, { trashed: Date.now() });
  if (view.noteId === id) { view.noteId = null; editor.showEmpty(); if (narrowMq.matches) showPane('list'); }
  toast('Moved to Trash.', { action: { label: 'Undo', onClick: () => restoreNote(id) } });
}

async function restoreNote(id) {
  const n = await getNote(id);
  if (!n) return;
  const sectionOk = !n.sectionId || (state.sections.get(n.sectionId) && !state.sections.get(n.sectionId).deleted);
  await updateNote(id, { trashed: 0, sectionId: sectionOk ? n.sectionId : null });
  if (view.noteId === id) editor.open(id);
  toast('Note restored.');
}

async function deleteForever(ids) {
  const many = ids.length > 1;
  if (!(await confirmBox({
    title: many ? 'Empty the Trash?' : 'Delete forever?',
    message: many ? `${ids.length} notes will be permanently deleted on all your devices, with their pictures in Google Drive.` : 'This note will be permanently deleted on all your devices, with its pictures in Google Drive.',
    okLabel: 'Delete forever', danger: true
  }))) return;
  const doomed = new Set(ids);
  const refs = [];
  for (const id of ids) { const n = await getNote(id); if (n) refs.push(...imageRefs(n.html)); }
  if (refs.length) {
    const inUse = new Set();
    for (const n of await db.getAll('notes')) if (!doomed.has(n.id) && !n.deleted) for (const r of imageRefs(n.html)) inUse.add(r.fileId);
    for (const r of refs) if (!inUse.has(r.fileId)) await queueDelete(r.acct, r.fileId);
  }
  for (const id of ids) await updateNote(id, { deleted: true, html: '', text: '', title: '', trashed: 0, pinned: false });
  if (doomed.has(view.noteId)) { view.noteId = null; editor.showEmpty(); if (narrowMq.matches) showPane('list'); }
  requestSync(500);
  toast(many ? 'Trash emptied.' : 'Note deleted.');
}

function emptyTrash() {
  const ids = liveNotes().filter(n => n.trashed).map(n => n.id);
  if (ids.length) deleteForever(ids);
}

// ---------- Banner and sync chip ----------
function renderBanner() {
  const el = $('#banner');
  const dismissed = state.prefs.dismissed || {};
  let b = null;
  const notHere = accountsNotOnThisDevice();
  const reg = registry();
  if (!clientId()) {
    if (!dismissed.setup) b = { text: 'Your notes are saved on this device only. Set up Google Drive sync to use them on all your devices.', action: 'Set up sync', run: () => openSettings('sync'), dismiss: 'setup' };
  } else if (!Object.keys(state.accounts).length) {
    b = { text: 'Connect your Google Drive to sync notes between your devices.', action: 'Connect', run: () => connectAccount({ selectAccount: true, purpose: 'connect' }) };
  } else if (notHere.length) {
    b = { text: `Some of your records are stored in ${notHere[0]}. Sign in to it on this device to see them.`, action: 'Sign in', run: () => connectAccount({ email: notHere[0], purpose: 'connect' }) };
  } else if (reg.length && reg.every(isFull)) {
    b = { text: `Google Drive for ${writeAccount()} is nearly full. Add another Google account to keep saving new records and pictures.`, action: 'Add account', run: () => connectAccount({ selectAccount: true, purpose: 'add' }) };
  }
  if (!b) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = '';
  el.append(
    h('span', { class: 'banner-text', text: b.text }),
    h('div', { class: 'banner-btns' },
      h('button', { class: 'btn sm primary', type: 'button', text: b.action, onclick: b.run }),
      b.dismiss ? h('button', { class: 'icon-btn sm', type: 'button', title: 'Hide', html: icon('x', 16), onclick: () => { savePrefs({ dismissed: { ...dismissed, [b.dismiss]: true } }); renderBanner(); } }) : null));
}

function renderSyncChip() {
  const chip = $('#syncChip');
  const st = computeStatus();
  const ic = { local: 'cloudOff', offline: 'cloudOff', syncing: 'refresh', auth: 'user', error: 'info', ok: 'cloudCheck' }[st.kind];
  chip.className = `sync-chip ${st.kind}`;
  chip.innerHTML = icon(ic, 16) + `<span>${st.text}</span>`;
  chip.title = st.kind === 'ok' ? 'Tap to sync now' : '';
  chip.onclick = () => {
    if (st.kind === 'local') return clientId() ? connectAccount({ selectAccount: true, purpose: 'connect' }) : openSettings('sync');
    if (st.kind === 'auth') return connectAccount({ email: st.email, purpose: 'connect' });
    if (st.kind === 'offline') return toast('You are offline. Your changes are saved on this device and will sync when you are back online.');
    if (st.kind === 'error') {
      return modal({
        title: 'Sync problem', body: h('p', { class: 'dlg-msg', text: syncState.lastError }),
        actions: [{ label: 'Settings', value: 'settings' }, { label: 'Try again', primary: true, value: 'retry' }]
      }).then(v => { if (v === 'retry') syncNow(); if (v === 'settings') openSettings('sync'); });
    }
    syncNow();
  };
}

// ---------- Service worker (offline use and install) ----------
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  if (window.NOTEBOOK_CONFIG?.testMode) return;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service worker', e));
}

// ---------- Start-up ----------
function buildStatic() {
  $('#sbClose').innerHTML = icon('x');
  $('#menuBtn').innerHTML = icon('menu');
  $('#sortBtn').innerHTML = icon('sort');
  $('#newNoteBtn').innerHTML = icon('plus');
  $('#backBtn').innerHTML = icon('chevLeft');
  $('#noteMenuBtn').innerHTML = icon('more');
  const focusBtn = $('#focusBtn');
  const setFocus = on => {
    app.classList.toggle('focus-mode', on);
    focusBtn.innerHTML = icon(on ? 'minimize' : 'maximize');
    focusBtn.title = on ? 'Show sections and notes list' : 'Full screen: hide the side panels';
    localStorage.setItem('nb-focus', on ? '1' : '0');
  };
  focusBtn.onclick = () => setFocus(!app.classList.contains('focus-mode'));
  setFocus(localStorage.getItem('nb-focus') === '1');
  $('.search-ic').innerHTML = icon('search', 18);
  $('.brand-mark').innerHTML = icon('book', 22);
  $('.empty-art').innerHTML = icon('notes', 56);
  $('#newSectionBtn').innerHTML = icon('folderPlus', 18) + '<span>New section</span>';
  $('#settingsBtn').innerHTML = icon('settings', 18) + '<span>Settings</span>';

  $('#menuBtn').onclick = openDrawer;
  $('#sbClose').onclick = closeDrawer;
  $('#scrim').onclick = closeDrawer;
  $('#newSectionBtn').onclick = () => newSection(null);
  $('#settingsBtn').onclick = () => { closeDrawer(); openSettings(); };
  $('#newNoteBtn').onclick = newNote;
  $('#backBtn').onclick = () => { if (history.state?.nb === 'note') history.back(); else backToList(); };
  $('#noteMenuBtn').onclick = () => view.noteId && noteMenu($('#noteMenuBtn'), view.noteId);
  $('#sortBtn').onclick = () => {
    const cur = state.prefs.sort || 'updated';
    menu($('#sortBtn'), [
      { heading: 'Sort notes by' },
      { label: 'Last edited', checked: cur === 'updated', onClick: () => savePrefs({ sort: 'updated' }).then(renderList) },
      { label: 'Date created', checked: cur === 'created', onClick: () => savePrefs({ sort: 'created' }).then(renderList) },
      { label: 'Title', checked: cur === 'title', onClick: () => savePrefs({ sort: 'title' }).then(renderList) }
    ], { align: 'right' });
  };
  const search = $('#searchInput');
  search.addEventListener('input', debounce(() => { view.query = search.value.trim(); renderAll(); }, 150));
  search.addEventListener('keydown', e => { if (e.key === 'Escape') { search.value = ''; view.query = ''; renderAll(); } });

  const tn = $('#trashNotice');
  tn.append(
    h('span', { text: 'This note is in the Trash.' }),
    h('button', { class: 'btn sm', type: 'button', text: 'Restore', onclick: () => view.noteId && restoreNote(view.noteId) }),
    h('button', { class: 'btn sm danger', type: 'button', text: 'Delete forever', onclick: () => view.noteId && deleteForever([view.noteId]) }));

  window.addEventListener('popstate', () => {
    if (app.classList.contains('show-editor') && narrowMq.matches) backToList();
  });
  narrowMq.addEventListener('change', () => { if (!narrowMq.matches) showPane('list'); });
  drawerMq.addEventListener('change', closeDrawer);

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      editor.flush().then(() => syncNow());
    }
  });
}

async function init() {
  await loadAll();
  applyTheme();
  await loadImageState();
  await loadSyncState();
  editor = new Editor();
  zoom = new NoteZoom();
  setSyncHooks({ beforeSync: () => editor.flush() });
  setFlushHook(() => editor.flush());
  buildStatic();

  try {
    const v = JSON.parse(localStorage.getItem('nb-view') || 'null');
    if (v && (v.kind === 'all' || v.kind === 'trash' || v.kind === 'calendar' || (v.kind === 'section' && state.sections.get(v.sectionId) && !state.sections.get(v.sectionId).deleted && !isHidden(v.sectionId)))) {
      view.kind = v.kind; view.sectionId = v.sectionId || null;
    }
  } catch { /* ignore */ }
  renderAll();
  const lastNote = localStorage.getItem('nb-note');
  if (lastNote && !narrowMq.matches && state.notes.get(lastNote) && !state.notes.get(lastNote).deleted && !noteHidden(state.notes.get(lastNote))) openNote(lastNote);

  on('notes', ({ id } = {}) => {
    renderSoon();
    const n = id && state.notes.get(id);
    if (n && n.deleted && view.noteId === id) { view.noteId = null; editor.showEmpty(); if (narrowMq.matches) showPane('list'); }
  });
  on('sections', () => {
    if (view.kind === 'section' && !sectionName(view.sectionId)) { view.kind = 'all'; view.sectionId = null; }
    // A password set on another device takes effect here as soon as it syncs.
    if ((view.kind === 'section' && isHidden(view.sectionId)) || (view.noteId && noteHidden(state.notes.get(view.noteId)))) afterLockChange();
    else renderSoon();
  });
  on('settings', renderSoon);
  on('locks', afterLockChange);
  on('accounts', renderSoon);
  on('prefs', () => { applyTheme(); renderBanner(); renderSyncChip(); });
  on('sync', () => { renderSyncChip(); renderBanner(); renderList(); });
  on('open-settings', focus => openSettings(focus));
  on('open-note', id => openNote(id));
  on('open-calendar', () => selectView('calendar'));
  startReminderAlerts(reminderItems, reminderDue);
  navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'open-note' && e.data.id) openNote(e.data.id); });
  const fromLink = new URLSearchParams(location.search).get('note');
  if (fromLink && state.notes.get(fromLink)) { history.replaceState(null, '', location.pathname); openNote(fromLink); }
  on('conflict', () => toast('A note was changed on two devices before syncing. Both versions were kept – look for "(conflict copy)".', { timeout: 10000 }));

  const redirect = consumeRedirectResult();
  if (redirect) handleRedirectResult(redirect);
  if (clientId()) loadGoogleScript().catch(() => {});

  // Keep Google access going without asking every hour (see renew.js).
  setRenewFlush(() => editor.flush());
  document.addEventListener('pointerdown', renewOnTap, true);
  if (!redirect) setTimeout(renewOnResume, 1500);

  window.addEventListener('online', () => { renderSyncChip(); requestSync(500); });
  window.addEventListener('offline', renderSyncChip);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') editor.flush();
    else {
      renewOnResume();
      if (Date.now() - syncState.lastSync > 30000) requestSync(300);
    }
  });
  window.addEventListener('pagehide', () => editor.flush());
  setInterval(() => {
    renderSyncChip();
    if (document.visibilityState === 'visible' && registry().some(tokenValid) && Date.now() - syncState.lastSync > 170000) syncNow();
  }, 30000);

  navigator.storage?.persist?.().catch(() => {});
  registerServiceWorker();
  requestSync(600);
}

init().catch(e => {
  console.error(e);
  document.body.innerHTML = `<div style="padding:24px;font-family:system-ui"><h2>My Notebook could not start</h2><p>${String(e.message || e).replace(/</g, '&lt;')}</p><p>Try reloading the page. If you use private browsing, switch to a normal window, because the app needs to save data on this device.</p></div>`;
});

// Exposed for automated tests only.
window.__nb = { state, view, syncNow, syncState, openNote, selectView, get editor() { return editor; } };
