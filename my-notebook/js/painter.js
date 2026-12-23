// Format painter: copy the formatting of some text and apply it to other text.
//
//  1. Put the cursor in (or select) text that has the look you want.
//  2. Tap the brush button. Tap it twice quickly to keep it on for several pastes.
//  3. Select the text to change. With a mouse or pen it is applied as soon as
//     you let go (a single click applies it to that word). On a touch screen,
//     select the text and tap "Apply" in the bar at the bottom.
//  Keyboard: Ctrl+Alt+C copies the format, Ctrl+Alt+V pastes it. Esc stops.
//
// Copied: bold, italic, underline, strikethrough, text colour, highlight, font
// and size. When whole lines are selected, the text style (heading or normal
// text) is copied too.

import { h } from './util.js';
import { icon } from './icons.js';
import { toast } from './ui.js';

const INLINE = ['bold', 'italic', 'underline', 'strikeThrough'];
const LINE_TAGS = ['P', 'H1', 'H2', 'H3', 'H4'];

export class FormatPainter {
  constructor(editor) {
    this.ed = editor;
    this.fmt = null;       // the copied format, or null when off
    this.sticky = false;   // stays on after a paste
    this.kbd = false;      // copied with Ctrl+Alt+C: pasted only with Ctrl+Alt+V
    this.lastClick = 0;
    this.btn = null;
    this.bar = h('div', { class: 'painter-bar', hidden: true, role: 'status' });
    this.barText = h('span', { class: 'painter-text' });
    const keep = b => { b.addEventListener('pointerdown', e => e.preventDefault()); b.addEventListener('mousedown', e => e.preventDefault()); return b; };
    this.applyBtn = keep(h('button', { class: 'btn sm primary', type: 'button', text: 'Apply', onclick: () => this.applyToSelection({ fromButton: true }) }));
    this.doneBtn = keep(h('button', { class: 'btn sm', type: 'button', text: 'Done', onclick: () => this.stop() }));
    this.bar.append(h('span', { class: 'painter-ic', html: icon('paint', 18) }), this.barText, this.applyBtn, this.doneBtn);
    editor.wrap.append(this.bar);
    this.bind();
  }

  get on() { return !!this.fmt; }

  // ---------- Copy ----------
  textNodeAtStart() {
    const ed = this.ed;
    const sel = window.getSelection();
    let r = sel.rangeCount && ed.body.contains(sel.anchorNode) ? sel.getRangeAt(0) : ed.range;
    if (!r || !ed.body.contains(r.startContainer)) return null;
    let n = r.startContainer;
    if (n.nodeType === 1) n = n.childNodes[Math.min(r.startOffset, n.childNodes.length - 1)] || n;
    // Use the first real piece of text inside the selection, if there is one.
    if (!r.collapsed) {
      const w = document.createTreeWalker(r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentNode, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        if (t.data.replace(/\u200B/g, '').trim() && r.intersectsNode(t)) { n = t; break; }
      }
    }
    return n.nodeType === 3 ? n.parentElement : n;
  }

  capture() {
    const ed = this.ed;
    ed.useSelection();
    const el = this.textNodeAtStart();
    if (!el || !ed.body.contains(el)) return null;
    const fmt = {};
    for (const c of INLINE) {
      try { fmt[c] = document.queryCommandState(c); } catch { fmt[c] = false; }
    }
    // Colours only when set on the text itself (not the default colour of the note).
    fmt.color = null;
    fmt.back = null;
    for (let x = el; x && x !== ed.body; x = x.parentElement) {
      if (/^(LI|TD|TH|P|H1|H2|H3|H4|DIV|BLOCKQUOTE|PRE|UL|OL|TABLE|FIGURE)$/.test(x.tagName)) break;
      if (!fmt.color && (x.style?.color || x.getAttribute('color'))) fmt.color = getComputedStyle(x).color;
      if (!fmt.back && x.style?.backgroundColor) fmt.back = x.style.backgroundColor;
    }
    const ff = el.closest('[data-ff]');
    const fs = el.closest('[data-fs]');
    fmt.ff = ff && ed.body.contains(ff) ? ff.getAttribute('data-ff') : '0';
    fmt.fs = fs && ed.body.contains(fs) ? fs.getAttribute('data-fs') : '0';
    const line = el.closest('p,h1,h2,h3,h4');
    fmt.line = line && ed.body.contains(line) ? line.tagName : 'P';
    return fmt;
  }

  describe(f) {
    const bits = [];
    if (f.line !== 'P') bits.push('Heading ' + f.line.slice(1));
    if (f.bold) bits.push('bold');
    if (f.italic) bits.push('italic');
    if (f.underline) bits.push('underline');
    if (f.strikeThrough) bits.push('strikethrough');
    if (f.color) bits.push('colour');
    if (f.back) bits.push('highlight');
    if (f.ff !== '0') bits.push('font');
    if (f.fs !== '0') bits.push(f.fs + ' pt');
    return bits.length ? bits.join(', ') : 'plain text';
  }

  // Toolbar button: tap = one paste, two quick taps = keep it on.
  click(btn) {
    this.btn = btn;
    const now = Date.now();
    const double = now - this.lastClick < 450;
    this.lastClick = now;
    if (double && this.fmt) { this.sticky = true; this.update(); return; }
    if (this.fmt) { this.stop(); return; }
    this.start(false);
  }

  start(sticky, kbd = false) {
    if (this.ed.readOnly) return false;
    const f = this.capture();
    if (!f) { toast('Put the cursor in the text whose format you want to copy first.'); return false; }
    this.fmt = f;
    this.sticky = sticky;
    this.kbd = kbd;
    this.update();
    return true;
  }

  stop() {
    this.fmt = null;
    this.sticky = false;
    this.kbd = false;
    this.update();
  }

  update() {
    const on = !!this.fmt && !this.kbd;
    this.btn?.classList.toggle('active', on);
    this.ed.body.classList.toggle('painting', on);
    this.bar.hidden = !on;
    if (on) {
      this.barText.textContent = `Format copied (${this.describe(this.fmt)}). Select text to paste it${this.sticky ? ' – stays on until Done' : ''}.`;
    }
  }

  // ---------- Paste ----------
  // Lines whose whole text is inside the range.
  fullLines(r) {
    return this.ed.selectedLines().filter(line => {
      if (!line.textContent.trim()) return false;
      // Nothing but spaces of the line may be left outside the selection.
      const before = document.createRange();
      before.selectNodeContents(line);
      const after = before.cloneRange();
      if (line.contains(r.startContainer)) before.setEnd(r.startContainer, r.startOffset);
      else if (r.comparePoint(line, 0) < 0) return false;
      else before.collapse(true);
      if (line.contains(r.endContainer)) after.setStart(r.endContainer, r.endOffset);
      else if (r.comparePoint(line, line.childNodes.length) > 0) return false;
      else after.collapse(false);
      const blank = t => !t.replace(/[\s\u200B]/g, '');
      return blank(before.toString()) && blank(after.toString());
    });
  }

  applyToSelection({ fromButton = false, wordIfEmpty = false } = {}) {
    const ed = this.ed;
    const f = this.fmt;
    if (!f || ed.readOnly) return false;
    const sel = window.getSelection();
    if (!sel.rangeCount || !ed.body.contains(sel.anchorNode)) {
      if (fromButton) toast('Select the text to change first.');
      return false;
    }
    if (sel.isCollapsed && wordIfEmpty && sel.modify) {
      // A single click pastes onto the whole word.
      sel.modify('move', 'backward', 'word');
      sel.modify('extend', 'forward', 'word');
      const t = sel.toString();
      const trail = t.length - t.trimEnd().length;
      for (let i = 0; i < trail; i++) sel.modify('extend', 'backward', 'character');
    }
    if (sel.isCollapsed || !sel.toString().trim()) {
      if (fromButton) toast('Select the text to change first.');
      return false;
    }
    const r = sel.getRangeAt(0);
    if (r.startContainer.parentElement?.closest('figure') || r.endContainer.parentElement?.closest('figure')) return false;
    ed.range = r.cloneRange();

    // Each browser command is a separate undo step; count them so that one
    // Undo takes back the whole paste.
    let steps = 0;
    const run = (cmd, val = null) => {
      const before = ed.body.innerHTML;
      document.execCommand(cmd, false, val);
      if (ed.body.innerHTML !== before) steps++;
    };

    // Text style (heading / normal) when whole lines are selected.
    const lines = this.fullLines(r);
    if (lines.length && LINE_TAGS.includes(f.line) && lines.some(l => l.tagName !== f.line)) {
      const before = ed.body.innerHTML;
      const n = lines.length;
      ed.setBlockStyle(f.line);
      if (ed.body.innerHTML !== before) steps += n > 1 ? n : 1;
    }

    document.execCommand('styleWithCSS', false, false);
    run('removeFormat');
    // Font and size first (they wrap the text), then the rest on top.
    if (f.ff !== '0') run('fontName', `nbff-${f.ff}`);
    if (f.fs !== '0') run('fontName', `nbfs-${f.fs}`);
    ed.convertFontTokens();
    for (const c of INLINE) {
      let cur = false;
      try { cur = document.queryCommandState(c); } catch { /* ignore */ }
      if (cur !== f[c]) run(c);
    }
    document.execCommand('styleWithCSS', false, true);
    if (f.color) run('foreColor', f.color);
    if (f.back) run('hiliteColor', f.back);
    document.execCommand('styleWithCSS', false, false);
    this.undoGroup = steps > 1 ? { steps, html: ed.body.innerHTML } : null;

    ed.normalize();
    ed.saveRange();
    ed.queueSave();
    ed.updateToolbarState();
    if (!this.sticky) this.stop();
    return true;
  }

  bind() {
    const ed = this.ed;
    // Mouse and pen: paste as soon as the selection is made (or a word is clicked).
    ed.body.addEventListener('pointerup', e => {
      if (!this.fmt || this.kbd || e.pointerType === 'touch' || e.button > 0) return;
      setTimeout(() => this.applyToSelection({ wordIfEmpty: true }), 0);
    });
    // Keyboard and system undo (Ctrl+Z, ⌘Z, shake to undo).
    ed.body.addEventListener('beforeinput', e => {
      if (e.inputType !== 'historyUndo' || !this.undoGroup || ed.body.innerHTML !== this.undoGroup.html) return;
      e.preventDefault();
      this.undo();
      ed.queueSave();
      ed.updateToolbarState();
    });
    document.addEventListener('keydown', e => {
      if (ed.wrap.hidden) return;
      const inNote = ed.body.contains(document.activeElement) || ed.body === document.activeElement;
      if (e.key === 'Escape' && this.fmt) { e.preventDefault(); this.stop(); return; }
      if (!inNote || !(e.ctrlKey || e.metaKey) || !e.altKey) return;
      const k = e.code;
      if (k === 'KeyC') {
        e.preventDefault();
        if (this.start(true, true)) toast(`Format copied (${this.describe(this.fmt)}). Select text and press Ctrl+Alt+V to paste it.`);
      } else if (k === 'KeyV') {
        e.preventDefault();
        if (!this.fmt) { toast('Copy a format first with Ctrl+Alt+C.'); return; }
        this.applyToSelection({ fromButton: true });
      }
    });
  }

  // Called for Undo: if the last change was a paste of a format made of
  // several steps, take all of them back. Returns true when it did.
  undo() {
    const g = this.undoGroup;
    this.undoGroup = null;
    if (!g || this.ed.body.innerHTML !== g.html) return false;
    for (let i = 0; i < g.steps; i++) document.execCommand('undo', false, null);
    return true;
  }

  // A different note was opened.
  reset() { this.stop(); }
}
