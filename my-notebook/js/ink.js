// Handwriting pad. Works with Apple Pencil, Windows pens, Android styluses,
// a finger or a mouse. Pen pressure changes the line thickness.

import { h, clamp } from './util.js';
import { icon } from './icons.js';
import { overlay, confirmBox } from './ui.js';

const W = 1200; // logical page width; everything is stored in these units
const PEN_COLORS = ['auto', '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c'];
const HL_COLORS = ['#facc15', '#4ade80', '#60a5fa', '#f472b6'];
const SIZES = { pen: [2.5, 4.5, 8], hl: [14, 22, 32] };

const r1 = v => Math.round(v * 10) / 10;

function points(s) {
  const p = s.p, out = [];
  for (let i = 0; i + 2 < p.length; i += 3) out.push([p[i], p[i + 1], p[i + 2]]);
  return out;
}

// Outline of a stroke as an SVG path (a filled shape, so pressure can vary the width).
// k scales the line width only (not the positions): when the page is shown
// zoomed in by z, k = 1/z keeps the line as thick on screen as at 100%.
export function strokePathD(s, k = 1) {
  let pts = points(s);
  if (!pts.length) return '';
  const hl = s.t === 'hl';
  const width = pr => k * (hl ? s.w : s.w * (s.pr ? 0.35 + pr * 1.15 : 1));
  const allSame = pts.every(q => Math.abs(q[0] - pts[0][0]) < 0.5 && Math.abs(q[1] - pts[0][1]) < 0.5);
  if (pts.length === 1 || allSame) {
    const [x, y, pr] = pts[0];
    const r = Math.max(0.6, width(pr) / 2);
    return `M${r1(x - r)},${r1(y)}a${r1(r)},${r1(r)} 0 1,0 ${r1(2 * r)},0a${r1(r)},${r1(r)} 0 1,0 ${r1(-2 * r)},0Z`;
  }
  if (pts.length > 2) {
    const sm = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      sm.push([(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4, (a[2] + 2 * b[2] + c[2]) / 4]);
    }
    sm.push(pts[pts.length - 1]);
    pts = sm;
  }
  const L = [], R = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const w = width(pts[i][2]) / 2;
    L.push([pts[i][0] - dy * w, pts[i][1] + dx * w]);
    R.push([pts[i][0] + dy * w, pts[i][1] - dx * w]);
  }
  let d = `M${r1(L[0][0])},${r1(L[0][1])}`;
  for (let i = 1; i < n; i++) d += `L${r1(L[i][0])},${r1(L[i][1])}`;
  const re = Math.max(0.6, width(pts[n - 1][2]) / 2);
  d += `A${r1(re)},${r1(re)} 0 0,0 ${r1(R[n - 1][0])},${r1(R[n - 1][1])}`;
  for (let i = n - 2; i >= 0; i--) d += `L${r1(R[i][0])},${r1(R[i][1])}`;
  const rs = Math.max(0.6, width(pts[0][2]) / 2);
  d += `A${r1(rs)},${r1(rs)} 0 0,0 ${r1(L[0][0])},${r1(L[0][1])}Z`;
  return d;
}

function bounds(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const pad = s.w;
    for (let i = 0; i + 2 < s.p.length; i += 3) {
      x0 = Math.min(x0, s.p[i] - pad); x1 = Math.max(x1, s.p[i] + pad);
      y0 = Math.min(y0, s.p[i + 1] - pad); y1 = Math.max(y1, s.p[i + 1] + pad);
    }
  }
  return { x0, y0, x1, y1 };
}

// Picture of the handwriting shown inside the note. k: see strokePathD.
export function renderInkSVG(data, k = 1) {
  const strokes = data?.strokes || [];
  if (!strokes.length) return '<div class="nb-empty-block">Empty handwriting – tap to edit</div>';
  const b = bounds(strokes);
  const pad = 14;
  const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad);
  const x1 = Math.min(data.w || W, b.x1 + pad), y1 = b.y1 + pad;
  const vw = Math.max(20, x1 - x0), vh = Math.max(20, y1 - y0);
  const pct = Math.min(100, (vw / (data.w || W)) * 100);
  const paths = strokes.map(s => {
    const fill = s.c === 'auto' ? 'currentColor' : s.c;
    const op = s.t === 'hl' ? ' fill-opacity="0.35"' : '';
    return `<path d="${strokePathD(s, k)}" fill="${fill}"${op}/>`;
  }).join('');
  return `<svg class="nb-ink-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${r1(x0)} ${r1(y0)} ${r1(vw)} ${r1(vh)}" style="width:${pct.toFixed(2)}%" role="img" aria-label="Handwriting">${paths}</svg>`;
}

function strokeBox(s) {
  if (!s._bb) s._bb = bounds([s]);
  return s._bb;
}

export function openInkEditor(initial) {
  return new Promise(resolve => {
    const data = initial ? JSON.parse(JSON.stringify(initial)) : { v: 1, w: W, h: 900, bg: 'lines', strokes: [] };
    data.w = W;
    let strokes = data.strokes || [];
    let height = Math.max(600, data.h || 900);
    let bg = data.bg || 'lines';
    const history = [], future = [];
    let changed = false;
    let tool = 'pen';
    let penColor = localStorage.getItem('nb-ink-color') || 'auto';
    let hlColor = HL_COLORS[0];
    let sizeIdx = { pen: Number(localStorage.getItem('nb-ink-size') || 0), hl: 1 };
    let fingerDraws = localStorage.getItem('nb-ink-finger') !== '0';
    let scale = 1, dpr = 1;
    let zoom = 1; // 1 = page fits the screen width
    const ZMIN = 0.5, ZMAX = 4;

    const ov = overlay('ink-overlay');
    const base = h('canvas', { class: 'ink-base' });
    const live = h('canvas', { class: 'ink-live' });
    const page = h('div', { class: 'ink-page' }, base, live);
    const stage = h('div', { class: 'ink-stage' }, page);
    const tools = h('div', { class: 'ov-tools' });
    const doneBtn = h('button', { class: 'btn primary', type: 'button', text: 'Done' });
    const cancelBtn = h('button', { class: 'btn', type: 'button', text: 'Cancel' });
    ov.append(h('div', { class: 'ov-head' }, cancelBtn, h('span', { class: 'ov-title', text: 'Handwriting' }), doneBtn), tools, stage);

    const bctx = base.getContext('2d');
    const lctx = live.getContext('2d');
    const inkColor = () => getComputedStyle(ov).getPropertyValue('--text').trim() || '#111';

    function drawStroke(ctx, s) {
      const d = strokePathD(s, 1 / zoom); // same thickness on screen at every zoom level
      if (!d) return;
      ctx.globalAlpha = s.t === 'hl' ? 0.35 : 1;
      ctx.fillStyle = s.c === 'auto' ? inkColor() : s.c;
      ctx.fill(new Path2D(d));
      ctx.globalAlpha = 1;
    }

    function layout() {
      const avail = stage.clientWidth - 24;
      const cssW = Math.round(clamp(avail, 280, 1600) * zoom);
      scale = cssW / W;
      const cssH = Math.round(height * scale);
      dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(12e6 / Math.max(1, cssW * cssH)));
      page.style.width = cssW + 'px';
      page.style.height = cssH + 'px';
      page.style.setProperty('--line', `${Math.max(8, 40 * scale)}px`);
      page.dataset.bg = bg;
      for (const c of [base, live]) {
        c.width = Math.round(cssW * dpr);
        c.height = Math.round(cssH * dpr);
        c.style.width = cssW + 'px';
        c.style.height = cssH + 'px';
        c.getContext('2d').setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
      }
      redrawBase();
    }

    function redrawBase() {
      bctx.save();
      bctx.setTransform(1, 0, 0, 1, 0, 0);
      bctx.clearRect(0, 0, base.width, base.height);
      bctx.restore();
      for (const s of strokes) drawStroke(bctx, s);
    }

    function clearLive() {
      lctx.save();
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.clearRect(0, 0, live.width, live.height);
      lctx.restore();
    }

    function snapshot() {
      history.push(strokes.slice());
      if (history.length > 200) history.shift();
      future.length = 0;
      changed = true;
      updateButtons();
    }

    // ---- Pointer input ----
    let drawing = null, erasing = null, panning = null, raf = 0, lastPen = 0;

    function toLogical(e) {
      const r = live.getBoundingClientRect();
      return { x: clamp((e.clientX - r.left) / scale, 0, W), y: clamp((e.clientY - r.top) / scale, 0, height) };
    }
    const pressureOf = e => (e.pointerType === 'pen' ? (e.pressure > 0 ? e.pressure : 0.5) : 0.5);

    function eraseAt(pt) {
      const rad = 12 / scale;
      const keep = [];
      let hit = false;
      for (const s of strokes) {
        const b = strokeBox(s);
        let del = false;
        if (pt.x >= b.x0 - rad && pt.x <= b.x1 + rad && pt.y >= b.y0 - rad && pt.y <= b.y1 + rad) {
          const lim = (rad + s.w / 2) ** 2;
          for (let i = 0; i + 2 < s.p.length; i += 3) {
            const dx = s.p[i] - pt.x, dy = s.p[i + 1] - pt.y;
            if (dx * dx + dy * dy <= lim) { del = true; break; }
          }
        }
        if (del) hit = true; else keep.push(s);
      }
      if (hit) {
        if (!erasing.snap) { snapshot(); erasing.snap = true; }
        strokes = keep;
        redrawBase();
      }
    }

    live.addEventListener('pointerdown', e => {
      if (e.pointerType === 'pen' && fingerDraws && localStorage.getItem('nb-ink-finger') === null) {
        fingerDraws = false; // a pen was used: let fingers scroll (palm rejection)
        updateButtons();
      }
      if (pinch) return;
      if (e.pointerType === 'touch' && (drawing || Date.now() - lastPen < 400)) return; // resting palm
      if (tool === 'move' && e.button <= 0) {
        e.preventDefault();
        try { live.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        panning = { id: e.pointerId, x: e.clientX, y: e.clientY, st: stage.scrollTop, sl: stage.scrollLeft };
        stage.classList.add('panning');
        return;
      }
      if (e.pointerType === 'touch' && !fingerDraws) {
        panning = { id: e.pointerId, x: e.clientX, y: e.clientY, st: stage.scrollTop, sl: stage.scrollLeft };
        return;
      }
      if (drawing || erasing) return;
      if (e.button > 0) return;
      e.preventDefault();
      try { live.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const pt = toLogical(e);
      if (tool === 'eraser') { erasing = { id: e.pointerId, snap: false }; eraseAt(pt); return; }
      const t = tool === 'hl' ? 'hl' : 'pen';
      const stroke = {
        t, c: t === 'hl' ? hlColor : penColor, w: SIZES[t][sizeIdx[t]] || SIZES[t][0],
        pr: e.pointerType === 'pen' ? 1 : 0, p: [r1(pt.x), r1(pt.y), Math.round(pressureOf(e) * 100) / 100]
      };
      drawing = { id: e.pointerId, stroke };
      paintLive();
    });

    live.addEventListener('pointermove', e => {
      if (pinch) return;
      if (panning && e.pointerId === panning.id) {
        stage.scrollTop = panning.st - (e.clientY - panning.y);
        stage.scrollLeft = panning.sl - (e.clientX - panning.x);
        return;
      }
      if (erasing && e.pointerId === erasing.id) {
        const evs = e.getCoalescedEvents?.() || [];
        for (const ev of (evs.length ? evs : [e])) eraseAt(toLogical(ev));
        return;
      }
      if (!drawing || e.pointerId !== drawing.id) return;
      e.preventDefault();
      const p = drawing.stroke.p;
      const evs = e.getCoalescedEvents?.() || [];
      for (const ev of (evs.length ? evs : [e])) {
        const pt = toLogical(ev);
        const lx = p[p.length - 3], ly = p[p.length - 2];
        if (Math.hypot(pt.x - lx, pt.y - ly) < 0.7 / scale) continue;
        p.push(r1(pt.x), r1(pt.y), Math.round(pressureOf(ev) * 100) / 100);
      }
      if (!raf) raf = requestAnimationFrame(paintLive);
    });

    function endPointer(e) {
      if (panning && e.pointerId === panning.id) { panning = null; stage.classList.remove('panning'); return; }
      if (erasing && e.pointerId === erasing.id) { erasing = null; return; }
      if (!drawing || e.pointerId !== drawing.id) return;
      const s = drawing.stroke;
      if (s.pr) lastPen = Date.now();
      drawing = null;
      cancelAnimationFrame(raf); raf = 0;
      clearLive();
      snapshot();
      strokes = [...strokes, s];
      drawStroke(bctx, s);
      const b = strokeBox(s);
      if (b.y1 > height - 120) { height += 400; layout(); }
    }
    live.addEventListener('pointerup', endPointer);
    live.addEventListener('pointercancel', endPointer);
    live.addEventListener('touchstart', e => { if (fingerDraws || tool !== 'pen' || e.touches.length === 1) e.preventDefault(); }, { passive: false });

    // ---- Zoom and move ----
    // Keep the point at (x, y) on screen in the same place while zooming.
    function setZoom(z, x, y) {
      z = Math.round(clamp(z, ZMIN, ZMAX) * 100) / 100;
      if (Math.abs(z - 1) < 0.03) z = 1;
      if (z === zoom) return;
      const sr = stage.getBoundingClientRect();
      if (x === undefined) { x = sr.left + sr.width / 2; y = sr.top + sr.height / 2; }
      const r = page.getBoundingClientRect();
      const lx = (x - r.left) / scale, ly = (y - r.top) / scale;
      zoom = z;
      layout();
      const r2 = page.getBoundingClientRect();
      stage.scrollLeft += r2.left + lx * scale - x;
      stage.scrollTop += r2.top + ly * scale - y;
      updateZoom();
    }
    const ZSTEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
    const zoomStep = dir => {
      const next = dir > 0 ? ZSTEPS.find(v => v > zoom + 0.01) : [...ZSTEPS].reverse().find(v => v < zoom - 0.01);
      setZoom(next ?? (dir > 0 ? ZMAX : ZMIN));
    };

    stage.addEventListener('wheel', e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setZoom(zoom * Math.exp(-dy * 0.0025 * (Math.abs(dy) < 10 ? 4 : 1)), e.clientX, e.clientY);
    }, { passive: false });

    // Two fingers: pinch to zoom, drag to move. Not while a pen is in use (resting hand).
    let pinch = null;
    const tMid = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const tDist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
    stage.addEventListener('touchstart', e => {
      if (e.touches.length !== 2) return;
      if (Date.now() - lastPen < 400 || (drawing && drawing.stroke.pr)) return;
      e.preventDefault();
      if (drawing) { drawing = null; cancelAnimationFrame(raf); raf = 0; clearLive(); } // drop the line the first finger started
      erasing = null;
      panning = null;
      pinch = { d0: tDist(e.touches), z0: zoom, last: tMid(e.touches) };
    }, { passive: false, capture: true });
    stage.addEventListener('touchmove', e => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const m = tMid(e.touches);
      setZoom(pinch.z0 * tDist(e.touches) / pinch.d0, pinch.last.x, pinch.last.y);
      stage.scrollLeft -= m.x - pinch.last.x;
      stage.scrollTop -= m.y - pinch.last.y;
      pinch.last = m;
    }, { passive: false, capture: true });
    const endPinch = e => { if (pinch && e.touches.length === 0) pinch = null; };
    stage.addEventListener('touchend', endPinch, true);
    stage.addEventListener('touchcancel', endPinch, true);
    for (const t of ['gesturestart', 'gesturechange']) stage.addEventListener(t, e => e.preventDefault(), { passive: false });

    function paintLive() {
      raf = 0;
      clearLive();
      if (drawing) drawStroke(lctx, drawing.stroke);
    }

    // ---- Tool bar ----
    const btn = (ic, title, onclick, label) => {
      const b = h('button', { class: 'tool-btn', type: 'button', title, onclick });
      b.innerHTML = icon(ic, 20) + (label ? `<span>${label}</span>` : '');
      return b;
    };
    const penBtn = btn('pen', 'Pen', () => setTool('pen'), 'Pen');
    const hlBtn = btn('highlighter', 'Highlighter', () => setTool('hl'), 'Marker');
    const erBtn = btn('eraser', 'Eraser (removes whole lines)', () => setTool('eraser'), 'Eraser');
    const swatches = h('div', { class: 'tool-group swatches' });
    const sizes = h('div', { class: 'tool-group' });
    const undoBtn = btn('undo', 'Undo', undo);
    const redoBtn = btn('redo', 'Redo', redo);
    const clearBtn = btn('trash', 'Clear page', async () => {
      if (!strokes.length) return;
      if (await confirmBox({ title: 'Clear page?', message: 'Remove all handwriting on this page?', okLabel: 'Clear', danger: true })) {
        snapshot(); strokes = []; redrawBase();
      }
    });
    const bgBtn = btn('lines', 'Paper style', () => {
      bg = bg === 'lines' ? 'grid' : bg === 'grid' ? 'blank' : 'lines';
      page.dataset.bg = bg; changed = true; updateButtons();
    });
    const fingerBtn = btn('hand', 'Choose whether a finger draws or scrolls', () => {
      fingerDraws = !fingerDraws;
      localStorage.setItem('nb-ink-finger', fingerDraws ? '1' : '0');
      updateButtons();
    }, 'Finger draws');
    const moveBtn = btn('hand', 'Move: drag to move around the page', () => setTool(tool === 'move' ? 'pen' : 'move'), 'Move');
    const zOutBtn = btn('zoomOut', 'Zoom out', () => zoomStep(-1));
    const zInBtn = btn('zoomIn', 'Zoom in', () => zoomStep(1));
    const zPct = h('button', { class: 'zoom-pct', type: 'button', title: 'Fit the page to the screen', onclick: () => setZoom(1) });
    function updateZoom() {
      zPct.textContent = Math.round(zoom * 100) + '%';
      zOutBtn.disabled = zoom <= ZMIN + 0.001;
      zInBtn.disabled = zoom >= ZMAX - 0.001;
    }
    const spaceBtn = btn('expand', 'Add more space', () => { height += 400; changed = true; layout(); stage.scrollTop = stage.scrollHeight; }, 'More space');

    tools.append(
      h('div', { class: 'tool-group' }, penBtn, hlBtn, erBtn, moveBtn), swatches, sizes,
      h('div', { class: 'tool-group ink-zoom' }, zOutBtn, zPct, zInBtn),
      h('div', { class: 'tool-group' }, undoBtn, redoBtn, clearBtn),
      h('div', { class: 'tool-group' }, bgBtn, fingerBtn, spaceBtn)
    );

    function setTool(t) { tool = t; updateButtons(); }

    function updateButtons() {
      penBtn.classList.toggle('active', tool === 'pen');
      hlBtn.classList.toggle('active', tool === 'hl');
      erBtn.classList.toggle('active', tool === 'eraser');
      moveBtn.classList.toggle('active', tool === 'move');
      stage.classList.toggle('pan-mode', tool === 'move');
      undoBtn.disabled = !history.length;
      redoBtn.disabled = !future.length;
      bgBtn.innerHTML = icon(bg === 'lines' ? 'lines' : bg === 'grid' ? 'grid' : 'blank', 20) + `<span>${bg === 'lines' ? 'Lined' : bg === 'grid' ? 'Grid' : 'Plain'}</span>`;
      fingerBtn.querySelector('span').textContent = fingerDraws ? 'Finger draws' : 'Finger scrolls';
      fingerBtn.classList.toggle('active', fingerDraws);
      swatches.innerHTML = '';
      sizes.innerHTML = '';
      if (tool === 'eraser' || tool === 'move') return;
      const colors = tool === 'hl' ? HL_COLORS : PEN_COLORS;
      const cur = tool === 'hl' ? hlColor : penColor;
      for (const c of colors) {
        const sw = h('button', { class: `swatch-btn ${c === cur ? 'active' : ''}`, type: 'button', title: c === 'auto' ? 'Black / white' : c });
        sw.style.setProperty('--sw', c === 'auto' ? 'var(--text)' : c);
        sw.onclick = () => {
          if (tool === 'hl') hlColor = c; else { penColor = c; localStorage.setItem('nb-ink-color', c); }
          updateButtons();
        };
        swatches.append(sw);
      }
      SIZES[tool].forEach((sz, i) => {
        const b = h('button', { class: `size-btn ${sizeIdx[tool] === i ? 'active' : ''}`, type: 'button', title: ['Thin', 'Medium', 'Thick'][i] });
        b.append(h('span', { class: 'size-dot', style: { width: `${4 + i * 4}px`, height: `${4 + i * 4}px` } }));
        b.onclick = () => { sizeIdx[tool] = i; if (tool === 'pen') localStorage.setItem('nb-ink-size', String(i)); updateButtons(); };
        sizes.append(b);
      });
    }

    function undo() {
      if (!history.length) return;
      future.push(strokes);
      strokes = history.pop();
      redrawBase(); updateButtons();
    }
    function redo() {
      if (!future.length) return;
      history.push(strokes);
      strokes = future.pop();
      redrawBase(); updateButtons();
    }

    function finish(result) {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onKey);
      ov.closeOverlay();
      resolve(result);
    }
    doneBtn.onclick = () => {
      const clean = strokes.map(s => ({ t: s.t, c: s.c, w: s.w, pr: s.pr, p: s.p }));
      finish(changed || !initial ? { v: 1, w: W, h: Math.round(height), bg, strokes: clean } : null);
    };
    cancelBtn.onclick = async () => {
      if (changed && strokes.length && !(await confirmBox({ title: 'Discard handwriting?', message: 'Your changes on this page will be lost.', okLabel: 'Discard', danger: true }))) return;
      finish(null);
    };
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomStep(1); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); zoomStep(-1); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); setZoom(1); }
    };
    document.addEventListener('keydown', onKey);
    const onResize = () => layout();
    window.addEventListener('resize', onResize);

    updateButtons();
    updateZoom();
    requestAnimationFrame(layout);
  });
}
