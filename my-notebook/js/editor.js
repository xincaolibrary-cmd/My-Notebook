// The note editor: rich text with headings, tables with formulas, pictures,
// attachments, handwriting, flowcharts, YouTube videos, maps, callouts,
// emoji and icons, links to other notes, reminders and AI buttons.
// 1.2 adds fonts and text sizes, bullet styles, linked numbering and indents.

import { $, h, debounce, htmlToText, escapeHtml, slug, download, uid } from './util.js';
import { icon, iconCss } from './icons.js';
import { sanitizeHtml } from './sanitize.js';
import { noteHidden } from './locks.js';
import { FormatPainter } from './painter.js';
import { state, on, emit, getNote, updateNote, createNote, discardNote, requestSync, liveSections } from './store.js';
import { modal, promptText, menu, closeMenu, toast, overlay } from './ui.js';
import {
  FONT_SIZES, FONTS, fontByKey, BULLETS, LIST_COLORS, NUM_FORMATS, formatCss,
  renumberLists, splitListAt, changeIndent, indentListItem
} from './format.js';
import { addLocalImage, resolveImage, prepareImage, openImageViewer, fileBlob } from './images.js';
import { openInkEditor, renderInkSVG } from './ink.js';
import { openFlowEditor, renderFlowSVG } from './flow.js';
import { recalcTable, sumFormulaFor, cellAddress, FORMULA_HELP } from './formulas.js';
import { openEmojiPicker } from './emoji.js';
import { REPEATS, readReminder, writeReminder, extractReminders, parseAt, ymd, hm, toAt, googleCalendarUrl, icsFor } from './calendar.js';
import {
  parseMapInput, mapEmbedUrl, mapOpenUrl, mapBlockHtml, fileBlockHtml, fileKind, canPreview, driveFileUrl,
  CALLOUTS, TONE_COLORS, HR_STYLES, HR_WIDTHS, HR_COLORS, applyHrStyle
} from './blocks.js';

const TEXT_COLORS = [['Default', ''], ['Red', '#dc2626'], ['Orange', '#ea580c'], ['Green', '#16a34a'], ['Blue', '#2563eb'], ['Purple', '#7c3aed'], ['Grey', '#6b7280']];
const HL_COLORS = [['None', ''], ['Yellow', '#fef08a'], ['Green', '#bbf7d0'], ['Blue', '#bfdbfe'], ['Pink', '#fbcfe8'], ['Orange', '#fed7aa']];
const SENTINEL = { fore: 'rgb(1, 2, 3)', back: 'rgb(1, 2, 4)' };
const STYLES = [['Normal text', 'P'], ['Heading 1', 'H1'], ['Heading 2', 'H2'], ['Heading 3', 'H3'], ['Heading 4', 'H4'], ['Quote', 'BLOCKQUOTE'], ['Code', 'PRE']];
const BLOCK_FIGS = 'figure.nb-ink, figure.nb-flow, figure.nb-video, figure.nb-map, figure.nb-file';
const MAX_FILE = 300 * 1024 * 1024;
const ZWSP = '\u200B';
const INDENT_BLOCKS = 'p, h1, h2, h3, h4, blockquote, pre';
const fmtPt = px => String(Math.round(px * 0.75 * 2) / 2);
const lastBullet = () => { try { return JSON.parse(localStorage.getItem('nb-bullet') || '{}'); } catch { return {}; } };

// Tidy font sizes and fonts before saving: drop typing placeholders, empty
// wrappers and "default" markers that have nothing to undo.
function cleanFormatting(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (w.nextNode()) texts.push(w.currentNode);
  for (const t of texts) if (t.data.includes(ZWSP)) t.data = t.data.replace(/\u200B/g, '');
  const FMT = ['data-fs', 'data-ff'];
  for (const el of [...root.querySelectorAll('font, span')].reverse()) {
    el.removeAttribute('data-ph');
    for (const a of FMT) {
      if (el.getAttribute(a) === '0' && !el.parentElement?.closest(`[${a}]:not([${a}="0"])`)) el.removeAttribute(a);
    }
    const names = [...el.attributes].map(x => x.name);
    if (names.length && names.every(n => FMT.includes(n)) && !el.textContent && !el.querySelector('*')) { el.remove(); continue; }
    if (!names.length) el.replaceWith(...el.childNodes);
  }
}

export function parseYouTube(text) {
  const s = String(text || '').trim();
  const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/|\/video\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null;
}

function isEmptyBlock(el) {
  return el && el.nodeType === 1 && /^(P|DIV|H1|H2|H3|H4)$/.test(el.tagName) && !el.className && !el.textContent.trim() && !el.querySelector('img,figure,table,hr,span');
}

// Something with a position, for menus that open next to a point.
const rectAnchor = rect => ({ getBoundingClientRect: () => rect, contains: () => false });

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
    this.docPicker = $('#docPicker');
    this.note = null;
    this.range = null;
    this.selected = null;
    this.readOnly = false;
    this.mention = null;
    this.curCell = null;
    this.saveDebounced = debounce(() => this.save(), 700);
    this.recalcSoon = debounce(t => { if (t.isConnected) { this.commitFormulas(t); recalcTable(t, { skip: this.curCell }); } }, 250);
    this.mentionPop = h('div', { class: 'mention-pop', hidden: true, role: 'listbox' });
    this.scroll.append(this.mentionPop);
    if (!document.getElementById('nbIconCss')) document.head.append(h('style', { id: 'nbIconCss', text: iconCss() }));
    if (!document.getElementById('nbFormatCss')) document.head.append(h('style', { id: 'nbFormatCss', text: formatCss() }));
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* older browsers */ }
    this.buildToolbar();
    this.bind();
    this.painter = new FormatPainter(this);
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
    b.classList.toggle('is-empty', !b.textContent.trim() && !b.querySelector('img,figure,table,hr,ul,ol,span,.nb-callout'));
  }

  // ---------- Open / close ----------
  async open(id, { keepScroll = false } = {}) {
    if (this.note && this.note.id !== id) await this.leave();
    const note = await getNote(id);
    if (!note || note.deleted) { this.showEmpty(); return; }
    const scrollTop = this.scroll.scrollTop;
    this.note = note;
    this.remoteChanged = false;
    this.curCell = null;
    this.closeMention();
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
    this.cellEnterText = '';
    this.setSaveState('');
    this.scroll.scrollTop = keepScroll ? scrollTop : 0;
    this.updateToolbarState();
  }

  showEmpty() {
    this.painter?.reset();
    this.note = null;
    this.closeMention();
    this.wrap.hidden = true;
    this.empty.hidden = false;
  }

  // Save, and throw away a note that was created but left completely empty.
  async leave() {
    await this.flush();
    const n = this.note;
    if (!n) return;
    const cur = await getNote(n.id);
    if (cur && !cur.trashed && !cur.deleted && !cur.title && !(cur.text || '').trim() && !/<(img|figure|table|hr|span|div)\b/i.test(cur.html || '')) {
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
    root.querySelectorAll(BLOCK_FIGS).forEach(f => this.renderBlock(f));
    root.querySelectorAll('img.nb-img').forEach(img => {
      if (!img.getAttribute('src')) resolveImage(img).then(changed => { if (changed) this.queueSave(); });
    });
    root.querySelectorAll('a[href]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
    root.querySelectorAll('a.nb-notelink').forEach(a => this.renderNoteLink(a));
    root.querySelectorAll('hr').forEach(applyHrStyle);
    root.querySelectorAll('span.nb-icon').forEach(el => { el.contentEditable = 'false'; el.textContent = ''; });
    root.querySelectorAll('span.nb-reminder').forEach(el => { writeReminder(el, readReminder(el)); el.contentEditable = 'false'; });
    root.querySelectorAll('table').forEach(t => recalcTable(t, { skip: this.curCell }));
    renumberLists(root);
  }

  renderNoteLink(a) {
    const n = state.notes.get(a.getAttribute('data-note'));
    a.contentEditable = 'false';
    a.removeAttribute('href');
    a.removeAttribute('target');
    if (n && !n.deleted && noteHidden(n)) {
      a.textContent = '🔒 Locked note';
      a.classList.remove('nb-broken');
      a.title = 'This note is in a locked section';
    } else if (n && !n.deleted) {
      a.textContent = n.title || 'Untitled';
      a.classList.remove('nb-broken');
      a.title = 'Open this note';
    } else {
      a.classList.add('nb-broken');
      a.title = 'This note was deleted';
    }
  }

  renderBlock(fig) {
    fig.contentEditable = 'false';
    fig.classList.add('nb-block');
    try {
      if (fig.classList.contains('nb-ink')) fig.innerHTML = renderInkSVG(JSON.parse(fig.dataset.ink || '{}'), Number(this.body.dataset.inkScale) || 1);
      else if (fig.classList.contains('nb-flow')) fig.innerHTML = renderFlowSVG(JSON.parse(fig.dataset.flow || '{}'));
      else if (fig.classList.contains('nb-map')) fig.innerHTML = mapBlockHtml(fig);
      else if (fig.classList.contains('nb-file')) fig.innerHTML = fileBlockHtml(fig);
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
    c.querySelectorAll(BLOCK_FIGS).forEach(f => { f.innerHTML = ''; });
    c.querySelectorAll('img.nb-img').forEach(img => { img.removeAttribute('src'); img.classList.remove('nb-img-missing'); });
    c.querySelectorAll('td, th').forEach(cell => {
      const t = cell.textContent.trim();
      if (t.length > 1 && t.startsWith('=')) cell.setAttribute('data-formula', t.replace(/\s+/g, ' '));
    });
    c.querySelectorAll('table').forEach(t => recalcTable(t));
    c.querySelectorAll('.nb-selected, .nb-flash').forEach(el => el.classList.remove('nb-selected', 'nb-flash'));
    this.convertFontTokens(c);
    cleanFormatting(c);
    renumberLists(c);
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
        await updateNote(copy.id, { text: htmlToText(html), reminders: extractReminders(html) });
        toast('This note was changed on another device while you were editing. Your version was saved as a "(conflict copy)".', { timeout: 10000 });
      }
      await this.open(id, { keepScroll: true });
      return;
    }
    if ((html === (cur.html || '') || html === sanitizeHtml(cur.html || '')) && title === (cur.title || '')) { this.note = cur; this.setSaveState('saved'); return; }
    this.setSaveState('saving');
    const n = await updateNote(id, { html, title, text: htmlToText(html), reminders: extractReminders(html) });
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

  // Never put the cursor inside a reminder, note link, icon or block: move it just after.
  fixRange(r) {
    if (!r) return r;
    const n = r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer;
    const locked = n?.closest?.('[contenteditable="false"]');
    if (locked && locked !== this.body && this.body.contains(locked)) {
      const nr = document.createRange();
      nr.setStartAfter(locked);
      nr.collapse(true);
      return nr;
    }
    return r;
  }

  restoreRange() {
    this.range = this.fixRange(this.range);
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
    const last = this.body.lastElementChild;
    r.selectNodeContents(last && /^(P|H1|H2|H3|H4)$/.test(last.tagName) ? last : this.body);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
  }

  closestInBody(sel) {
    const live = window.getSelection();
    let n = live.rangeCount && this.body.contains(live.anchorNode) ? live.anchorNode : (this.range?.startContainer || live.anchorNode);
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

  topBlock() {
    let top = this.range?.startContainer;
    while (top && top.parentNode !== this.body) top = top.parentNode;
    return top && top !== this.body ? top : null;
  }

  // Put a block (table, drawing, video...) after the paragraph holding the cursor.
  insertBlock(el) {
    this.restoreRange();
    const top = this.topBlock();
    if (!top) this.body.append(el);
    else if (isEmptyBlock(top)) top.replaceWith(el);
    else top.after(el);
    if (!el.nextElementSibling || el.nextElementSibling.matches('figure, .nb-table-wrap, hr, .nb-callout')) el.after(h('p', null, h('br')));
    const r = document.createRange();
    r.setStart(el.nextElementSibling, 0);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
    this.markEmpty();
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
    const host = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    if (host && host !== this.body && host.childNodes.length === 1 && host.firstChild.nodeName === 'BR') {
      host.firstChild.remove(); // an empty line: fill it instead of starting a new one
      r.setStart(host, 0);
      r.collapse(true);
    }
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
    this.markEmpty();
    this.queueSave();
  }

  insertHtml(html) {
    this.restoreRange();
    document.execCommand('insertHTML', false, html);
    this.saveRange();
    this.hydrate();
    this.queueSave();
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
    this.trackCell();
  }

  // ---------- Toolbar ----------
  buildToolbar() {
    const sep = () => h('span', { class: 'tb-sep' });
    const items = [
      ['undo', 'Undo', () => { if (this.painter?.undo()) { this.queueSave(); this.updateToolbarState(); } else this.exec('undo'); }],
      ['redo', 'Redo', () => this.exec('redo')],
      sep(),
      'STYLE',
      'FONT',
      'SIZE',
      ['bold', 'Bold (Ctrl+B)', () => this.exec('bold'), 'bold'],
      ['italic', 'Italic (Ctrl+I)', () => this.exec('italic'), 'italic'],
      ['underline', 'Underline (Ctrl+U)', () => this.exec('underline'), 'underline'],
      ['strike', 'Strikethrough', () => this.exec('strikeThrough'), 'strikeThrough'],
      ['textColor', 'Text colour', b => this.colorMenu(b, 'fore')],
      ['highlighter', 'Highlight', b => this.colorMenu(b, 'back')],
      ['paint', 'Format painter: copy the format of the text at the cursor, then select other text to paste it. Tap twice to keep it on. (Ctrl+Alt+C / Ctrl+Alt+V)', b => this.painter.click(b)],
      sep(),
      ['SPLIT', 'list', 'Bullet list', () => this.bulletCommand(), 'insertUnorderedList', 'Bullet styles and colours', b => this.bulletsMenu(b)],
      ['SPLIT', 'listOl', 'Numbered list (carries on from the list before)', () => this.numberCommand(), 'insertOrderedList', 'Numbering options: restart, continue, format', b => this.numbersMenu(b)],
      ['checkSq', 'Checklist', () => this.toggleChecklist()],
      ['outdent', 'Decrease indent (Shift+Tab)', () => this.indent(-1)],
      ['indent', 'Increase indent (Tab)', () => this.indent(1)],
      ['link', 'Web link (Ctrl+K)', () => this.editLink()],
      ['noteLink', 'Link to another note (or type @)', () => this.mentionFromButton()],
      sep(),
      ['table', 'Insert table (with formulas)', () => this.insertTable(), null, 'Table'],
      ['image', 'Insert picture', () => this.pickImage(), null, 'Picture'],
      ['paperclip', 'Attach a document', () => this.pickDocs(), null, 'File'],
      ['pen', 'Handwriting', () => this.newInk(), null, 'Write'],
      ['flow', 'Flowchart', () => this.newFlow(), null, 'Flowchart'],
      ['video', 'YouTube video', () => this.addVideo(), null, 'Video'],
      ['mapPin', 'Google Maps location', () => this.addMap(), null, 'Map'],
      sep(),
      ['callout', 'Callout box', b => this.calloutMenu(b), null, 'Callout'],
      ['smile', 'Emoji and icons', b => this.emojiPicker(b)],
      ['alarm', 'Reminder (shows in the Calendar)', () => this.addReminder(), null, 'Reminder'],
      ['hr', 'Divider line', () => this.insertDivider()],
      sep(),
      ['sparkles', 'AI tools', b => this.aiMenu(b), null, 'AI']
    ];
    this.stateButtons = {};
    const wire = (b, run) => {
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => { if (!this.readOnly) run(b); });
    };
    for (const it of items) {
      if (it instanceof Node) { this.toolbar.append(it); continue; }
      if (it === 'FONT' || it === 'SIZE') {
        const font = it === 'FONT';
        const b = h('button', {
          class: `tb-btn tb-style ${font ? 'tb-font' : 'tb-size'}`, type: 'button',
          title: font ? 'Font' : 'Text size (Ctrl+Shift+> bigger, Ctrl+Shift+< smaller)', 'aria-label': font ? 'Font' : 'Text size'
        });
        const lab = h('span', { class: 'tb-style-label', text: font ? 'Default font' : '12' });
        if (font) this.fontLabel = lab; else this.sizeLabel = lab;
        b.append(lab);
        b.insertAdjacentHTML('beforeend', icon('chevDown', 16));
        wire(b, () => (font ? this.fontMenu(b) : this.sizeMenu(b)));
        this.toolbar.append(b);
        continue;
      }
      if (Array.isArray(it) && it[0] === 'SPLIT') {
        const [, ic, title, run, stateKey, moreTitle, more] = it;
        const wrap = h('span', { class: 'tb-split' });
        const b = h('button', { class: 'tb-btn', type: 'button', title, 'aria-label': title, html: icon(ic, 19) });
        const c = h('button', { class: 'tb-btn tb-caret', type: 'button', title: moreTitle, 'aria-label': moreTitle, html: icon('chevDown', 14) });
        wire(b, run);
        wire(c, () => more(c));
        this.stateButtons[stateKey] = b;
        wrap.append(b, c);
        this.toolbar.append(wrap);
        continue;
      }
      if (it === 'STYLE') {
        const b = h('button', { class: 'tb-btn tb-style', type: 'button', title: 'Text style: headings and normal text', 'aria-label': 'Text style' });
        this.styleLabel = h('span', { class: 'tb-style-label', text: 'Normal text' });
        b.append(this.styleLabel);
        b.insertAdjacentHTML('beforeend', icon('chevDown', 16));
        wire(b, () => this.styleMenu(b));
        this.toolbar.append(b);
        continue;
      }
      const [ic, title, run, stateKey, label] = it;
      const b = h('button', { class: `tb-btn${label ? ' labeled' : ''}`, type: 'button', title, 'aria-label': title });
      b.innerHTML = icon(ic, 19) + (label ? `<span>${label}</span>` : '');
      wire(b, run);
      if (stateKey) this.stateButtons[stateKey] = b;
      this.toolbar.append(b);
    }
  }

  updateToolbarState() {
    const inBody = this.body.contains(window.getSelection().anchorNode);
    for (const [cmd, b] of Object.entries(this.stateButtons)) {
      let on = false;
      try { on = document.queryCommandState(cmd); } catch { /* ignore */ }
      b.classList.toggle('active', on && inBody);
    }
    const tag = this.closestInBody('h1,h2,h3,h4,blockquote,pre')?.tagName || 'P';
    if (this.styleLabel) this.styleLabel.textContent = (STYLES.find(s => s[1] === tag) || STYLES[0])[0];
    const el = this.anchorEl();
    if (el && this.fontLabel) {
      const ff = el.closest('[data-ff]');
      const k = ff && this.body.contains(ff) ? ff.getAttribute('data-ff') : '0';
      this.fontLabel.textContent = (k !== '0' && fontByKey(k)?.[1]) || 'Default font';
      this.sizeLabel.textContent = fmtPt(parseFloat(getComputedStyle(el).fontSize) || 16);
    }
  }

  // Use the cursor as it is now when the note has focus (keyboard), else the last saved one (toolbar).
  useSelection() {
    const sel = window.getSelection();
    if (document.activeElement === this.body && sel.rangeCount && this.body.contains(sel.anchorNode)) this.saveRange();
    this.restoreRange();
  }

  // Turn the paragraph holding the cursor into a one-item list of its own
  // (the browser's command would merge it into lists right above or below).
  blockToList(tag) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    const startBlock = this.closestInBody('p, h1, h2, h3, h4, blockquote, div:not(.nb-callout):not(.nb-table-wrap):not(.nb-content)');
    if (!startBlock || startBlock.closest('li, td, th, pre') || startBlock === this.body) return null;
    if (!r.collapsed) {
      const endEl = r.endContainer.nodeType === 3 ? r.endContainer.parentElement : r.endContainer;
      if (!startBlock.contains(endEl)) return null;
    }
    let list = null;
    this.keepSelection(() => {
      const li = h('li');
      while (startBlock.firstChild) li.append(startBlock.firstChild);
      if (!li.childNodes.length) li.append(h('br'));
      list = h(tag, null, li);
      startBlock.replaceWith(list);
    });
    const live = window.getSelection();
    if (!live.rangeCount || !list.contains(live.anchorNode)) this.placeCaret(list.firstElementChild, true);
    return list;
  }

  anchorEl() {
    const live = window.getSelection();
    let n = live.rangeCount && this.body.contains(live.anchorNode) ? live.anchorNode : this.range?.startContainer;
    if (n && n.nodeType === 3) n = n.parentElement;
    return n && this.body.contains(n) ? n : null;
  }

  // ---------- Fonts and text sizes ----------
  fontMenu(btn) {
    const cur = this.anchorEl()?.closest('[data-ff]')?.getAttribute('data-ff') || '0';
    const items = [{ label: 'Default font', checked: cur === '0', onClick: () => this.applyFont('ff', '0') }, { sep: true }];
    for (const [k, name] of FONTS) items.push({ label: name, checked: cur === k, onClick: () => this.applyFont('ff', k) });
    items.push({ element: h('p', { class: 'menu-note', text: 'A device without a font shows the closest one it has.' }) });
    const m = menu(btn, items, { className: 'font-menu' });
    const labels = [...m.querySelectorAll('.menu-item .menu-label')];
    labels.forEach((el, i) => { if (i > 0) el.style.fontFamily = FONTS[i - 1][2]; });
  }

  sizeMenu(btn) {
    const el = this.anchorEl();
    const cur = el ? fmtPt(parseFloat(getComputedStyle(el).fontSize) || 16) : '';
    const items = [
      { label: 'Bigger', icon: 'plus', title: 'Ctrl+Shift+>', onClick: () => this.growFont(1) },
      { label: 'Smaller', icon: 'minus', title: 'Ctrl+Shift+<', onClick: () => this.growFont(-1) },
      { label: 'Default size', onClick: () => this.applyFont('fs', '0') },
      { sep: true }
    ];
    for (const s of FONT_SIZES) items.push({ label: String(s), checked: cur === String(s), onClick: () => this.applyFont('fs', String(s)) });
    menu(btn, items, { className: 'size-menu' });
  }

  growFont(dir) {
    const el = this.anchorEl();
    const pt = el ? (parseFloat(getComputedStyle(el).fontSize) || 16) * 0.75 : 12;
    const next = dir > 0 ? FONT_SIZES.find(s => s > pt + 0.01) : [...FONT_SIZES].reverse().find(s => s < pt - 0.01);
    if (next) this.applyFont('fs', String(next));
  }

  // kind: 'fs' (size in pt) or 'ff' (font key); value '0' goes back to the default.
  applyFont(kind, value) {
    if (this.readOnly) return;
    this.useSelection();
    const sel = window.getSelection();
    if (!sel.rangeCount || !this.body.contains(sel.anchorNode)) return;
    const r = sel.getRangeAt(0);
    if (r.collapsed) this.fontAtCaret(kind, value, r);
    else {
      // The browser's own command handles selections across paragraphs, lists and
      // tables (and can be undone); a marker font name is then turned into our attribute.
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontName', false, `nb${kind}-${value}`);
      this.convertFontTokens();
    }
    this.saveRange();
    this.queueSave();
    this.updateToolbarState();
  }

  // Nothing selected: the next typing uses the new font or size.
  fontAtCaret(kind, value, r) {
    const n = r.startContainer;
    const el = n.nodeType === 3 ? n.parentElement : n;
    const ph = el?.closest?.('font[data-ph]');
    if (ph && this.body.contains(ph) && !ph.textContent.replace(/\u200B/g, '')) { ph.setAttribute('data-' + kind, value); return; }
    this.body.querySelectorAll('font[data-ph]').forEach(f => { if (!f.textContent.replace(/\u200B/g, '')) f.remove(); });
    const t = document.createTextNode(ZWSP);
    const f = h('font', { 'data-ph': '1' }, t);
    f.setAttribute('data-' + kind, value);
    r.insertNode(f);
    const nr = document.createRange();
    nr.setStart(t, 1);
    nr.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(nr);
  }

  convertFontTokens(root = this.body) {
    const apply = (el, tok) => {
      const m = /^nb(fs|ff)-(.+)$/.exec(tok);
      if (!m) return;
      el.querySelectorAll(`[data-${m[1]}]`).forEach(x => x.removeAttribute('data-' + m[1]));
      el.setAttribute('data-' + m[1], m[2]);
    };
    for (const f of root.querySelectorAll('font[face]')) {
      const tok = f.getAttribute('face').replace(/['"]/g, '').trim();
      if (!tok.startsWith('nbf')) continue;
      f.removeAttribute('face');
      apply(f, tok);
    }
    for (const el of root.querySelectorAll('[style*="nbf"]')) {
      const tok = el.style.fontFamily.replace(/['"]/g, '').trim();
      if (!tok.startsWith('nbf')) continue;
      el.style.removeProperty('font-family');
      if (!el.getAttribute('style')) el.removeAttribute('style');
      apply(el, tok);
    }
  }

  // Once something is typed into a font placeholder, drop its invisible character.
  settlePlaceholders() {
    for (const f of this.body.querySelectorAll('font[data-ph]')) {
      if (!f.textContent.replace(/\u200B/g, '')) continue;
      f.removeAttribute('data-ph');
      const w = document.createTreeWalker(f, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (w.nextNode()) texts.push(w.currentNode);
      for (const t of texts) { let i; while ((i = t.data.indexOf(ZWSP)) >= 0) t.deleteData(i, 1); }
    }
  }

  // ---------- Bullets and numbering ----------
  newListAfter(cmd, had) {
    this.listCommand(cmd);
    const list = this.closestInBody(cmd === 'insertOrderedList' ? 'ol' : 'ul');
    return list && !had.has(list) ? list : null;
  }

  bulletCommand() {
    const had = new Set(this.body.querySelectorAll('ul'));
    const ul = this.newListAfter('insertUnorderedList', had);
    if (ul && !ul.classList.contains('nb-check')) {
      const { style, color } = lastBullet();
      if (style && style !== 'disc') ul.setAttribute('data-bullet', style);
      if (color) ul.setAttribute('data-bcolor', color);
    }
    this.afterListChange();
  }

  numberCommand() {
    const had = new Set(this.body.querySelectorAll('ol'));
    const ol = this.newListAfter('insertOrderedList', had);
    if (ol && !ol.hasAttribute('data-start')) ol.setAttribute('data-cont', '1');
    this.afterListChange();
  }

  afterListChange() {
    renumberLists(this.body);
    this.saveRange();
    this.queueSave();
    this.updateToolbarState();
  }

  swatchRow(cur, onPick) {
    const row = h('div', { class: 'menu-swatches' });
    for (const [k, name, color] of LIST_COLORS) {
      const b = h('button', {
        type: 'button', class: `menu-swatch${(cur || '') === k ? ' on' : ''}${k ? '' : ' auto'}`, title: name, 'aria-label': name,
        style: k ? { background: color } : null,
        onclick: e => { e.stopPropagation(); closeMenu(); onPick(k); }
      });
      b.addEventListener('pointerdown', e => e.preventDefault());
      row.append(b);
    }
    return row;
  }

  bulletsMenu(btn) {
    const list = this.closestInBody('ul, ol');
    const ul = list && list.tagName === 'UL' && !list.classList.contains('nb-check') ? list : null;
    const curStyle = ul ? (ul.getAttribute('data-bullet') || 'disc') : '';
    const curColor = ul ? (ul.getAttribute('data-bcolor') || '') : '';
    const col = LIST_COLORS.find(c => c[0] === curColor)?.[2] || '';
    const grid = h('div', { class: 'bullet-grid' });
    for (const [k, name, sym] of BULLETS) {
      const b = h('button', {
        type: 'button', class: `bullet-opt${curStyle === k ? ' on' : ''}`, title: name, 'aria-label': name, text: sym,
        style: col ? { color: col } : null,
        onclick: e => { e.stopPropagation(); closeMenu(); this.applyBullet({ style: k }); }
      });
      b.addEventListener('pointerdown', e => e.preventDefault());
      grid.append(b);
    }
    menu(btn, [
      { heading: 'Bullet style' }, { element: grid },
      { heading: 'Bullet colour' }, { element: this.swatchRow(curColor, k => this.applyBullet({ color: k })) }
    ], { className: 'list-menu' });
  }

  applyBullet({ style, color }) {
    if (this.readOnly) return;
    this.useSelection();
    let list = this.closestInBody('ul, ol');
    if (list && list.classList.contains('nb-check')) {
      list.classList.remove('nb-check');
      list.querySelectorAll(':scope > li').forEach(li => li.removeAttribute('data-checked'));
    } else if (!list) {
      list = this.blockToList('ul');
      if (!list) { this.listCommand('insertUnorderedList'); list = this.closestInBody('ul'); }
    } else if (list.tagName === 'OL') {
      this.listCommand('insertUnorderedList');
      list = this.closestInBody('ul');
    }
    if (!list || list.tagName !== 'UL') return;
    const last = lastBullet();
    if (style !== undefined) {
      if (style === 'disc') list.removeAttribute('data-bullet'); else list.setAttribute('data-bullet', style);
      last.style = style;
      if (last.color === undefined) last.color = list.getAttribute('data-bcolor') || '';
    }
    if (color !== undefined) {
      if (color) list.setAttribute('data-bcolor', color); else list.removeAttribute('data-bcolor');
      last.color = color;
      if (last.style === undefined) last.style = list.getAttribute('data-bullet') || 'disc';
    }
    try { localStorage.setItem('nb-bullet', JSON.stringify(last)); } catch { /* private mode */ }
    this.afterListChange();
  }

  numbersMenu(btn) {
    const li = this.closestInBody('li');
    const ol = li && li.parentElement.tagName === 'OL' ? li.parentElement : null;
    const cont = !!ol && ol.hasAttribute('data-cont') && !ol.hasAttribute('data-start');
    const fmt = ol ? (ol.getAttribute('data-num') || 'decimal') : '';
    const mid = !!ol && !!li.previousElementSibling;
    const items = [
      { label: 'Continue numbering', checked: cont, disabled: !ol, title: 'Carry on from the numbered list before this one', onClick: () => this.setNumbering('continue') },
      { label: mid ? 'Restart at 1 from this item' : 'Restart at 1', checked: !!ol && !cont && !ol.hasAttribute('data-start') && !mid, disabled: !ol, onClick: () => this.setNumbering('restart') },
      { label: 'Set numbering value…', checked: !!ol && ol.hasAttribute('data-start') && !mid, disabled: !ol, onClick: () => this.setNumbering('value') },
      { heading: 'Number format' }
    ];
    for (const [k, label] of NUM_FORMATS) items.push({ label, checked: fmt === k, onClick: () => this.setNumFormat(k) });
    items.push({ heading: 'Number colour' }, { element: this.swatchRow(ol?.getAttribute('data-bcolor') || '', k => this.setNumColor(k)) });
    menu(btn, items, { className: 'list-menu' });
  }

  // Keep the cursor where it was while list items are moved around.
  keepSelection(fn) {
    const sel = window.getSelection();
    const saved = sel.rangeCount ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null;
    const res = fn();
    if (saved && saved[0]?.isConnected && saved[2]?.isConnected) {
      try { sel.setBaseAndExtent(saved[0], saved[1], saved[2], saved[3]); } catch { /* ignore */ }
    }
    return res;
  }

  async setNumbering(mode) {
    if (this.readOnly) return;
    this.useSelection();
    const li = this.closestInBody('li');
    if (!li || li.parentElement.tagName !== 'OL') return;
    let n = 1;
    if (mode === 'value') {
      const cur = li.parentElement.getAttribute('start') || '1';
      const v = await promptText({ title: 'Set numbering value', label: 'Start numbering at', value: li.previousElementSibling ? String(Number(cur) + [...li.parentElement.children].indexOf(li)) : cur, okLabel: 'Set' });
      if (v == null) return;
      n = parseInt(v, 10);
      if (!(n >= 1 && n <= 9999)) { toast('Please enter a whole number from 1 to 9999.'); return; }
      this.restoreRange();
    }
    this.keepSelection(() => {
      let ol = li.parentElement;
      if (mode !== 'continue' && li.previousElementSibling) ol = splitListAt(li);
      ol.removeAttribute('data-start');
      ol.removeAttribute('data-cont');
      if (mode === 'continue') {
        ol.setAttribute('data-cont', '1');
        const prev = ol.previousElementSibling;
        if (prev && prev.tagName === 'OL' && (prev.getAttribute('data-num') || '') === (ol.getAttribute('data-num') || '')) {
          prev.append(...ol.children);
          ol.remove();
        }
      } else if (mode === 'value' && n > 1) ol.setAttribute('data-start', String(n));
    });
    this.afterListChange();
  }

  setNumFormat(fmt) {
    if (this.readOnly) return;
    this.useSelection();
    let ol = this.closestInBody('li')?.parentElement;
    if (!ol || ol.tagName !== 'OL') {
      ol = this.closestInBody('li') ? null : this.blockToList('ol');
      if (!ol) {
        const had = new Set(this.body.querySelectorAll('ol'));
        ol = this.newListAfter('insertOrderedList', had);
        ol = ol || this.closestInBody('ol');
      }
      if (ol) ol.setAttribute('data-cont', '1');
    }
    if (!ol) return;
    if (fmt === 'decimal') ol.removeAttribute('data-num'); else ol.setAttribute('data-num', fmt);
    this.afterListChange();
  }

  setNumColor(k) {
    if (this.readOnly) return;
    this.useSelection();
    const ol = this.closestInBody('ol');
    if (!ol) return;
    if (k) ol.setAttribute('data-bcolor', k); else ol.removeAttribute('data-bcolor');
    this.afterListChange();
  }

  // ---------- Indents ----------
  // Items or paragraphs touched by the selection (the first one is the one holding the cursor).
  touched(r, selector, skipInside) {
    const first = (r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer)?.closest?.(selector);
    const found = [];
    if (first && this.body.contains(first) && !(skipInside && first.closest(skipInside))) found.push(first);
    if (!r.collapsed) {
      const endEl = r.endContainer.nodeType === 3 ? r.endContainer.parentElement : r.endContainer;
      for (const el of this.body.querySelectorAll(selector)) {
        if (found.includes(el) || (skipInside && el.closest(skipInside))) continue;
        if (r.comparePoint(el, 0) !== 0) continue;
        if (r.endOffset === 0 && el.contains(endEl) && el !== first) continue; // selection ends right at its start
        found.push(el);
      }
    }
    return found;
  }

  indent(dir) {
    if (this.readOnly) return;
    this.useSelection();
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    if (!this.body.contains(r.commonAncestorContainer)) return;
    let changed = false;
    const lis = this.touched(r, 'li').filter((li, _, all) => !all.some(o => o !== li && o.contains(li)));
    this.keepSelection(() => {
      if (lis.length) {
        for (const li of lis) if (li.isConnected && indentListItem(li, dir)) changed = true;
      } else {
        const blocks = this.touched(r, INDENT_BLOCKS, 'li');
        for (const b of blocks) if (changeIndent(b, dir)) changed = true;
      }
    });
    if (changed) this.afterListChange();
  }

  // Is the cursor at the very start of this block?
  atStartOf(block) {
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return false;
    const r = document.createRange();
    r.setStart(block, 0);
    try { r.setEnd(sel.anchorNode, sel.anchorOffset); } catch { return false; }
    return !r.toString().replace(/\u200B/g, '').length && !r.cloneContents().querySelector?.('img, figure, .nb-icon, .nb-reminder, a.nb-notelink');
  }

  // Lines (paragraphs and headings) touched by the current selection.
  selectedLines() {
    const r = this.range;
    if (!r || !this.body.contains(r.commonAncestorContainer)) return [];
    return [...this.body.querySelectorAll('p,h1,h2,h3,h4')].filter(el => {
      if (el.closest('figure') || el.parentElement.closest('p,h1,h2,h3,h4')) return false;
      try { return r.intersectsNode(el); } catch { return false; }
    });
  }

  // A size set with the size button would keep a line looking like a heading
  // (or stop a heading looking like one), so changing the style clears it.
  clearSizes(block) {
    let changed = false;
    for (const el of block.querySelectorAll('[data-fs]')) {
      el.removeAttribute('data-fs');
      changed = true;
      if ((el.tagName === 'SPAN' || el.tagName === 'FONT') && !el.attributes.length) el.replaceWith(...el.childNodes);
    }
    if (block.style?.fontSize) { block.style.fontSize = ''; changed = true; }
    if (changed) block.normalize();
    return changed;
  }

  setBlockStyle(tag) {
    if (this.readOnly) return;
    this.restoreRange();
    const cur = this.closestInBody('h1,h2,h3,h4,blockquote,pre')?.tagName || 'P';
    const target = cur === tag && tag !== 'P' ? 'P' : tag;
    const lineStyle = ['P', 'H1', 'H2', 'H3', 'H4'].includes(target);
    const lines = lineStyle ? this.selectedLines() : [];
    const sel = window.getSelection();

    // Several lines selected: change each line on its own, so they are not
    // joined together into one line.
    if (lines.length > 1) {
      const done = [];
      for (const line of lines) {
        const ind = line.getAttribute('data-indent');
        const changes = line.tagName !== target;
        const r = document.createRange();
        r.selectNodeContents(line);
        sel.removeAllRanges();
        sel.addRange(r);
        this.range = r.cloneRange();
        document.execCommand('formatBlock', false, `<${target.toLowerCase()}>`);
        const now = this.closestInBody(INDENT_BLOCKS);
        if (now) {
          if (ind && !now.closest('li') && !now.hasAttribute('data-indent')) now.setAttribute('data-indent', ind);
          if (changes) this.clearSizes(now);
          done.push(now);
        }
      }
      if (done.length) {
        const r = document.createRange();
        r.setStart(done[0], 0);
        r.setEnd(done[done.length - 1], done[done.length - 1].childNodes.length);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      this.normalize();
      this.saveRange();
      this.queueSave();
      this.updateToolbarState();
      return;
    }

    const ind = this.closestInBody(INDENT_BLOCKS)?.getAttribute('data-indent');
    this.exec('formatBlock', `<${target.toLowerCase()}>`);
    const now = this.closestInBody(INDENT_BLOCKS);
    if (now && ind && !now.closest('li') && !now.hasAttribute('data-indent')) { now.setAttribute('data-indent', ind); this.queueSave(); }
    // Only when the style really changes, so sizes in an ordinary paragraph stay put.
    if (lineStyle && now && cur !== target && this.clearSizes(now)) { this.queueSave(); this.updateToolbarState(); }
  }

  styleMenu(btn) {
    const cur = this.closestInBody('h1,h2,h3,h4,blockquote,pre')?.tagName || 'P';
    const keys = { P: 'Ctrl+Alt+0', H1: 'Ctrl+Alt+1', H2: 'Ctrl+Alt+2', H3: 'Ctrl+Alt+3', H4: 'Ctrl+Alt+4' };
    const m = menu(btn, STYLES.map(([label, tag]) => ({
      label, checked: cur === tag, title: keys[tag] || '',
      onClick: () => this.setBlockStyle(tag)
    })), { className: 'style-menu' });
    [...m.querySelectorAll('.menu-item')].forEach((el, i) => el.classList.add('sm-' + STYLES[i][1].toLowerCase()));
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
    const callout = this.closestInBody('.nb-callout');
    const parent = callout || this.body;
    while (block && block.parentNode !== parent) block = block.parentNode;
    const li = h('li', { 'data-checked': 'false' });
    const list = h('ul', { class: 'nb-check' }, li);
    if (!block || block === parent) {
      parent.append(list);
    } else if (block.nodeType === 3) {
      block.replaceWith(list);
      li.append(block);
    } else if (/^(P|DIV|H1|H2|H3|H4|BLOCKQUOTE|PRE)$/.test(block.tagName) && !block.className) {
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
    const a = this.closestInBody('a[href]');
    const url = await promptText({ title: a ? 'Edit link' : 'Add link', label: 'Web address', value: a ? a.getAttribute('href') : 'https://', okLabel: 'Save', hint: 'Leave empty to remove the link. To link to another note, type @ in the note instead.' });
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

  // ---------- Tables and formulas ----------
  async insertTable() {
    this.saveRange();
    const rows = h('input', { class: 'input', type: 'number', min: '1', max: '50', value: '3' });
    const cols = h('input', { class: 'input', type: 'number', min: '1', max: '12', value: '3' });
    const head = h('input', { type: 'checkbox', checked: true });
    const ok = await modal({
      title: 'Insert table',
      body: h('div', null,
        h('div', { class: 'grid2' },
          h('label', { class: 'field' }, h('span', { text: 'Rows' }), rows),
          h('label', { class: 'field' }, h('span', { text: 'Columns' }), cols),
          h('label', { class: 'check-row span2' }, head, h('span', { text: 'First row is a header' }))),
        h('p', { class: 'hint', text: 'Tables can calculate like Excel: type =SUM(B2:B4) or =A2*B2 in a cell. Columns are A, B, C… and rows are 1, 2, 3…' })),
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

  // Formula cells show their formula while you are in them, and the result otherwise.
  trackCell() {
    const cell = this.readOnly ? null : this.closestInBody('td,th');
    if (cell === this.curCell) return;
    const prev = this.curCell;
    this.curCell = cell;
    if (prev && prev.isConnected) this.leaveCell(prev);
    if (cell) this.enterCell(cell);
  }

  enterCell(cell) {
    const f = cell.getAttribute('data-formula');
    if (f && cell.textContent !== f) {
      cell.textContent = f;
      this.placeCaret(cell, true);
    }
    this.cellEnterText = cell.textContent;
  }

  leaveCell(cell) {
    const text = cell.textContent.trim();
    const had = cell.getAttribute('data-formula');
    let changed = false;
    if (text.startsWith('=') && text.length > 1) {
      const f = text.replace(/\s+/g, ' ');
      if (f !== had) { cell.setAttribute('data-formula', f); changed = true; }
    } else if (had && text !== (this.cellEnterText || '').trim()) {
      cell.removeAttribute('data-formula');
      cell.classList.remove('nb-ferr');
      changed = true;
    }
    const table = cell.closest('table');
    if (table) { this.commitFormulas(table); recalcTable(table, { skip: this.curCell }); }
    if (changed || had) this.queueSave();
  }

  // Any cell (other than the one being edited) whose text starts with "=" is a formula.
  commitFormulas(table) {
    let changed = false;
    for (const cell of table.querySelectorAll('td, th')) {
      if (cell === this.curCell) continue;
      const t = cell.textContent.trim();
      if (t.length > 1 && t.startsWith('=') && cell.getAttribute('data-formula') !== t) { cell.setAttribute('data-formula', t.replace(/\s+/g, ' ')); changed = true; }
    }
    if (changed) this.queueSave();
    return changed;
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
          for (const a of c.attributes) n.setAttribute(a.name, a.value);
          while (c.firstChild) n.append(c.firstChild);
          c.replaceWith(n);
        }
        focus = first.cells[0];
        break;
      }
      case 'sum': {
        const f = sumFormulaFor(cell);
        if (!f) { toast('There are no numbers above or to the left of this cell to add up.'); return; }
        cell.setAttribute('data-formula', f);
        recalcTable(table);
        this.cellEnterText = cell.textContent;
        this.placeCaret(cell, true);
        this.queueSave();
        this.positionTableBar();
        toast(`Added ${f} – click into the cell to see or change the formula.`);
        return;
      }
      case 'help': {
        modal({
          title: 'Table formulas',
          body: h('div', null,
            h('p', { text: 'Type = in a cell to start a formula, then press Tab or click another cell to see the result. Columns are A, B, C… and rows are 1, 2, 3… (the header row is row 1).' }),
            h('table', { class: 'help-table' }, ...FORMULA_HELP.map(([f, d]) => h('tr', null, h('td', null, h('code', { text: f })), h('td', { text: d }))))),
          actions: [{ label: 'Got it', primary: true, value: true }]
        });
        return;
      }
      case 'delTable': {
        const wrap = table.closest('.nb-table-wrap') || table;
        const next = wrap.nextElementSibling;
        wrap.remove();
        this.tableBar.hidden = true;
        this.curCell = null;
        if (next) this.placeCaret(next);
        this.queueSave();
        return;
      }
    }
    recalcTable(table, { skip: this.curCell });
    if (focus) this.placeCaret(focus);
    this.queueSave();
    this.positionTableBar();
  }

  // The table tools appear as a strip under the toolbar while you are in a table.
  positionTableBar() {
    const cell = this.readOnly ? null : this.closestInBody('td,th');
    const bar = this.tableBar;
    if (!cell) {
      if (!bar.hidden) { const hgt = bar.offsetHeight; bar.hidden = true; this.scroll.scrollTop -= hgt; }
      return;
    }
    this.cellInfo.textContent = cellAddress(cell);
    this.cellInfo.title = cell.getAttribute('data-formula') || 'This cell';
    if (bar.hidden) { bar.hidden = false; this.scroll.scrollTop += bar.offsetHeight; }
  }

  buildTableBar() {
    this.cellInfo = h('span', { class: 'cell-info' });
    this.tableBar.append(this.cellInfo);
    const acts = [['sum', 'Σ Sum'], ['help', 'fx Formulas'], ['rowAbove', '+ Row above'], ['rowBelow', '+ Row below'], ['colLeft', '+ Column left'], ['colRight', '+ Column right'], ['delRow', '− Row'], ['delCol', '− Column'], ['header', 'Header row'], ['delTable', 'Delete table']];
    for (const [a, label] of acts) {
      const b = h('button', { class: `fb-btn ${a === 'delTable' ? 'danger' : ''} ${a === 'sum' || a === 'help' ? 'accent' : ''}`, type: 'button', text: label });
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

  // ---------- Document attachments ----------
  pickDocs() {
    this.saveRange();
    this.docPicker.value = '';
    this.docPicker.click();
  }

  async insertFiles(files) {
    if (!this.note) return;
    let added = 0;
    for (const f of files) {
      if (f.size > MAX_FILE) { toast(`${f.name} is too big to attach (the limit is 300 MB).`, { type: 'error' }); continue; }
      const { id } = await addLocalImage(f, this.note.id, f.name || 'file', 'file');
      const fig = h('figure', { class: 'nb-block nb-file', 'data-local': id, 'data-name': f.name || 'file', 'data-size': String(f.size), 'data-mime': f.type || '' });
      this.renderBlock(fig);
      this.insertBlock(fig);
      added++;
    }
    if (!added) return;
    await this.save();
    requestSync(1500);
    toast(added > 1 ? `${added} files attached. They upload to your Google Drive when you sync.` : 'File attached. It uploads to your Google Drive when you sync.');
  }

  async fileAction(fig, act) {
    const name = fig.getAttribute('data-name') || 'file';
    if (act === 'drive') {
      const id = fig.getAttribute('data-file');
      if (id) window.open(driveFileUrl(id), '_blank', 'noopener');
      return;
    }
    const kind = fileKind(fig.getAttribute('data-mime') || '', name);
    if (act === 'open' && canPreview(kind)) return this.viewFile(fig, kind, name);
    try {
      const blob = await fileBlob(fig);
      download(name, blob);
    } catch (e) { toast(e.message, { type: 'error' }); }
  }

  async viewFile(fig, kind, name) {
    const ov = overlay('file-viewer');
    const stage = h('div', { class: 'viewer-stage file-stage' }, h('p', { class: 'hint', text: 'Loading…' }));
    let url = null;
    const close = () => { ov.closeOverlay(); if (url) setTimeout(() => URL.revokeObjectURL(url), 1000); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    let blob = null;
    ov.append(
      h('div', { class: 'ov-head' },
        h('span', { class: 'ov-title', text: name }),
        h('div', { class: 'btn-row tight' },
          h('button', { class: 'btn sm', type: 'button', html: icon('download', 16) + ' Download', onclick: () => blob && download(name, blob) }),
          h('button', { class: 'icon-btn', title: 'Close', html: icon('x'), onclick: close }))),
      stage);
    try {
      blob = await fileBlob(fig);
      const mime = fig.getAttribute('data-mime') || blob.type;
      url = URL.createObjectURL(kind === 'pdf' ? new Blob([blob], { type: 'application/pdf' }) : blob);
      stage.innerHTML = '';
      if (kind === 'pdf') stage.append(h('iframe', { src: url, title: name, class: 'pdf-frame' }));
      else if (kind === 'image') stage.append(h('img', { src: url, alt: name }));
      else if (kind === 'audio') stage.append(h('audio', { src: url, controls: true }));
      else if (kind === 'video') stage.append(h('video', { src: url, controls: true, playsinline: true, class: 'file-video', type: mime }));
      else stage.append(h('pre', { class: 'file-text', text: (await blob.slice(0, 1024 * 1024).text()) }));
    } catch (e) {
      stage.innerHTML = '';
      stage.append(h('p', { class: 'dlg-msg', text: e.message }));
    }
  }

  // ---------- Handwriting / flowchart / video / map blocks ----------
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

  async addMap(fig = null) {
    this.saveRange();
    const input = h('input', { class: 'input', type: 'text', placeholder: 'e.g. Sydney Opera House, or paste a Google Maps link', autocomplete: 'off' });
    input.value = fig ? (fig.getAttribute('data-map-url') || fig.getAttribute('data-map-q') || '') : '';
    const zoom = h('select', { class: 'input' },
      h('option', { value: '17', text: 'Street' }), h('option', { value: '15', text: 'Neighbourhood' }),
      h('option', { value: '12', text: 'City' }), h('option', { value: '9', text: 'Region' }), h('option', { value: '5', text: 'Country' }));
    zoom.value = fig?.getAttribute('data-map-z') || '15';
    const status = h('p', { class: 'hint' });
    const preview = h('div', { class: 'map-preview' });
    const locBtn = h('button', { class: 'btn sm', type: 'button', html: icon('locate', 16) + ' Use my location' });
    const update = debounce(() => {
      const m = parseMapInput(input.value);
      preview.innerHTML = '';
      if (!m) { status.textContent = input.value.trim() ? 'Type a place name or address, or paste a Google Maps link.' : ''; return; }
      if (m.short) { status.textContent = 'Short Google Maps links can\'t show a preview. The note will show a link that opens it. For a map preview, type the place name instead.'; return; }
      status.textContent = '';
      preview.append(h('iframe', { src: mapEmbedUrl(m.q, zoom.value), title: 'Map preview', loading: 'lazy', referrerpolicy: 'no-referrer-when-downgrade' }));
    }, 500);
    locBtn.onclick = () => {
      if (!navigator.geolocation) { status.textContent = 'This device cannot share its location.'; return; }
      status.textContent = 'Finding your location…';
      navigator.geolocation.getCurrentPosition(
        p => { input.value = `${p.coords.latitude.toFixed(6)},${p.coords.longitude.toFixed(6)}`; zoom.value = '17'; update(); },
        () => { status.textContent = 'Could not get your location. Check that location access is allowed for this app.'; },
        { enableHighAccuracy: true, timeout: 15000 });
    };
    input.addEventListener('input', update);
    zoom.addEventListener('change', update);
    if (input.value) update();
    const res = await modal({
      title: fig ? 'Edit map' : 'Add a Google Maps location', wide: true,
      body: h('div', null,
        h('div', { class: 'field' }, h('label', { text: 'Place, address or Google Maps link' }), input),
        h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', { text: 'Zoom' }), zoom), h('div', { class: 'field end' }, locBtn)),
        status, preview),
      actions: [{ label: 'Cancel', value: null }, {
        label: fig ? 'Save' : 'Insert map', primary: true,
        validate: () => { const ok = !!parseMapInput(input.value); if (!ok) status.textContent = 'Type a place name or address, or paste a Google Maps link.'; return ok; },
        value: () => parseMapInput(input.value)
      }],
      onOpen: () => setTimeout(() => input.focus(), 30)
    });
    if (!res) return;
    const target = fig || h('figure', { class: 'nb-block nb-map' });
    target.setAttribute('data-map-q', res.q || '');
    target.setAttribute('data-map-z', zoom.value);
    if (res.url) target.setAttribute('data-map-url', res.url); else target.removeAttribute('data-map-url');
    this.renderBlock(target);
    if (fig) { this.queueSave(); this.deselect(); } else this.insertBlock(target);
  }

  // ---------- Callouts ----------
  calloutMenu(btn) {
    this.saveRange();
    const cur = this.closestInBody('.nb-callout');
    const items = CALLOUTS.map(c => ({ label: `${c.emoji}  ${c.label}`, swatch: TONE_COLORS[c.tone], onClick: () => this.insertCallout(c) }));
    if (cur) items.push({ sep: true }, { label: 'Remove callout box', icon: 'x', onClick: () => this.unwrapCallout(cur) });
    menu(btn, items);
  }

  insertCallout(preset) {
    this.restoreRange();
    const cur = this.closestInBody('.nb-callout');
    if (cur) { cur.setAttribute('data-tone', preset.tone); cur.setAttribute('data-emoji', preset.emoji); this.queueSave(); return; }
    const box = h('div', { class: 'nb-callout', 'data-tone': preset.tone, 'data-emoji': preset.emoji });
    const top = this.topBlock();
    if (top && top.nodeType === 1 && /^(P|H1|H2|H3|H4|BLOCKQUOTE|UL|OL)$/.test(top.tagName) && top.textContent.trim()) {
      top.replaceWith(box);
      box.append(top);
      this.placeCaret(box.lastElementChild, true);
    } else {
      const p = h('p', null, h('br'));
      box.append(p);
      if (!top) this.body.append(box);
      else if (isEmptyBlock(top)) top.replaceWith(box);
      else top.after(box);
      if (!box.nextElementSibling) box.after(h('p', null, h('br')));
      this.placeCaret(p);
    }
    this.markEmpty();
    this.queueSave();
  }

  unwrapCallout(box) {
    box.replaceWith(...box.childNodes);
    this.queueSave();
  }

  calloutOptions(box) {
    const r = box.getBoundingClientRect();
    const anchor = rectAnchor(new DOMRect(r.left + 6, r.top + 6, 30, 30));
    menu(anchor, [
      { heading: 'Callout' },
      { label: 'Change emoji…', icon: 'smile', onClick: () => openEmojiPicker(anchor, ({ type, value }) => { if (type === 'emoji') { box.setAttribute('data-emoji', value); this.queueSave(); } }, { iconsTab: false, title: 'Callout emoji' }) },
      ...CALLOUTS.map(c => ({ label: c.label, swatch: TONE_COLORS[c.tone], checked: box.getAttribute('data-tone') === c.tone, onClick: () => { box.setAttribute('data-tone', c.tone); this.queueSave(); } })),
      { sep: true },
      { label: 'Remove callout box (keep text)', icon: 'x', onClick: () => this.unwrapCallout(box) },
      { label: 'Delete callout', icon: 'trash', danger: true, onClick: () => { box.remove(); this.queueSave(); } }
    ]);
  }

  // ---------- Emoji and icons ----------
  emojiPicker(btn) {
    this.saveRange();
    openEmojiPicker(btn, ({ type, value }) => {
      if (type === 'emoji') { this.restoreRange(); document.execCommand('insertText', false, value); this.saveRange(); this.queueSave(); }
      else this.insertInline(h('span', { class: 'nb-icon', 'data-icon': value, contenteditable: 'false' }));
    });
  }

  // ---------- Dividers ----------
  insertDivider() {
    this.saveRange();
    let last = {};
    try { last = JSON.parse(localStorage.getItem('nb-hr') || '{}'); } catch { /* ignore */ }
    const hr = h('hr', { class: 'nb-hr', 'data-hr-style': last.style || 'solid', 'data-hr-width': String(last.width || 2) });
    if (last.color) hr.setAttribute('data-hr-color', last.color);
    applyHrStyle(hr);
    this.insertBlock(hr);
    this.select(hr);
  }

  setHr(hr, attr, value) {
    if (value) hr.setAttribute(attr, value); else hr.removeAttribute(attr);
    applyHrStyle(hr);
    localStorage.setItem('nb-hr', JSON.stringify({
      style: hr.getAttribute('data-hr-style') || 'solid', width: Number(hr.getAttribute('data-hr-width')) || 1, color: hr.getAttribute('data-hr-color') || ''
    }));
    this.queueSave();
    this.select(hr);
  }

  // ---------- Reminders ----------
  async addReminder({ date = null, existing = null, el = null } = {}) {
    this.saveRange();
    const now = new Date();
    const next = new Date(now.getTime() + 3600000);
    next.setMinutes(0, 0, 0);
    const r0 = existing || { id: uid('r'), title: '', at: toAt(date || ymd(next), hm(next), false), allDay: false, repeat: 'none', done: false };
    const d0 = parseAt(r0.at);
    const sel = this.range && !this.range.collapsed ? this.range.toString().trim().slice(0, 120) : '';
    const title = h('input', { class: 'input', type: 'text', placeholder: 'What to be reminded about', autocomplete: 'off' });
    title.value = r0.title || sel || '';
    const dateIn = h('input', { class: 'input', type: 'date', value: ymd(d0) });
    const timeIn = h('input', { class: 'input', type: 'time', value: hm(d0) });
    const allDay = h('input', { type: 'checkbox', checked: !!r0.allDay });
    const repeat = h('select', { class: 'input' }, ...Object.entries(REPEATS).map(([v, t]) => h('option', { value: v, text: t })));
    repeat.value = r0.repeat || 'none';
    allDay.onchange = () => { timeIn.disabled = allDay.checked; };
    timeIn.disabled = allDay.checked;
    const perm = h('div', { class: 'perm-row' });
    const drawPerm = () => {
      perm.innerHTML = '';
      if (!('Notification' in window)) return;
      if (Notification.permission === 'default') {
        perm.append(h('button', {
          class: 'btn sm', type: 'button', html: icon('bell', 16) + ' Allow alerts on this device',
          onclick: () => Notification.requestPermission().then(drawPerm)
        }));
      } else if (Notification.permission === 'denied') {
        perm.append(h('p', { class: 'hint', text: 'Alerts are blocked for this app in your browser settings, so reminders will show inside the app only.' }));
      }
    };
    drawPerm();
    const res = await modal({
      title: existing ? 'Edit reminder' : 'Add a reminder',
      body: h('div', null,
        h('div', { class: 'field' }, h('label', { text: 'Reminder' }), title),
        h('div', { class: 'grid2' },
          h('label', { class: 'field' }, h('span', { text: 'Date' }), dateIn),
          h('label', { class: 'field' }, h('span', { text: 'Time' }), timeIn),
          h('label', { class: 'check-row span2' }, allDay, h('span', { text: 'All day' })),
          h('label', { class: 'field span2' }, h('span', { text: 'Repeat' }), repeat)),
        perm,
        h('p', { class: 'hint', text: 'The reminder appears in this note and in the Calendar. The app alerts you when it is open; use "Add to Google Calendar" on the reminder to be alerted on your phone even when the app is closed.' })),
      actions: [{ label: 'Cancel', value: null }, {
        label: existing ? 'Save' : 'Add reminder', primary: true,
        validate: () => !!dateIn.value,
        value: () => ({ ...r0, title: title.value.trim() || 'Reminder', at: toAt(dateIn.value, timeIn.value, allDay.checked), allDay: allDay.checked, repeat: repeat.value })
      }],
      onOpen: () => setTimeout(() => title.focus(), 30)
    });
    if (!res) return null;
    if (el) {
      writeReminder(el, res);
      this.queueSave();
    } else {
      const chip = h('span', { contenteditable: 'false' });
      writeReminder(chip, res);
      this.insertInline(chip);
      this.insertInline(document.createTextNode(' '));
      toast('Reminder added. You can see it in the Calendar.');
    }
    await this.save();
    return res;
  }

  reminderMenu(el) {
    const r = readReminder(el);
    const noteTitle = this.titleEl.value.trim();
    const items = [
      { heading: r.title },
      !this.readOnly ? { label: r.done ? 'Mark as not done' : 'Mark as done', icon: 'check', onClick: () => { writeReminder(el, { ...r, done: !r.done }); this.queueSave(); } } : null,
      !this.readOnly ? { label: 'Edit…', icon: 'pen', onClick: () => this.addReminder({ existing: r, el }) } : null,
      { label: 'Add to Google Calendar', icon: 'calendar', onClick: () => window.open(googleCalendarUrl(r, noteTitle), '_blank', 'noopener') },
      { label: 'Add to phone or computer calendar (.ics)', icon: 'download', onClick: () => download(`${slug(r.title)}.ics`, new Blob([icsFor(r, noteTitle)], { type: 'text/calendar' })) },
      { label: 'Open the Calendar', icon: 'calendar', onClick: () => emit('open-calendar', r.at.slice(0, 10)) },
      !this.readOnly ? { sep: true } : null,
      !this.readOnly ? { label: 'Delete reminder', icon: 'trash', danger: true, onClick: () => { el.remove(); this.queueSave(); } } : null
    ].filter(Boolean);
    menu(el, items);
  }

  updateReminder(rid, patch) {
    const el = this.body.querySelector(`span.nb-reminder[data-rid="${CSS.escape(rid)}"]`);
    if (!el) return false;
    writeReminder(el, { ...readReminder(el), ...patch });
    this.queueSave();
    return true;
  }

  flashReminder(rid) {
    const el = this.body.querySelector(`span.nb-reminder[data-rid="${CSS.escape(rid)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('nb-flash');
    setTimeout(() => el.classList.remove('nb-flash'), 2200);
  }

  // ---------- Links to other notes (@) ----------
  mentionFromButton() {
    this.restoreRange();
    document.execCommand('insertText', false, '@');
    const sel = window.getSelection();
    const n = sel.anchorNode;
    if (n && n.nodeType === 3 && sel.anchorOffset > 0) this.startMention(n, sel.anchorOffset - 1);
  }

  startMention(node, start) {
    this.mention = { node, start, idx: 0, items: [] };
    this.renderMention('');
  }

  updateMention() {
    const m = this.mention;
    const sel = window.getSelection();
    const n = sel.anchorNode, off = sel.anchorOffset;
    if (!sel.isCollapsed || n !== m.node || off <= m.start || n.data[m.start] !== '@') return this.closeMention();
    const q = n.data.slice(m.start + 1, off);
    if (q.length > 50 || /\n|\s\s/.test(q)) return this.closeMention();
    this.renderMention(q);
  }

  closeMention() {
    this.mention = null;
    this.mentionPop.hidden = true;
  }

  renderMention(q) {
    const m = this.mention;
    const ql = q.toLowerCase().trim();
    const here = this.note?.id;
    const notes = [...state.notes.values()]
      .filter(n => !n.deleted && !n.trashed && n.id !== here && !noteHidden(n) && (!ql || (n.title || 'untitled').toLowerCase().includes(ql)))
      .sort((a, b) => {
        const as = (a.title || '').toLowerCase().startsWith(ql), bs = (b.title || '').toLowerCase().startsWith(ql);
        return (bs - as) || b.updatedAt - a.updatedAt;
      }).slice(0, 7);
    m.items = notes.map(n => ({ id: n.id, title: n.title || 'Untitled', section: liveSections().find(s => s.id === n.sectionId)?.name || '' }));
    if (q.trim() && !notes.some(n => (n.title || '').toLowerCase() === ql)) m.items.push({ create: true, title: q.trim() });
    m.idx = Math.min(m.idx, Math.max(0, m.items.length - 1));
    const pop = this.mentionPop;
    pop.innerHTML = '';
    pop.append(h('div', { class: 'menu-heading', text: q ? 'Link to note' : 'Link to note – keep typing to search' }));
    if (!m.items.length) pop.append(h('p', { class: 'hint pad', text: 'No other notes yet. Type a name to create one.' }));
    m.items.forEach((it, i) => {
      const b = h('button', { class: `menu-item ${i === m.idx ? 'hover' : ''}`, type: 'button', role: 'option' });
      b.innerHTML = icon(it.create ? 'plus' : 'notes', 16);
      b.append(h('span', { class: 'menu-label', text: it.create ? `New note “${it.title}”` : it.title }));
      if (it.section) b.append(h('span', { class: 'mention-sec', text: it.section }));
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('click', () => this.chooseMention(i));
      pop.append(b);
    });
    pop.hidden = false;
    try {
      const r = document.createRange();
      r.setStart(m.node, m.start);
      r.setEnd(m.node, m.start + 1);
      const rect = r.getBoundingClientRect();
      const sr = this.scroll.getBoundingClientRect();
      pop.style.left = Math.max(8, Math.min(rect.left - sr.left, sr.width - pop.offsetWidth - 8)) + 'px';
      pop.style.top = (rect.bottom - sr.top + this.scroll.scrollTop + 4) + 'px';
    } catch { /* ignore */ }
  }

  async chooseMention(i) {
    const m = this.mention;
    if (!m || !m.items[i]) return;
    const it = m.items[i];
    const sel = window.getSelection();
    const end = sel.anchorNode === m.node ? sel.anchorOffset : m.start + 1;
    const range = document.createRange();
    range.setStart(m.node, m.start);
    range.setEnd(m.node, Math.max(end, m.start + 1));
    this.closeMention();
    let id = it.id, title = it.title;
    if (it.create) {
      const n = await createNote({ sectionId: this.note?.sectionId || null, title: it.title });
      id = n.id;
      title = n.title;
    }
    range.deleteContents();
    const a = h('a', { class: 'nb-notelink', 'data-note': id, contenteditable: 'false' }, title);
    const space = document.createTextNode(' ');
    range.insertNode(space);
    range.insertNode(a);
    const r = document.createRange();
    r.setStartAfter(space);
    r.collapse(true);
    this.body.focus({ preventScroll: true });
    sel.removeAllRanges();
    sel.addRange(r);
    this.range = r.cloneRange();
    this.queueSave();
  }

  // Typing "# ", "## ", "- ", "1. ", "[] " or "> " at the start of a line formats it.
  markdownShortcut() {
    const sel = window.getSelection();
    if (!sel.isCollapsed) return false;
    let block = sel.anchorNode;
    if (block && block.nodeType === 3) block = block.parentElement;
    block = block?.closest?.('p, div:not(.nb-callout):not(.nb-table-wrap)');
    if (!block || !this.body.contains(block) || block.closest('li, td, th, pre')) return false;
    const txt = block.textContent.replace(/ /g, ' ');
    const m = txt.match(/^(#{1,4}|[-*]|\d{1,4}\.|\[\]|>) $/);
    if (!m) return false;
    block.innerHTML = '<br>';
    this.placeCaret(block);
    const k = m[1];
    if (k.startsWith('#')) this.exec('formatBlock', `<h${k.length}>`);
    else if (k === '-' || k === '*') this.listCommand('insertUnorderedList');
    else if (/^\d+\.$/.test(k)) {
      // Typing "1. " starts a new list at 1 (like Word); another number starts there.
      const n = parseInt(k, 10);
      const ol = this.blockToList('ol') || (this.listCommand('insertOrderedList'), this.closestInBody('ol'));
      if (ol && n > 1) ol.setAttribute('data-start', String(n));
      this.afterListChange();
    }
    else if (k === '[]') this.toggleChecklist();
    else if (k === '>') this.exec('formatBlock', '<blockquote>');
    return true;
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
    const add = (label, ic, fn, cls = '') => {
      const b = h('button', { class: `fb-btn ${cls}`, type: 'button' });
      b.innerHTML = (ic ? icon(ic, 16) : '') + `<span>${label}</span>`;
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('click', fn);
      bar.append(b);
      return b;
    };
    const remove = () => { el.remove(); this.deselect(); this.queueSave(); };
    if (el.tagName === 'IMG') {
      for (const [s, label] of [['S', 'Small'], ['M', 'Medium'], ['', 'Full']]) {
        add(label, null, () => { if (s) el.dataset.size = s; else el.removeAttribute('data-size'); this.queueSave(); this.positionBar(el); }, (el.dataset.size || '') === s ? 'on' : '');
      }
      add('View', 'expand', () => openImageViewer(el.src));
      add('Delete', 'trash', remove, 'danger');
    } else if (el.tagName === 'HR') {
      const w = Number(el.getAttribute('data-hr-width')) || 1;
      const st = el.getAttribute('data-hr-style') || 'solid';
      bar.append(h('span', { class: 'bar-label', text: 'Thickness' }));
      for (const x of HR_WIDTHS) add(`${x}px`, null, () => this.setHr(el, 'data-hr-width', String(x)), x === w ? 'on' : '');
      bar.append(h('span', { class: 'bar-sep' }));
      for (const [v, label] of HR_STYLES) add(label, null, () => this.setHr(el, 'data-hr-style', v), v === st ? 'on' : '');
      bar.append(h('span', { class: 'bar-sep' }));
      const colorBtn = add('Colour', 'dot', () => menu(colorBtn, HR_COLORS.map(([c, label]) => ({
        label, swatch: c || 'var(--hr)', checked: (el.getAttribute('data-hr-color') || '') === c,
        onClick: () => this.setHr(el, 'data-hr-color', c)
      }))));
      colorBtn.querySelector('svg').style.color = el.getAttribute('data-hr-color') || 'var(--text3)';
      add('Delete', 'trash', remove, 'danger');
    } else if (el.classList.contains('nb-ink')) {
      add('Edit handwriting', 'pen', () => this.editInk(el));
      add('Delete', 'trash', remove, 'danger');
    } else if (el.classList.contains('nb-flow')) {
      add('Edit flowchart', 'flow', () => this.editFlow(el));
      add('Delete', 'trash', remove, 'danger');
    } else if (el.classList.contains('nb-video')) {
      add('Open on YouTube', 'external', () => window.open(`https://youtu.be/${el.dataset.yt}`, '_blank', 'noopener'));
      add('Delete', 'trash', remove, 'danger');
    } else if (el.classList.contains('nb-map')) {
      add('Open in Google Maps', 'external', () => window.open(mapOpenUrl(el.getAttribute('data-map-q') || '', el.getAttribute('data-map-url') || ''), '_blank', 'noopener'));
      add('Edit', 'mapPin', () => this.addMap(el));
      add('Delete', 'trash', remove, 'danger');
    } else if (el.classList.contains('nb-file')) {
      add('Open', 'expand', () => this.fileAction(el, 'open'));
      add('Download', 'download', () => this.fileAction(el, 'download'));
      if (el.hasAttribute('data-file')) add('Open in Drive', 'external', () => this.fileAction(el, 'drive'));
      add('Remove from note', 'trash', remove, 'danger');
    } else if (el.tagName === 'A') {
      el.classList.remove('nb-selected');
      add('Open link', 'external', () => window.open(el.href, '_blank', 'noopener'));
      add('Edit', 'link', () => { this.placeCaret(el); this.editLink(); });
      add('Remove link', 'x', () => { el.replaceWith(...el.childNodes); this.deselect(); this.queueSave(); });
    }
    if (this.readOnly) [...bar.querySelectorAll('.fb-btn')].forEach(b => { if (!/View|Open|Download|Drive/.test(b.textContent)) b.remove(); });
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
      if (e.inputType === 'insertText' && (e.data === ' ' || e.data === ' ') && this.markdownShortcut()) return;
      if (e.inputType === 'insertText' && e.data === '@') {
        const sel = window.getSelection();
        const n = sel.anchorNode, off = sel.anchorOffset;
        if (n && n.nodeType === 3 && off > 0 && (off === 1 || /[\s(["' ]/.test(n.data[off - 2]))) this.startMention(n, off - 1);
      } else if (this.mention) {
        this.updateMention();
      }
      const cell = this.closestInBody('td,th');
      if (cell) this.recalcSoon(cell.closest('table'));
      this.convertFontTokens();
      this.settlePlaceholders();
      if (this.body.querySelector('ol')) renumberLists(this.body);
      this.normalize();
      this.markEmpty();
      this.queueSave();
    });

    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (!sel.rangeCount || !body.contains(sel.anchorNode)) return;
      this.range = sel.getRangeAt(0).cloneRange();
      this.trackCell();
      cancelAnimationFrame(this._selRaf);
      this._selRaf = requestAnimationFrame(() => {
        this.updateToolbarState();
        this.positionTableBar();
        if (this.mention) this.updateMention();
      });
    });

    body.addEventListener('blur', () => {
      setTimeout(() => {
        if (document.activeElement !== body) {
          this.closeMention();
          if (this.curCell && this.curCell.isConnected) { const c = this.curCell; this.curCell = null; this.leaveCell(c); }
        }
      }, 150);
    });

    body.addEventListener('click', e => {
      const t = e.target;
      this.saveRange();
      this.trackCell();
      const rem = t.closest('span.nb-reminder');
      if (rem && body.contains(rem)) { e.preventDefault(); this.reminderMenu(rem); return; }
      const link = t.closest('a.nb-notelink');
      if (link && body.contains(link)) {
        e.preventDefault();
        const id = link.getAttribute('data-note');
        if (state.notes.get(id) && !state.notes.get(id).deleted) emit('open-note', id);
        else toast('That note was deleted.');
        return;
      }
      const fig = t.closest('figure.nb-block');
      if (fig && body.contains(fig)) {
        const act = t.closest('[data-act]');
        if (act && fig.classList.contains('nb-file')) { e.preventDefault(); this.fileAction(fig, act.dataset.act); return; }
        if (t.closest('figcaption a')) return;
        e.preventDefault();
        this.select(fig);
        return;
      }
      if (t.tagName === 'HR' && body.contains(t)) { this.select(t); return; }
      if (t.tagName === 'IMG' && body.contains(t)) { this.select(t); return; }
      const a = t.closest('a[href]');
      if (a && body.contains(a)) {
        if (e.ctrlKey || e.metaKey) { window.open(a.href, '_blank', 'noopener'); return; }
        this.select(a);
        return;
      }
      const box = t.closest('.nb-callout');
      if (box && !this.readOnly && t === box) {
        const r = box.getBoundingClientRect();
        if (e.clientX - r.left < 44 && e.clientY - r.top < 48) { this.calloutOptions(box); return; }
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
      else if (fig.classList.contains('nb-map')) this.addMap(fig);
    });

    body.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      if (this.mention && !this.mentionPop.hidden) {
        const m = this.mention;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          m.idx = (m.idx + (e.key === 'ArrowDown' ? 1 : -1) + m.items.length) % Math.max(1, m.items.length);
          this.updateMention();
          return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && m.items.length) { e.preventDefault(); this.chooseMention(m.idx); return; }
        if (e.key === 'Escape') { e.preventDefault(); this.closeMention(); return; }
      }
      if (this.selected && this.selected.tagName !== 'A' && (e.key === 'Backspace' || e.key === 'Delete')) {
        e.preventDefault();
        this.selected.remove();
        this.deselect();
        this.queueSave();
        return;
      }
      if (this.selected && !mod) this.deselect();
      if (mod && e.altKey && /^Digit[0-4]$/.test(e.code)) {
        e.preventDefault();
        this.setBlockStyle(['P', 'H1', 'H2', 'H3', 'H4'][+e.code.slice(5)]);
        return;
      }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); this.editLink(); return; }
      if (mod && e.shiftKey && (e.code === 'Period' || e.code === 'Comma' || e.key === '>' || e.key === '<')) {
        e.preventDefault();
        this.growFont(e.code === 'Period' || e.key === '>' ? 1 : -1);
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); this.indent(e.shiftKey ? -1 : 1); return; }
      if (e.key === 'Backspace' && !mod && !e.shiftKey) {
        // Backspace at the start of an indented paragraph takes the indent away first, like Word.
        const block = this.closestInBody(INDENT_BLOCKS);
        if (block && block.hasAttribute('data-indent') && !block.closest('li') && this.atStartOf(block)) {
          e.preventDefault();
          changeIndent(block, -1);
          this.queueSave();
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey && !mod) {
        // Enter on an empty sub-item moves it up one level (like Word) and keeps the list tidy.
        const li = this.closestInBody('li');
        const holder = li?.parentElement?.parentElement;
        if (li && holder && /^(LI|UL|OL)$/.test(holder.tagName) && !li.textContent.replace(/\u200B/g, '').trim() &&
            !li.querySelector('img, figure, .nb-icon, .nb-reminder, a.nb-notelink, ul, ol')) {
          e.preventDefault();
          this.keepSelection(() => indentListItem(li, -1));
          if (!li.contains(window.getSelection().anchorNode)) this.placeCaret(li);
          this.afterListChange();
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        // Enter on an empty last line of a callout leaves the callout.
        const box = this.closestInBody('.nb-callout');
        const block = this.closestInBody('p, h1, h2, h3, h4, div');
        if (box && block && block.parentElement === box && block === box.lastElementChild && !block.textContent.trim() && box.children.length > 1) {
          e.preventDefault();
          block.remove();
          const p = h('p', null, h('br'));
          box.after(p);
          this.placeCaret(p);
          this.queueSave();
          return;
        }
      }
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
        e.preventDefault();
        if (this.closestInBody('li')) { this.indent(e.shiftKey ? -1 : 1); return; }
        // In a paragraph: Tab at its start (or over a selection) indents it; Shift+Tab takes the indent away.
        const block = this.closestInBody(INDENT_BLOCKS);
        const sel = window.getSelection();
        if (e.shiftKey || !sel.isCollapsed || (block && this.atStartOf(block))) { this.indent(e.shiftKey ? -1 : 1); return; }
        document.execCommand('insertText', false, '    ');
      }
    });

    body.addEventListener('paste', async e => {
      if (this.readOnly || !this.note) return;
      const cd = e.clipboardData;
      if (!cd) return;
      const files = [...(cd.files || [])];
      if (files.length) {
        e.preventDefault();
        this.saveRange();
        const images = files.filter(f => f.type.startsWith('image/'));
        const videos = files.filter(f => f.type.startsWith('video/'));
        const others = files.filter(f => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
        if (images.length) await this.insertImages(images);
        if (others.length) await this.insertFiles(others);
        if (videos.length) this.addVideo({ fromFile: true });
        return;
      }
      const html = cd.getData('text/html');
      const text = cd.getData('text/plain');
      const one = text && !/\s/.test(text.trim()) ? text.trim() : '';
      const yt = one ? parseYouTube(one) : null;
      if (yt && /youtu/.test(one)) { e.preventDefault(); this.saveRange(); this.insertVideo(yt); return; }
      if (one && /^https:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl)/.test(one)) {
        e.preventDefault();
        this.saveRange();
        const m = parseMapInput(one);
        if (m) {
          const fig = h('figure', { class: 'nb-block nb-map', 'data-map-q': m.q || '', 'data-map-z': String(m.z || 15), 'data-map-url': one });
          this.renderBlock(fig);
          this.insertBlock(fig);
          return;
        }
      }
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
      const others = files.filter(f => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
      if (images.length) await this.insertImages(images);
      if (others.length) await this.insertFiles(others);
      if (files.some(f => f.type.startsWith('video/'))) this.addVideo({ fromFile: true });
    });

    this.filePicker.addEventListener('change', () => {
      const files = [...this.filePicker.files];
      if (files.length) this.insertImages(files);
    });
    this.docPicker.addEventListener('change', () => {
      const files = [...this.docPicker.files];
      if (files.length) this.insertFiles(files);
    });

    this.scroll.addEventListener('scroll', () => {
      if (this.selected) this.positionBar(this.selected);
    }, { passive: true });

    on('image-uploaded', ({ localId, fileId, acct }) => {
      let changed = false;
      body.querySelectorAll(`[data-local="${CSS.escape(localId)}"]`).forEach(el => {
        el.removeAttribute('data-local');
        el.setAttribute('data-file', fileId);
        el.setAttribute('data-acct', acct);
        if (el.tagName === 'FIGURE') this.renderBlock(el);
        changed = true;
      });
      if (changed) this.queueSave();
    });

    on('remote-note', ({ id }) => {
      if (!this.note || this.note.id !== id) return;
      if (this.saveDebounced.pending()) this.remoteChanged = true;
      else this.open(id, { keepScroll: true });
    });

    on('notes', () => {
      body.querySelectorAll('a.nb-notelink').forEach(a => this.renderNoteLink(a));
    });

    on('accounts', () => {
      body.querySelectorAll('img.nb-img-missing').forEach(img => resolveImage(img));
    });
  }
}
