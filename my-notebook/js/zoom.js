// Zoom in and out of a note, and move around it (pan).
// Works the same for typed text, tables, pictures, handwriting and flowcharts,
// because the whole page of the note is magnified (like a magnifying glass):
// the text does not re-flow, so a zoomed-in note can be moved sideways too.
//
//  - Buttons at the bottom right: hand (move mode), −, zoom level, +
//  - Two fingers on a touch screen: pinch to zoom, drag to move
//  - Ctrl (⌘ on a Mac) + mouse wheel or trackpad pinch: zoom
//  - Ctrl/⌘ + plus / minus / 0 while in a note: zoom in / out / back to 100%
// The zoom level is remembered for each note on this device.

import { $, h, clamp } from './util.js';
import { icon } from './icons.js';
import { renderInkSVG } from './ink.js';

const MIN = 0.5, MAX = 3;
const STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const KEY = 'nb-zoom';
const supported = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('zoom', '2');

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}

export class NoteZoom {
  constructor() {
    this.scroll = $('#edScroll');
    this.body = $('#noteBody');
    this.wrap = $('#editorWrap');
    this.z = 1;
    this.noteId = null;
    this.pan = false;
    this.saved = loadSaved();
    if (!supported) return; // very old browsers: no zoom controls
    this.buildDock();
    this.bindGestures();
    new ResizeObserver(() => { if (this.z !== 1) this.layout(); }).observe(this.scroll);
    // Print handwriting at its normal thickness.
    window.addEventListener('beforeprint', () => this.redrawInk(1));
    window.addEventListener('afterprint', () => this.redrawInk(this.z));
  }

  // Handwriting keeps the same line thickness on screen at every zoom level:
  // zoomed in by z, its lines are drawn 1/z as thick, so they don't get fatter.
  redrawInk(z = this.z) {
    const k = 1 / z;
    if (Number(this.body.dataset.inkScale || 1) === k && z === this.z && this.inkDrawnFor === this.noteId) return;
    this.inkDrawnFor = this.noteId;
    if (k === 1) delete this.body.dataset.inkScale; else this.body.dataset.inkScale = String(k);
    for (const fig of this.body.querySelectorAll('figure.nb-ink')) {
      try { fig.innerHTML = renderInkSVG(JSON.parse(fig.dataset.ink || '{}'), k); } catch { /* leave as is */ }
    }
  }

  // During a pinch, redraw at most once per frame.
  queueInk() {
    if (this.inkRaf) return;
    this.inkRaf = requestAnimationFrame(() => { this.inkRaf = 0; this.redrawInk(); });
  }

  // ---------- Controls ----------
  buildDock() {
    const btn = (ic, title, onclick) => {
      const b = h('button', { class: 'icon-btn sm', type: 'button', title, html: icon(ic, 18), onclick });
      b.addEventListener('pointerdown', e => e.preventDefault()); // keep the text cursor where it is
      return b;
    };
    this.panBtn = btn('hand', 'Move mode: drag to move around the note (tap again to edit)', () => this.setPan(!this.pan));
    this.outBtn = btn('zoomOut', 'Zoom out', () => this.step(-1));
    this.inBtn = btn('zoomIn', 'Zoom in', () => this.step(1));
    this.pct = h('button', { class: 'zoom-pct', type: 'button', title: 'Back to 100%', onclick: () => this.set(1) });
    this.pct.addEventListener('pointerdown', e => e.preventDefault());
    this.dock = h('div', { class: 'zoom-dock', role: 'toolbar', 'aria-label': 'Zoom' }, this.panBtn, this.outBtn, this.pct, this.inBtn);
    this.wrap.append(this.dock);
    this.updateDock();
  }

  updateDock() {
    if (!this.dock) return;
    this.pct.textContent = Math.round(this.z * 100) + '%';
    this.outBtn.disabled = this.z <= MIN + 0.001;
    this.inBtn.disabled = this.z >= MAX - 0.001;
    this.panBtn.classList.toggle('active', this.pan);
    this.panBtn.setAttribute('aria-pressed', this.pan ? 'true' : 'false');
  }

  // ---------- Zoom ----------
  // Called each time a note is opened.
  apply(noteId) {
    this.noteId = noteId;
    if (!supported) return;
    if (this.pan) this.setPan(false, { restore: false }); // the editor has just set up the note itself
    this.inkDrawnFor = null; // a new note: its handwriting was drawn at 100%
    delete this.body.dataset.inkScale;
    this.set(this.saved[noteId] || 1, { save: false, keepPlace: false });
    this.redrawInk();
    this.scroll.scrollLeft = 0;
  }

  step(dir) {
    const cur = this.z;
    const next = dir > 0 ? STEPS.find(s => s > cur + 0.001) : [...STEPS].reverse().find(s => s < cur - 0.001);
    this.set(next ?? (dir > 0 ? MAX : MIN));
  }

  // Fix the page width, so zooming magnifies instead of re-flowing the text.
  layout() {
    if (this.z === 1) {
      this.body.style.zoom = '';
      this.body.style.width = '';
      return;
    }
    const base = this.scroll.clientWidth;
    this.body.style.width = base + 'px';
    this.body.style.zoom = String(this.z);
  }

  // Set the zoom level. The point at (x, y) on screen – by default the middle
  // of the visible part of the note – stays in the same place.
  set(z, { x, y, save = true, keepPlace = true } = {}) {
    if (!supported) return;
    z = Math.round(clamp(z, MIN, MAX) * 100) / 100;
    if (Math.abs(z - 1) < 0.02) z = 1;
    const sr = this.scroll.getBoundingClientRect();
    if (x === undefined) { x = sr.left + sr.width / 2; y = sr.top + sr.height / 2; }
    const r = this.body.getBoundingClientRect();
    const fx = r.width ? (x - r.left) / r.width : 0;
    const fy = r.height ? (y - r.top) / r.height : 0;
    this.z = z;
    this.layout();
    this.queueInk();
    if (keepPlace) {
      const r2 = this.body.getBoundingClientRect();
      this.scroll.scrollLeft += r2.left + fx * r2.width - x;
      this.scroll.scrollTop += r2.top + fy * r2.height - y;
    }
    this.updateDock();
    if (save && this.noteId) this.remember();
  }

  remember() {
    if (this.z === 1) delete this.saved[this.noteId];
    else this.saved[this.noteId] = this.z;
    const keys = Object.keys(this.saved);
    if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete this.saved[k];
    try { localStorage.setItem(KEY, JSON.stringify(this.saved)); } catch { /* storage full */ }
  }

  // ---------- Move (pan) mode ----------
  // While on, dragging with a finger, pen or mouse moves the note instead of
  // selecting text or opening things, so nothing gets changed by accident.
  setPan(on, { restore = true } = {}) {
    if (on === this.pan) return;
    this.pan = on;
    this.scroll.classList.toggle('pan-mode', on);
    if (on) {
      this.prevEditable = this.body.contentEditable;
      this.body.contentEditable = 'false';
      document.getSelection()?.removeAllRanges();
    } else if (restore && this.prevEditable) {
      this.body.contentEditable = this.prevEditable;
    }
    this.updateDock();
  }

  // ---------- Gestures ----------
  bindGestures() {
    const sc = this.scroll;

    // Ctrl/⌘ + wheel, and pinching on a laptop trackpad (sent as Ctrl + wheel).
    sc.addEventListener('wheel', e => {
      if (!(e.ctrlKey || e.metaKey) || this.wrap.hidden) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.set(this.z * Math.exp(-dy * 0.0025 * (Math.abs(dy) < 10 ? 4 : 1)), { x: e.clientX, y: e.clientY });
    }, { passive: false });

    // Keyboard, only while working in a note (so the browser's own zoom still works elsewhere).
    document.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || this.wrap.hidden || !this.wrap.contains(document.activeElement)) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); this.step(1); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); this.step(-1); }
      else if (e.key === '0') { e.preventDefault(); this.set(1); }
    });

    // Two fingers: pinch to zoom and drag to move. One finger keeps its normal job.
    let pinch = null;
    const mid = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
    sc.addEventListener('touchstart', e => {
      if (e.touches.length === 2) {
        pinch = { d0: dist(e.touches), z0: this.z, last: mid(e.touches) };
        e.preventDefault();
      }
    }, { passive: false });
    sc.addEventListener('touchmove', e => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const m = mid(e.touches);
      this.set(pinch.z0 * dist(e.touches) / pinch.d0, { x: pinch.last.x, y: pinch.last.y, save: false });
      sc.scrollLeft -= m.x - pinch.last.x;
      sc.scrollTop -= m.y - pinch.last.y;
      pinch.last = m;
    }, { passive: false });
    const endPinch = e => {
      if (pinch && e.touches.length < 2) { pinch = null; this.remember(); }
    };
    sc.addEventListener('touchend', endPinch);
    sc.addEventListener('touchcancel', endPinch);
    // Safari's own page zoom gestures.
    for (const t of ['gesturestart', 'gesturechange']) sc.addEventListener(t, e => e.preventDefault(), { passive: false });

    // Dragging in move mode.
    let drag = null;
    sc.addEventListener('pointerdown', e => {
      if (!this.pan || e.button > 0) return;
      if (e.pointerType === 'touch' && !e.isPrimary) { drag = null; sc.classList.remove('panning'); return; } // second finger: pinch takes over
      e.preventDefault();
      e.stopPropagation();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sl: sc.scrollLeft, st: sc.scrollTop };
      try { sc.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      sc.classList.add('panning');
    }, true);
    sc.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id || pinch) return;
      sc.scrollLeft = drag.sl - (e.clientX - drag.x);
      sc.scrollTop = drag.st - (e.clientY - drag.y);
    }, true);
    const endDrag = e => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      sc.classList.remove('panning');
    };
    sc.addEventListener('pointerup', endDrag, true);
    sc.addEventListener('pointercancel', endDrag, true);
    // In move mode, taps don't open pictures, handwriting, links and so on.
    sc.addEventListener('click', e => { if (this.pan) { e.preventDefault(); e.stopPropagation(); } }, true);
    sc.addEventListener('dblclick', e => { if (this.pan) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
}
