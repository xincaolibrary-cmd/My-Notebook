// The note editor: rich text, tables, pictures, handwriting, flowcharts,
// YouTube videos and AI buttons.

import { $, h, debounce, htmlToText, escapeHtml, slug } from './util.js';
import { icon } from './icons.js';
import { sanitizeHtml } from './sanitize.js';
import { state, on, emit, getNote, updateNote, createNote, discardNote, requestSync } from './store.js';
import { modal, promptText, menu, toast } from './ui.js';
import { addLocalImage, resolveImage, prepareImage, openImageViewer } from './images.js';
import { openInkEditor, renderInkSVG } from './ink.js';
import { openFlowEditor, renderFlowSVG } from './flow.js';

const TEXT_COLORS = [['Default', ''], ['Red', '#dc2626'], ['Orange', '#ea580c'], ['Green', '#16a34a'], ['Blue', '#2563eb'], ['Purple', '#7c3aed'], ['Grey', '#6b7280']];
const HL_COLORS = [['None', ''], ['Yellow', '#fef08a'], ['Green', '#bbf7d0'], ['Blue', '#bfdbfe'], ['Pink', '#fbcfe8'], ['Orange', '#fed7aa']];
const SENTINEL = { fore: 'rgb(1, 2, 3)', back: 'rgb(1, 2, 4)' };

export function parseYouTube(text) {
  const s = String(text || '').trim();
  const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/|\/video\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null;
}

function isEmptyBlock(el) {
  return el && el.nodeType === 1 && /^(P|DIV|H1|H2|H3|H4)$/.test(el.tagName) && !el.textContent.trim() && !el.querySelector('img,figure,table,hr');
}

export class Editor {
  constructor() {
    this.wrap = $('#editorWrap');
    this.empty = $('#emptyEditor');
    this.titleEl = $('#noteTitle');
    this.body = $('#noteBody');
    this.toolbar = $('#toolbar');
    this.scroll = $('#edScroll');
    this.blockBar = $('#blockBar');
    this.tableBar = $('#tableBar');
    this.saveStateEl = $('#saveState');
    this.trashNotice = $('#trashNotice');
    this.filePicker = $('#filePicker');
    this.note = null;
    this.range = null;
    this.selected = null;
    this.readOnly = false;
    this.saveDebounced = debounce(() => this.save(), 700);
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* older browsers */ }
    this.buildToolbar();
    this.bind();
  }

  // Chrome sometimes puts lists or paragraphs inside a paragraph; lift them out.
  normalize() {
    const BLOCK = /^(UL|OL|P|DIV|TABLE|FIGURE|H1|H2|H3|H4|BLOCKQUOTE|PRE|HR)$/;
    const sel = window.getSelection();
    const saved = sel.rangeCount ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null;
    let changed = false;
    for (const el of [...this.body.children]) {
      if (!/^(P|DIV)$/.test(el.tagName) || el.className) continue;
      if (![...el.children].some(c => BLOCK.test(c.tagName))) continue;
      const parts = [];
      let run = null;
      for (const c of [...el.childNodes]) {
        if (c.nodeType === 1 && BLOCK.test(c.tagName)) { run = null; parts.push(c); continue; }
        if (!run && ((c.nodeType === 3 && !c.textContent.trim()) || c.nodeName === 'BR')) continue;
        if (!run) { run = h('p'); parts.push(run); }
        run.append(c);
      }
      el.replaceWith(...parts);
      changed = true;
    }
    if (changed && saved && saved[0]?.isConnected && saved[2]?.isConnected) {
      try { sel.setBaseAndExtent(saved[0], saved[1], saved[2], saved[3]); this.saveRange(); } catch { /* ignore */ }
    }
    return changed;
  }

  markEmpty() {
    const b = this.body;
    b.classList.toggle('is-empty', !b.textContent.trim() && !b.querySelector('img,figure,table,hr,ul,ol'));
  }

  // ---------- Open / close ----------
  async open(id, { keepScroll = false } = {}) {
    if (this.note && this.note.id !== id) await this.leave();
    const note = await getNote(id);
    if (!note || note.deleted) { this.showEmpty(); return; }
    const scrollTop = this.scroll.scrollTop;
    this.note = note;
    this.remoteChanged = false;
    this.titleEl.value = note.title || '';
    this.body.innerHTML = sanitizeHtml(note.html || '') || '<p><br></p>';
    this.hydrate();
    this.markEmpty();
    this.readOnly = !!note.trashed;
    this.body.contentEditable = this.readOnly ? 'false' : 'true';
    this.titleEl.readOnly = this.readOnly;
    this.wrap.classList.toggle('read-only', this.readOnly);
    this.trashNotice.hidden = !this.readOnly;
    this.wrap.hidden = false;
    this.empty.hidden = true;
    this.range = null;
    this.deselect();
    this.tableBar.hidden = true;
    this.setSaveState('');
    this.scroll.scrollTop = keepScroll ? scrollTop : 0;
    this.updateToolbarState();
  }

  showEmpty() {
    this.note = null;
    this.wrap.hidden = true;
    this.empty.hidden = false;
  }

  // Save, and throw away a note that was created but left completely empty.
  async leave() {
    await this.flush();
    const n = this.note;
    if (!n) return;
    const cur = await getNote(n.id);
    if (cur && !cur.trashed && !cur.deleted && !cur.title && !(cur.text || '').trim() && !/<(img|figure|table|hr)\b/i.test(cur.html || '')) {
      await discardNote(n.id);
    }
  }

  async close() {
    await this.leave();
    this.showEmpty();
  }

  flush() {
    if (this.saveDebounced.pending()) return this.saveDebounced.flush();
    return Promise.resolve();
  }

  // ---------- Rendering of special blocks ----------
  hydrate(root = this.body) {
    root.querySelectorAll('figure.nb-ink, figure.nb-flow, figure.nb-video').forEach(f => this.renderBlock(f));
    root.querySelectorAll('img.nb-img').forEach(img => {
      if (!img.getAttribute('src')) resolveImage(img).then(changed => { if (changed) this.queueSave(); });
    });
    root.querySelectorAll('a[href]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  }

  renderBlock(fig) {
    fig.contentEditable = 'false';
    fig.classList.add('nb-block');
    try {
      if (fig.classList.contains('nb-ink')) fig.innerHTML = renderInkSVG(JSON.parse(fig.dataset.ink || '{}'));
      else if (fig.classList.contains('nb-flow')) fig.innerHTML = renderFlowSVG(JSON.parse(fig.dataset.flow || '{}'));
      else if (fig.classList.contains('nb-video')) {
        const id = parseYouTube(fig.dataset.yt);
        if (!id) { fig.innerHTML = '<div class="nb-empty-block">Video link is not valid</div>'; return; }
        fig.innerHTML = `<div class="nb-video-frame"><iframe src="https://www.youtube-nocookie.com/embed/${id}" title="YouTube video" loading="lazy" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div><figcaption>YouTube · <a href="https://youtu.be/${id}" target="_blank" rel="noopener noreferrer">youtu.be/${id}</a></figcaption>`;
      }
    } catch {
      fig.innerHTML = '<div class="nb-empty-block">This block could not be shown</div>';
    }
  }

  serialize() {
    const c = this.body.cloneNode(true);
    c.querySelectorAll('figure.nb-ink, figure.nb-flow, figure.nb-video').forEach(f => { f.innerHTML = ''; });
    c.querySelectorAll('img.nb-img').forEach(img => { img.removeAttribute('src'); img.classList.remove('nb-img-missing'); });
    c.querySelectorAll('.nb-selected').forEach(el => el.classList.remove('nb-selected'));
    return sanitizeHtml(c.innerHTML);
  }

  // ---------- Saving ----------
  queueSave() {
    if (!this.note || this.readOnly) return;
    this.setSaveState('editing');
    this.saveDebounced();
  }

  async save() {
    if (!this.note || this.readOnly) return;
    const id = this.note.id;
    const html = this.serialize();
    const title = this.titleEl.value.trim();
    const cur = await getNote(id);
    if (!cur || cur.deleted) return;
    if (this.remoteChanged) {
      // Someone changed this note on another device while you were typing here: keep both.
      this.remoteChanged = false;
      if (html !== (cur.html || '') || title !== (cur.title || '')) {
        const copy = await createNote({ sectionId: cur.sectionId, title: `${title || 'Untitled'} (conflict copy)`, html });
        await updateNote(copy.id, { text: htmlToText(html) });
        toast('This note was changed on another device while you were editing. Your version was saved as a "(conflict copy)".', { timeout: 10000 });
      }
      await this.open(id, { keepScroll: true });
      return;
    }
    if ((html === (cur.html || '') || html === sanitizeHtml(cur.html || '')) && title === (cur.title || '')) { this.note = cur; this.setSaveState('saved'); return; }
    this.setSaveState('saving');
    const n = await updateNote(id, { html, title, text: htmlToText(html) });
    if (n && this.note && this.note.id === id) this.note = n;
    this.setSaveState('saved');
  }

  setSaveState(s) {
    this.saveStateEl.textContent = s === 'saving' || s === 'editing' ? 'Saving…' : s === 'saved' ? 'Saved' : '';
  }

  // ---------- Selection helpers ----------
  saveRange() {
    const sel = window.getSelection();
    if (sel.rangeCount && this.body.contains(sel.anchorNode)) this.range = sel.getRangeAt(0).cloneRange();
  }

  restoreRange() {
    const sel = window.getSelection();
    if (this.range && sel.rangeCount && document.activeElement === this.body) {
      const cur = sel.getRangeAt(0);
      if (cur.startContainer === this.range.startContainer && cur.startOffset === this.range.startOffset &&
          cur.endContainer === this.range.endContainer && cur.endOffset === this.range.endOffset) return;
    }
    if (this.range && this.body.contains(this.range.startContainer)) {
      this.body.focus({ preventScroll: true });
      sel.removeAllRanges();
      sel.addRange(this.range);
      return;
    }
    this.body.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(this.body);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
  }

  closestInBody(sel) {
    let n = this.range?.startContainer || window.getSelection().anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    const el = n?.closest?.(sel);
    return el && this.body.contains(el) ? el : null;
  }

  exec(cmd, value = null) {
    if (this.readOnly) return;
    this.restoreRange();
    document.execCommand('styleWithCSS', false, cmd === 'foreColor' || cmd === 'hiliteColor');
    document.execCommand(cmd, false, value);
    this.normalize();
    this.saveRange();
    this.queueSave();
    this.updateToolbarState();
  }

  // Put a block (table, drawing, video...) after the paragraph holding the cursor.
  insertBlock(el) {
    this.restoreRange();
    let top = this.range?.startContainer;
    while (top && top.parentNode !== this.body) top = top.parentNode;
    if (!top || top === this.body) this.body.append(el);
    else if (isEmptyBlock(top)) top.replaceWith(el);
    else top.after(el);
    if (!el.nextElementSibling || el.nextElementSibling.matches('figure, .nb-table-wrap')) el.after(h('p', null, h('br')));
    const r = document.createRange();
    r.setStart(el.nextElementSibling, 0);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
    this.queueSave();
  }

  insertInline(node) {
    this.restoreRange();
    const sel = window.getSelection();
    let r = sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!r || !this.body.contains(r.startContainer)) {
      const p = h('p');
      this.body.append(p);
      r = document.createRange();
      r.setStart(p, 0);
    }
    r.deleteContents();
    if (r.startContainer === this.body) {
      const p = h('p');
      r.insertNode(p);
      p.append(node);
    } else {
      r.insertNode(node);
    }
    r.setStartAfter(node);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
    this.queueSave();
  }

  insertHtml(html) {
    this.restoreRange();
    document.execCommand('insertHTML', false, html);
    this.saveRange();
    this.hydrate();
    this.queueSave();
  }

  // ---------- Toolbar ----------
  buildToolbar() {
    const sep = () => h('span', { class: 'tb-sep' });
    const items = [
      ['undo', 'Undo', () => this.exec('undo')],
      ['redo', 'Redo', () => this.exec('redo')],
      sep(),
      ['heading', 'Text style', b => this.styleMenu(b), 'style'],
      ['bold', 'Bold (Ctrl+B)', () => this.exec('bold'), 'bold'],
      ['italic', 'Italic (Ctrl+I)', () => this.exec('italic'), 'italic'],
      ['underline', 'Underline (Ctrl+U)', () => this.exec('underline'), 'underline'],
      ['strike', 'Strikethrough', () => this.exec('strikeThrough'), 'strikeThrough'],
      ['textColor', 'Text colour', b => this.colorMenu(b, 'fore')],
      ['highlighter', 'Highlight', b => this.colorMenu(b, 'back')],
      sep(),
      ['list', 'Bullet list', () => this.listCommand('insertUnorderedList'), 'insertUnorderedList'],
      ['listOl', 'Numbered list', () => this.listCommand('insertOrderedList'), 'insertOrderedList'],
      ['checkSq', 'Checklist', () => this.toggleChecklist()],
      ['link', 'Link (Ctrl+K)', () => this.editLink()],
      sep(),
      ['table', 'Insert table', () => this.insertTable(), null, 'Table'],
      ['image', 'Insert picture', () => this.pickImage(), null, 'Picture'],
      ['pen', 'Handwriting', () => this.newInk(), null, 'Write'],
      ['flow', 'Flowchart', () => this.newFlow(), null, 'Flowchart'],
      ['video', 'YouTube video', () => this.addVideo(), null, 'Video'],
      ['hr', 'Divider line', () => this.exec('insertHorizontalRule')],
      sep(),
      ['sparkles', 'AI tools', b => this.aiMenu(b), null, 'AI']
    ];
    this.stateButtons = {};
    for (const it of items) {
      if (it instanceof Node) { this.toolbar.append(it); continue; }
      const [ic, title, run, stateKey, label] = it;
      const b = h('button', { class: `tb-btn${label ? ' labeled' : ''}`, type: 'button', title, 'aria-label': title });
      b.innerHTML = icon(ic, 19) + (label ? `<span>${label}</span>` : '');
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => { if (!this.readOnly) run(b); });
      if (stateKey && stateKey !== 'style') this.stateButtons[stateKey] = b;
      this.toolbar.append(b);
    }
  }

  updateToolbarState() {
    for (const [cmd, b] of Object.entries(this.stateButtons)) {
      let on = false;
      try { on = document.queryCommandState(cmd); } catch { /* ignore */ }
      b.classList.toggle('active', on && this.body.contains(window.getSelection().anchorNode));
    }
  }

  styleMenu(btn) {
    const cur = this.closestInBody('h1,h2,h3,blockquote,pre')?.tagName || 'P';
    const items = [['Normal text', 'P'], ['Heading 1', 'H1'], ['Heading 2', 'H2'], ['Heading 3', 'H3'], ['Quote', 'BLOCKQUOTE'], ['Code', 'PRE']];
    menu(btn, items.map(([label, tag]) => ({
      label, checked: cur === tag,
      onClick: () => this.exec('formatBlock', `<${cur === tag && tag !== 'P' ? 'p' : tag.toLowerCase()}>`)
    })));
  }

  colorMenu(btn, mode) {
    const list = mode === 'fore' ? TEXT_COLORS : HL_COLORS;
    menu(btn, list.map(([label, c]) => ({
      label, swatch: c || 'transparent',
      onClick: () => this.applyColor(mode, c)
    })));
  }

  applyColor(mode, color) {
    this.exec(mode === 'fore' ? 'foreColor' : 'hiliteColor', color || SENTINEL[mode]);
    if (color) return;
    const prop = mode === 'fore' ? 'color' : 'backgroundColor';
    const css = mode === 'fore' ? 'color' : 'background-color';
    for (const el of this.body.querySelectorAll('[style]')) {
      if (el.style[prop].replace(/\s/g, '') === SENTINEL[mode].replace(/\s/g, '')) {
        el.style.removeProperty(css);
        if (!el.getAttribute('style')) el.removeAttribute('style');
        if (el.tagName === 'SPAN' && !el.attributes.length) el.replaceWith(...el.childNodes);
      }
    }
    for (const el of this.body.querySelectorAll('font[color]')) {
      if (el.getAttribute('color').toLowerCase() === '#010203') el.replaceWith(...el.childNodes);
    }
    this.queueSave();
  }

  // Browsers merge a new bullet list into a checklist next to it; split it off again.
  listCommand(cmd) {
    this.exec(cmd);
    const li = this.closestInBody('li');
    const ul = li?.parentElement;
    if (!li || !ul || !ul.classList.contains('nb-check') || li.hasAttribute('data-checked')) return;
    let start = li, end = li;
    while (start.previousElementSibling && !start.previousElementSibling.hasAttribute('data-checked')) start = start.previousElementSibling;
    while (end.nextElementSibling && !end.nextElementSibling.hasAttribute('data-checked')) end = end.nextElementSibling;
    const moving = [], after = [];
    let x = start;
    while (x) { moving.push(x); if (x === end) break; x = x.nextElementSibling; }
    x = end.nextElementSibling;
    while (x) { after.push(x); x = x.nextElementSibling; }
    const plain = h('ul');
    ul.after(plain);
    plain.append(...moving);
    if (after.length) { const rest = h('ul', { class: 'nb-check' }); rest.append(...after); plain.after(rest); }
    if (!ul.children.length) ul.remove();
    this.placeCaret(li, !!li.textContent);
    this.queueSave();
  }

  toggleChecklist() {
    const ul = this.closestInBody('ul');
    if (ul && ul.classList.contains('nb-check')) {
      ul.classList.remove('nb-check');
      ul.querySelectorAll('li').forEach(li => li.removeAttribute('data-checked'));
      this.queueSave();
      return;
    }
    if (ul) {
      ul.classList.add('nb-check');
      ul.querySelectorAll(':scope > li').forEach(li => { if (!li.dataset.checked) li.dataset.checked = 'false'; });
      this.queueSave();
      return;
    }
    if (this.closestInBody('ol')) this.exec('insertOrderedList'); // leave the numbered list first
    this.restoreRange();
    let block = this.range?.startContainer;
    while (block && block.parentNode !== this.body) block = block.parentNode;
    const li = h('li', { 'data-checked': 'false' });
    const list = h('ul', { class: 'nb-check' }, li);
    if (!block || block === this.body) {
      this.body.append(list);
    } else if (block.nodeType === 3) {
      block.replaceWith(list);
      li.append(block);
    } else if (/^(P|DIV|H1|H2|H3|H4|BLOCKQUOTE|PRE)$/.test(block.tagName)) {
      while (block.firstChild) li.append(block.firstChild);
      block.replaceWith(list);
    } else {
      block.after(list);
    }
    if (!li.textContent && !li.querySelector('br')) li.append(h('br'));
    this.placeCaret(li, !!li.textContent);
    this.markEmpty();
    this.queueSave();
  }

  async editLink() {
    this.saveRange();
    const a = this.closestInBody('a');
    const url = await promptText({ title: a ? 'Edit link' : 'Add link', label: 'Web address', value: a ? a.getAttribute('href') : 'https://', okLabel: 'Save', hint: 'Leave empty to remove the link.' });
    if (url === null) return;
    const clean = url.trim();
    if (!clean || clean === 'https://') { if (a) { a.replaceWith(...a.childNodes); this.queueSave(); } return; }
    const href = /^(https?:|mailto:|tel:)/i.test(clean) ? clean : 'https://' + clean;
    if (a) { a.href = href; this.queueSave(); return; }
    this.restoreRange();
    if (window.getSelection().isCollapsed) this.insertHtml(`<a href="${escapeHtml(href)}">${escapeHtml(clean)}</a>&nbsp;`);
    else this.exec('createLink', href);
    this.hydrate();
  }

  async insertTable() {
    this.saveRange();
    const rows = h('input', { class: 'input', type: 'number', min: '1', max: '50', value: '3' });
    const cols = h('input', { class: 'input', type: 'number', min: '1', max: '12', value: '3' });
    const head = h('input', { type: 'checkbox', checked: true });
    const ok = await modal({
      title: 'Insert table',
      body: h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', { text: 'Rows' }), rows),
        h('label', { class: 'field' }, h('span', { text: 'Columns' }), cols),
        h('label', { class: 'check-row span2' }, head, h('span', { text: 'First row is a header' }))),
      actions: [{ label: 'Cancel', value: false }, { label: 'Insert', primary: true, value: true }]
    });
    if (!ok) return;
    const r = Math.max(1, Math.min(50, Number(rows.value) || 3));
    const c = Math.max(1, Math.min(12, Number(cols.value) || 3));
    const table = h('table', { class: 'nb-table' });
    const tbody = h('tbody');
    for (let i = 0; i < r; i++) {
      const tr = h('tr');
      for (let j = 0; j < c; j++) tr.append(h(i === 0 && head.checked ? 'th' : 'td', null, h('br')));
      tbody.append(tr);
    }
    table.append(tbody);
    const wrap = h('div', { class: 'nb-table-wrap' }, table);
    this.insertBlock(wrap);
    this.placeCaret(table.rows[0].cells[0]);
  }

  placeCaret(el, atEnd = false) {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(!atEnd);
    const sel = window.getSelection();
    this.body.focus({ preventScroll: true });
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
  }

  tableAction(action) {
    const cell = this.closestInBody('td,th');
    if (!cell) return;
    const row = cell.parentElement;
    const table = cell.closest('table');
    const idx = cell.cellIndex;
    const newCell = tag => h(tag, null, h('br'));
    let focus = cell;
    switch (action) {
      case 'rowAbove': case 'rowBelow': {
        const tr = h('tr');
        for (let j = 0; j < row.cells.length; j++) tr.append(newCell('td'));
        action === 'rowAbove' ? row.before(tr) : row.after(tr);
        focus = tr.cells[Math.min(idx, tr.cells.length - 1)];
        break;
      }
      case 'colLeft': case 'colRight':
        for (const tr of table.rows) {
          const ref = tr.cells[Math.min(idx, tr.cells.length - 1)];
          const c = newCell(ref && ref.tagName === 'TH' ? 'th' : 'td');
          if (!ref) tr.append(c); else action === 'colLeft' ? ref.before(c) : ref.after(c);
          if (tr === row) focus = c;
        }
        break;
      case 'delRow':
        if (table.rows.length <= 1) return this.tableAction('delTable');
        focus = (row.nextElementSibling || row.previousElementSibling)?.cells[0];
        row.remove();
        break;
      case 'delCol':
        if (row.cells.length <= 1) return this.tableAction('delTable');
        for (const tr of table.rows) tr.cells[idx]?.remove();
        focus = row.cells[Math.min(idx, row.cells.length - 1)];
        break;
      case 'header': {
        const first = table.rows[0];
        const toTh = first.cells[0]?.tagName !== 'TH';
        for (const c of [...first.cells]) {
          const n = h(toTh ? 'th' : 'td');
          while (c.firstChild) n.append(c.firstChild);
          c.replaceWith(n);
        }
        focus = first.cells[0];
        break;
      }
      case 'delTable': {
        const wrap = table.closest('.nb-table-wrap') || table;
        const next = wrap.nextElementSibling;
        wrap.remove();
        this.tableBar.hidden = true;
        if (next) this.placeCaret(next);
        this.queueSave();
        return;
      }
    }
    if (focus) this.placeCaret(focus);
    this.queueSave();
    this.positionTableBar();
  }

  positionTableBar() {
    const cell = this.readOnly ? null : this.closestInBody('td,th');
    if (!cell) { this.tableBar.hidden = true; return; }
    const table = cell.closest('table');
    const sr = this.scroll.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    this.tableBar.hidden = false;
    const top = tr.top - sr.top + this.scroll.scrollTop - this.tableBar.offsetHeight - 6;
    this.tableBar.style.top = Math.max(this.scroll.scrollTop + 4, top) + 'px';
    this.tableBar.style.left = Math.max(8, tr.left - sr.left) + 'px';
  }

  buildTableBar() {
    const acts = [['rowAbove', '+ Row above'], ['rowBelow', '+ Row below'], ['colLeft', '+ Column left'], ['colRight', '+ Column right'], ['delRow', '− Row'], ['delCol', '− Column'], ['header', 'Header row'], ['delTable', 'Delete table']];
    for (const [a, label] of acts) {
      const b = h('button', { class: `fb-btn ${a === 'delTable' ? 'danger' : ''}`, type: 'button', text: label });
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => this.tableAction(a));
      this.tableBar.append(b);
    }
  }

  // ---------- Pictures ----------
  pickImage() {
    this.saveRange();
    this.filePicker.value = '';
    this.filePicker.click();
  }

  async insertImages(files) {
    if (!this.note) return;
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      const blob = await prepareImage(f);
      const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      const name = `${slug(this.titleEl.value || 'note')}-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
      const { id, url } = await addLocalImage(blob, this.note.id, name);
      this.insertInline(h('img', { class: 'nb-img', 'data-local': id, src: url, alt: '' }));
    }
    await this.save();
    requestSync(1500);
  }

  // Pictures pasted from a web page as embedded data become normal note pictures.
  async importDataImages(html) {
    if (!html.includes('data:image')) return html;
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    for (const img of doc.querySelectorAll('img[src^="data:image"]')) {
      try {
        const blob = await (await fetch(img.getAttribute('src'))).blob();
        const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const { id } = await addLocalImage(blob, this.note.id, `pasted-${Date.now()}.${ext}`);
        img.removeAttribute('src');
        img.setAttribute('data-local', id);
        img.setAttribute('class', 'nb-img');
      } catch { img.remove(); }
    }
    return doc.body.innerHTML;
  }

  // ---------- Handwriting / flowchart / video blocks ----------
  async newInk() {
    this.saveRange();
    const data = await openInkEditor(null);
    if (!data || !data.strokes.length) return;
    const fig = h('figure', { class: 'nb-block nb-ink', 'data-ink': JSON.stringify(data) });
    this.renderBlock(fig);
    this.insertBlock(fig);
  }

  async editInk(fig) {
    let data;
    try { data = JSON.parse(fig.dataset.ink); } catch { data = null; }
    const res = await openInkEditor(data);
    if (!res) return;
    if (!res.strokes.length) { fig.remove(); this.deselect(); this.queueSave(); return; }
    fig.dataset.ink = JSON.stringify(res);
    this.renderBlock(fig);
    this.queueSave();
  }

  async newFlow() {
    this.saveRange();
    const data = await openFlowEditor(null);
    if (!data || !data.nodes.length) return;
    const fig = h('figure', { class: 'nb-block nb-flow', 'data-flow': JSON.stringify(data) });
    this.renderBlock(fig);
    this.insertBlock(fig);
  }

  async editFlow(fig) {
    let data;
    try { data = JSON.parse(fig.dataset.flow); } catch { data = null; }
    const res = await openFlowEditor(data);
    if (!res) return;
    if (!res.nodes.length) { fig.remove(); this.deselect(); this.queueSave(); return; }
    fig.dataset.flow = JSON.stringify(res);
    this.renderBlock(fig);
    this.queueSave();
  }

  insertVideo(id) {
    const fig = h('figure', { class: 'nb-block nb-video', 'data-yt': id });
    this.renderBlock(fig);
    this.insertBlock(fig);
  }

  async addVideo({ fromFile = false } = {}) {
    this.saveRange();
    const input = h('input', { class: 'input', type: 'url', placeholder: 'https://youtu.be/…', autocomplete: 'off' });
    const status = h('p', { class: 'hint' });
    const body = h('div', { class: 'video-steps' },
      fromFile ? h('p', { class: 'note-callout', text: 'Videos are not stored in your notes. Upload the video to your YouTube account, then paste its link here.' }) : null,
      h('div', { class: 'step' },
        h('span', { class: 'step-num', text: '1' }),
        h('div', null,
          h('p', null, h('strong', { text: 'Upload the video to YouTube' })),
          h('p', { class: 'hint', text: 'Choose "Unlisted" so only people with the link can see it. When it has finished, copy its link (Share → Copy link).' }),
          h('button', {
            class: 'btn', type: 'button', html: icon('external', 16) + ' Open YouTube upload',
            onclick: () => window.open('https://www.youtube.com/upload', '_blank', 'noopener')
          }))),
      h('div', { class: 'step' },
        h('span', { class: 'step-num', text: '2' }),
        h('div', { class: 'grow' },
          h('p', null, h('strong', { text: 'Paste the video link' })),
          input, status)));
    const id = await modal({
      title: 'Add a YouTube video', body,
      actions: [{ label: 'Cancel', value: null }, {
        label: 'Insert video', primary: true,
        validate: () => { const ok = !!parseYouTube(input.value); status.textContent = ok ? '' : 'That doesn\'t look like a YouTube link.'; return ok; },
        value: () => parseYouTube(input.value)
      }],
      onOpen: () => {
        input.addEventListener('input', () => { status.textContent = parseYouTube(input.value) ? '✓ Video link found' : ''; });
        if (navigator.clipboard?.readText && document.hasFocus()) {
          navigator.clipboard.readText().then(t => { if (parseYouTube(t) && !input.value) { input.value = t.trim(); status.textContent = '✓ Video link found'; } }).catch(() => {});
        }
      }
    });
    if (id) this.insertVideo(id);
  }

  // ---------- AI buttons ----------
  aiMenu(btn) {
    this.saveRange();
    const tools = state.settings?.aiTools || [];
    const items = tools.map(t => ({ label: t.name, icon: 'external', onClick: () => this.runAi(t) }));
    if (items.length) items.push({ sep: true });
    items.push({ label: 'Edit AI buttons…', icon: 'settings', onClick: () => emit('open-settings', 'ai') });
    menu(btn, items, { align: 'right' });
  }

  runAi(tool) {
    let text = this.range && !this.range.collapsed ? this.range.toString() : '';
    const usedSelection = !!text;
    if (!text) text = [this.titleEl.value.trim(), htmlToText(this.serialize())].filter(Boolean).join('\n\n');
    let url = (tool.url || '').trim();
    if (!url) return;
    if (url.includes('{text}')) url = url.split('{text}').join(encodeURIComponent(text.slice(0, 1800)));
    if (tool.copy && text && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => toast(`${usedSelection ? 'Selected text' : 'Note'} copied – paste it into ${tool.name}.`))
        .catch(() => {});
    }
    window.open(url, '_blank', 'noopener');
  }

  // ---------- Selecting pictures and blocks ----------
  select(el) {
    this.deselect();
    this.selected = el;
    el.classList.add('nb-selected');
    const bar = this.blockBar;
    bar.innerHTML = '';
    const add = (label, ic, fn, danger) => {
      const b = h('button', { class: `fb-btn ${danger ? 'danger' : ''}`, type: 'button' });
      b.innerHTML = (ic ? icon(ic, 16) : '') + `<span>${label}</span>`;
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('click', fn);
      bar.append(b);
    };
    const remove = () => { el.remove(); this.deselect(); this.queueSave(); };
    if (el.tagName === 'IMG') {
      for (const [s, label] of [['S', 'Small'], ['M', 'Medium'], ['', 'Full']]) {
        add(label, null, () => { if (s) el.dataset.size = s; else el.removeAttribute('data-size'); this.queueSave(); this.positionBar(el); });
      }
      add('View', 'expand', () => openImageViewer(el.src));
      add('Delete', 'trash', remove, true);
    } else if (el.classList.contains('nb-ink')) {
      add('Edit handwriting', 'pen', () => this.editInk(el));
      add('Delete', 'trash', remove, true);
    } else if (el.classList.contains('nb-flow')) {
      add('Edit flowchart', 'flow', () => this.editFlow(el));
      add('Delete', 'trash', remove, true);
    } else if (el.classList.contains('nb-video')) {
      add('Open on YouTube', 'external', () => window.open(`https://youtu.be/${el.dataset.yt}`, '_blank', 'noopener'));
      add('Delete', 'trash', remove, true);
    } else if (el.tagName === 'A') {
      el.classList.remove('nb-selected');
      add('Open link', 'external', () => window.open(el.href, '_blank', 'noopener'));
      add('Edit', 'link', () => { this.placeCaret(el); this.editLink(); });
      add('Remove link', 'x', () => { el.replaceWith(...el.childNodes); this.deselect(); this.queueSave(); });
    }
    if (this.readOnly) [...bar.querySelectorAll('.fb-btn')].forEach(b => { if (!/View|Open/.test(b.textContent)) b.remove(); });
    bar.hidden = false;
    this.positionBar(el);
  }

  positionBar(el) {
    const sr = this.scroll.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const bh = this.blockBar.offsetHeight;
    let top = r.top - sr.top + this.scroll.scrollTop - bh - 6;
    if (r.top - sr.top < bh + 10) top = r.bottom - sr.top + this.scroll.scrollTop + 6;
    this.blockBar.style.top = top + 'px';
    this.blockBar.style.left = Math.max(8, Math.min(r.left - sr.left, sr.width - this.blockBar.offsetWidth - 8)) + 'px';
  }

  deselect() {
    if (this.selected) this.selected.classList.remove('nb-selected');
    this.selected = null;
    this.blockBar.hidden = true;
  }

  // ---------- Events ----------
  bind() {
    const body = this.body;
    this.buildTableBar();

    this.titleEl.addEventListener('input', () => this.queueSave());
    this.titleEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.placeCaret(body.firstElementChild || body); }
    });

    body.addEventListener('input', e => {
      if (e.inputType === 'insertParagraph') {
        const li = this.closestInBody('li');
        if (li && li.parentElement.classList.contains('nb-check') && !li.textContent.trim()) li.dataset.checked = 'false';
      }
      if (!body.firstElementChild && body.textContent) {
        // keep the first line inside a paragraph
        const p = h('p');
        while (body.firstChild) p.append(body.firstChild);
        body.append(p);
        const r = document.createRange();
        r.selectNodeContents(p); r.collapse(false);
        window.getSelection().removeAllRanges(); window.getSelection().addRange(r);
      }
      this.normalize();
      this.markEmpty();
      this.queueSave();
    });

    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (!sel.rangeCount || !body.contains(sel.anchorNode)) return;
      this.range = sel.getRangeAt(0).cloneRange();
      cancelAnimationFrame(this._selRaf);
      this._selRaf = requestAnimationFrame(() => { this.updateToolbarState(); this.positionTableBar(); });
    });

    body.addEventListener('click', e => {
      const t = e.target;
      const fig = t.closest('figure.nb-block');
      if (fig && body.contains(fig)) {
        if (t.closest('figcaption a')) return;
        e.preventDefault();
        this.select(fig);
        return;
      }
      if (t.tagName === 'IMG' && body.contains(t)) { this.select(t); return; }
      const a = t.closest('a[href]');
      if (a && body.contains(a)) {
        if (e.ctrlKey || e.metaKey) { window.open(a.href, '_blank', 'noopener'); return; }
        this.select(a);
        return;
      }
      const li = t.closest('ul.nb-check > li');
      if (li && !this.readOnly) {
        const r = li.getBoundingClientRect();
        if (e.clientX - r.left < 28) {
          li.dataset.checked = li.dataset.checked === 'true' ? 'false' : 'true';
          this.queueSave();
        }
      }
      this.deselect();
    });

    body.addEventListener('dblclick', e => {
      const fig = e.target.closest('figure.nb-block');
      if (!fig || this.readOnly) return;
      if (fig.classList.contains('nb-ink')) this.editInk(fig);
      else if (fig.classList.contains('nb-flow')) this.editFlow(fig);
    });

    body.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      if (this.selected && this.selected.tagName !== 'A' && (e.key === 'Backspace' || e.key === 'Delete')) {
        e.preventDefault();
        this.selected.remove();
        this.deselect();
        this.queueSave();
        return;
      }
      if (this.selected && !mod) this.deselect();
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); this.editLink(); return; }
      if (e.key === 'Tab') {
        const cell = this.closestInBody('td,th');
        if (cell) {
          e.preventDefault();
          const cells = [...cell.closest('table').querySelectorAll('td,th')];
          const i = cells.indexOf(cell) + (e.shiftKey ? -1 : 1);
          if (i >= 0 && i < cells.length) this.placeCaret(cells[i]);
          else if (i >= cells.length) this.tableAction('rowBelow');
          return;
        }
        if (this.closestInBody('li')) { e.preventDefault(); this.exec(e.shiftKey ? 'outdent' : 'indent'); return; }
        e.preventDefault();
        if (!e.shiftKey) document.execCommand('insertText', false, '    ');
      }
    });

    body.addEventListener('paste', async e => {
      if (this.readOnly || !this.note) return;
      const cd = e.clipboardData;
      if (!cd) return;
      const files = [...(cd.files || [])];
      const images = files.filter(f => f.type.startsWith('image/'));
      const videos = files.filter(f => f.type.startsWith('video/'));
      if (images.length || videos.length) {
        e.preventDefault();
        this.saveRange();
        if (images.length) await this.insertImages(images);
        if (videos.length) this.addVideo({ fromFile: true });
        return;
      }
      const html = cd.getData('text/html');
      const text = cd.getData('text/plain');
      const yt = text && !/\s/.test(text.trim()) ? parseYouTube(text) : null;
      if (yt && /youtu/.test(text)) { e.preventDefault(); this.saveRange(); this.insertVideo(yt); return; }
      e.preventDefault();
      this.saveRange();
      if (html) {
        let clean = sanitizeHtml(html, { paste: true });
        clean = await this.importDataImages(clean);
        this.insertHtml(clean);
      } else if (text) {
        this.restoreRange();
        document.execCommand('insertText', false, text);
        this.queueSave();
      }
    });

    body.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
    body.addEventListener('drop', async e => {
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length || this.readOnly) return;
      e.preventDefault();
      const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (pos && body.contains(pos.startContainer)) this.range = pos;
      const images = files.filter(f => f.type.startsWith('image/'));
      if (images.length) await this.insertImages(images);
      if (files.some(f => f.type.startsWith('video/'))) this.addVideo({ fromFile: true });
    });

    this.filePicker.addEventListener('change', () => {
      const files = [...this.filePicker.files];
      if (files.length) this.insertImages(files);
    });

    this.scroll.addEventListener('scroll', () => {
      if (this.selected) this.positionBar(this.selected);
    }, { passive: true });

    on('image-uploaded', ({ localId, fileId, acct }) => {
      let changed = false;
      body.querySelectorAll(`img[data-local="${CSS.escape(localId)}"]`).forEach(img => {
        img.removeAttribute('data-local');
        img.setAttribute('data-file', fileId);
        img.setAttribute('data-acct', acct);
        changed = true;
      });
      if (changed) this.queueSave();
    });

    on('remote-note', ({ id }) => {
      if (!this.note || this.note.id !== id) return;
      if (this.saveDebounced.pending()) this.remoteChanged = true;
      else this.open(id, { keepScroll: true });
    });

    on('accounts', () => {
      body.querySelectorAll('img.nb-img-missing').forEach(img => resolveImage(img));
    });
  }
}
