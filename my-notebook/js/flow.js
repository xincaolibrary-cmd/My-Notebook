// Flowchart editor: shapes you can drag, connect with arrows and label.

import { h, clamp, escapeHtml, uid } from './util.js';
import { icon } from './icons.js';
import { overlay, confirmBox, promptText, menu } from './ui.js';

const STAGE_W = 2400, STAGE_H = 1600, GRID = 10;
const FONT = '15px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const LINE_H = 19;

export const SHAPES = {
  terminal: { label: 'Start / End', icon: 'shapePill', w: 150, h: 56, text: 'Start' },
  process: { label: 'Step', icon: 'shapeRect', w: 170, h: 70, text: 'Step' },
  decision: { label: 'Decision', icon: 'shapeDiamond', w: 180, h: 104, text: 'Yes or no?' },
  io: { label: 'Input / Output', icon: 'shapeIO', w: 170, h: 70, text: 'Input' },
  circle: { label: 'Circle', icon: 'shapeCircle', w: 96, h: 96, text: '' },
  text: { label: 'Text', icon: 'type', w: 170, h: 44, text: 'Note' }
};
const FILLS = ['#ffffff', '#e0f2fe', '#dcfce7', '#fef9c3', '#fee2e2', '#ede9fe', '#ffedd5', '#e2e8f0'];

let measureCtx = null;
function textWidth(s) {
  if (!measureCtx) { measureCtx = document.createElement('canvas').getContext('2d'); measureCtx.font = FONT; }
  return measureCtx.measureText(s).width;
}

function wrap(text, maxW) {
  const lines = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + word : word;
      if (textWidth(t) <= maxW || !line) {
        line = t;
        while (textWidth(line) > maxW && line.length > 1) { // very long word
          let cut = line.length - 1;
          while (cut > 1 && textWidth(line.slice(0, cut)) > maxW) cut--;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

function textMaxW(n) {
  if (n.type === 'decision') return n.w * 0.62;
  if (n.type === 'circle') return n.w * 0.72;
  if (n.type === 'io') return n.w - 44;
  return n.w - 20;
}

function fitHeight(n) {
  const lines = wrap(n.text, textMaxW(n)).length;
  const factor = n.type === 'decision' ? 1.7 : n.type === 'circle' ? 1.4 : 1;
  const need = Math.ceil((lines * LINE_H + 18) * factor);
  if (need > n.h) n.h = Math.ceil(need / GRID) * GRID;
}

function shapeSvg(n, cls = '') {
  const { x, y, w, h: ht } = n;
  const fill = n.fill || '#ffffff';
  const st = `fill="${fill}" class="fl-shape ${cls}"`;
  switch (n.type) {
    case 'terminal': return `<rect x="${x}" y="${y}" width="${w}" height="${ht}" rx="${ht / 2}" ${st}/>`;
    case 'decision': return `<polygon points="${x + w / 2},${y} ${x + w},${y + ht / 2} ${x + w / 2},${y + ht} ${x},${y + ht / 2}" ${st}/>`;
    case 'io': return `<polygon points="${x + 18},${y} ${x + w},${y} ${x + w - 18},${y + ht} ${x},${y + ht}" ${st}/>`;
    case 'circle': return `<ellipse cx="${x + w / 2}" cy="${y + ht / 2}" rx="${w / 2}" ry="${ht / 2}" ${st}/>`;
    case 'text': return `<rect x="${x}" y="${y}" width="${w}" height="${ht}" fill="transparent" class="fl-textbox ${cls}"/>`;
    default: return `<rect x="${x}" y="${y}" width="${w}" height="${ht}" rx="8" ${st}/>`;
  }
}

function textSvg(n) {
  const lines = wrap(n.text, textMaxW(n));
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  const top = cy - ((lines.length - 1) * LINE_H) / 2;
  const cls = n.type === 'text' ? 'fl-text free' : 'fl-text';
  return `<text class="${cls}" x="${cx}" y="${top}" text-anchor="middle" dominant-baseline="central">` +
    lines.map((l, i) => `<tspan x="${cx}" y="${top + i * LINE_H}">${escapeHtml(l)}</tspan>`).join('') + '</text>';
}

function boundaryPoint(n, tx, ty) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const a = n.w / 2, b = n.h / 2;
  let t;
  if (n.type === 'decision') t = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
  else if (n.type === 'circle') t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
  else t = Math.min(a / Math.abs(dx || 1e-9), b / Math.abs(dy || 1e-9));
  return [cx + dx * t, cy + dy * t];
}

function edgeGeom(byId, e) {
  const A = byId[e.from], B = byId[e.to];
  if (!A || !B) return null;
  const [x1, y1] = boundaryPoint(A, B.x + B.w / 2, B.y + B.h / 2);
  const [x2, y2] = boundaryPoint(B, A.x + A.w / 2, A.y + A.h / 2);
  return { x1, y1, x2, y2, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
}

function edgeSvg(e, g, selected = false) {
  const ang = Math.atan2(g.y2 - g.y1, g.x2 - g.x1);
  const len = 12, spread = 0.45;
  const ax = g.x2 - Math.cos(ang) * len, ay = g.y2 - Math.sin(ang) * len;
  const p1 = [g.x2 - Math.cos(ang - spread) * len, g.y2 - Math.sin(ang - spread) * len];
  const p2 = [g.x2 - Math.cos(ang + spread) * len, g.y2 - Math.sin(ang + spread) * len];
  const f = v => Math.round(v * 10) / 10;
  let s = `<g class="fl-edge${selected ? ' sel' : ''}" data-edge="${e.id}">`;
  s += `<line class="fl-hit" x1="${f(g.x1)}" y1="${f(g.y1)}" x2="${f(g.x2)}" y2="${f(g.y2)}"/>`;
  s += `<line class="fl-line" x1="${f(g.x1)}" y1="${f(g.y1)}" x2="${f(ax)}" y2="${f(ay)}"/>`;
  s += `<polygon class="fl-arrow" points="${f(g.x2)},${f(g.y2)} ${f(p1[0])},${f(p1[1])} ${f(p2[0])},${f(p2[1])}"/>`;
  if (e.label) {
    const w = textWidth(e.label) + 12;
    s += `<rect class="fl-label-bg" x="${f(g.mx - w / 2)}" y="${f(g.my - 12)}" width="${f(w)}" height="24" rx="6"/>`;
    s += `<text class="fl-label" x="${f(g.mx)}" y="${f(g.my)}" text-anchor="middle" dominant-baseline="central">${escapeHtml(e.label)}</text>`;
  }
  return s + '</g>';
}

function contentBounds(data) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of data.nodes) {
    x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
    x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h);
  }
  const byId = Object.fromEntries(data.nodes.map(n => [n.id, n]));
  for (const e of data.edges) {
    if (!e.label) continue;
    const g = edgeGeom(byId, e);
    if (!g) continue;
    const w = textWidth(e.label) / 2 + 8;
    x0 = Math.min(x0, g.mx - w); x1 = Math.max(x1, g.mx + w);
    y0 = Math.min(y0, g.my - 14); y1 = Math.max(y1, g.my + 14);
  }
  return { x0, y0, x1, y1 };
}

function drawAll(data, sel = null) {
  const byId = Object.fromEntries(data.nodes.map(n => [n.id, n]));
  let s = '';
  for (const e of data.edges) {
    const g = edgeGeom(byId, e);
    if (g) s += edgeSvg(e, g, sel && sel.kind === 'edge' && sel.id === e.id);
  }
  for (const n of data.nodes) {
    const selected = sel && sel.kind === 'node' && sel.id === n.id;
    s += `<g class="fl-node${selected ? ' sel' : ''}" data-node="${n.id}">${shapeSvg(n, selected ? 'sel' : '')}${textSvg(n)}</g>`;
  }
  return s;
}

// Picture of the flowchart shown inside the note.
export function renderFlowSVG(data) {
  if (!data || !data.nodes?.length) return '<div class="nb-empty-block">Empty flowchart – tap to edit</div>';
  const b = contentBounds(data);
  const pad = 12;
  const x = b.x0 - pad, y = b.y0 - pad, w = b.x1 - b.x0 + pad * 2, ht = b.y1 - b.y0 + pad * 2;
  return `<svg class="nb-flow-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${ht}" style="max-width:${Math.round(w)}px" role="img" aria-label="Flowchart">${drawAll(data)}</svg>`;
}

// ---------------- Editor ----------------
export function openFlowEditor(initial) {
  return new Promise(resolve => {
    const data = initial ? JSON.parse(JSON.stringify(initial)) : { v: 1, nodes: [], edges: [] };
    let sel = null;               // {kind:'node'|'edge', id}
    let zoom = window.innerWidth < 700 ? 0.7 : 1;
    let connectMode = false, connectFrom = null;
    const history = [], future = [];
    let changed = false;

    const ov = overlay('flow-overlay');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'flow-svg');
    svg.setAttribute('viewBox', `0 0 ${STAGE_W} ${STAGE_H}`);
    const stage = h('div', { class: 'flow-stage' }, svg);
    const tools = h('div', { class: 'ov-tools' });
    const doneBtn = h('button', { class: 'btn primary', type: 'button', text: 'Done' });
    const cancelBtn = h('button', { class: 'btn', type: 'button', text: 'Cancel' });
    const hintText = h('span', { class: 'flow-hint-text' });
    const hintActs = h('span', { class: 'flow-hint-acts' });
    const hint = h('div', { class: 'flow-hint' }, hintText, hintActs);
    ov.append(h('div', { class: 'ov-head' }, cancelBtn, h('span', { class: 'ov-title', text: 'Flowchart' }), doneBtn), tools, stage, hint);

    const byId = () => Object.fromEntries(data.nodes.map(n => [n.id, n]));
    const node = id => data.nodes.find(n => n.id === id);

    function snapshot() {
      history.push(JSON.stringify(data));
      if (history.length > 100) history.shift();
      future.length = 0;
      changed = true;
    }
    function restore(json) {
      const d = JSON.parse(json);
      data.nodes = d.nodes; data.edges = d.edges;
      if (sel && !(sel.kind === 'node' ? node(sel.id) : data.edges.find(e => e.id === sel.id))) sel = null;
      render();
    }

    function render() {
      svg.setAttribute('width', STAGE_W * zoom);
      svg.setAttribute('height', STAGE_H * zoom);
      let s = drawAll(data, sel);
      if (sel && sel.kind === 'node') {
        const n = node(sel.id);
        if (n) {
          const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
          for (const [hx, hy, dir] of [[cx, n.y, 'n'], [n.x + n.w, cy, 'e'], [cx, n.y + n.h, 's'], [n.x, cy, 'w']]) {
            s += `<circle class="fl-handle" data-handle="${dir}" cx="${hx}" cy="${hy}" r="${9 / Math.min(zoom, 1)}"/>`;
          }
          s += `<rect class="fl-resize" data-resize="1" x="${n.x + n.w - 7}" y="${n.y + n.h - 7}" width="14" height="14" rx="3"/>`;
        }
      }
      if (connectFrom) {
        const n = node(connectFrom);
        if (n) s += `<rect class="fl-source" x="${n.x - 5}" y="${n.y - 5}" width="${n.w + 10}" height="${n.h + 10}" rx="10"/>`;
      }
      if (dragLink) s += `<line class="fl-temp" x1="${dragLink.x1}" y1="${dragLink.y1}" x2="${dragLink.x2}" y2="${dragLink.y2}"/>`;
      svg.innerHTML = s;
      updateTools();
    }

    function svgPoint(e) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const m = svg.getScreenCTM();
      const p = m ? pt.matrixTransform(m.inverse()) : { x: 0, y: 0 };
      return { x: p.x, y: p.y };
    }
    function nodeAt(x, y, exclude) {
      for (let i = data.nodes.length - 1; i >= 0; i--) {
        const n = data.nodes[i];
        if (n.id !== exclude && x >= n.x - 6 && x <= n.x + n.w + 6 && y >= n.y - 6 && y <= n.y + n.h + 6) return n;
      }
      return null;
    }
    const snap = v => Math.round(v / GRID) * GRID;

    function visibleCenter() {
      return {
        x: (stage.scrollLeft + stage.clientWidth / 2) / zoom,
        y: (stage.scrollTop + stage.clientHeight / 2) / zoom
      };
    }

    function addEdge(from, to, label = '') {
      if (from === to) return null;
      if (data.edges.some(e => e.from === from && e.to === to)) return null;
      const e = { id: uid('e'), from, to, label };
      data.edges.push(e);
      return e;
    }

    // An arrow leaving a decision usually needs a "Yes" / "No" label:
    // select it, so the label buttons appear straight away.
    function afterNewEdge(e) {
      if (e && node(e.from)?.type === 'decision') sel = { kind: 'edge', id: e.id };
    }

    function setLabel(e, text) {
      if (!e || (e.label || '') === text) return;
      snapshot();
      e.label = text;
      render();
    }

    async function addShape(type) {
      const def = SHAPES[type];
      snapshot();
      const n = { id: uid('f'), type, w: def.w, h: def.h, text: def.text, fill: type === 'decision' ? '#fef9c3' : type === 'terminal' ? '#e0f2fe' : '#ffffff' };
      const prev = sel && sel.kind === 'node' ? node(sel.id) : null;
      if (prev) {
        n.x = snap(prev.x + prev.w / 2 - n.w / 2);
        n.y = snap(prev.y + prev.h + 60);
        let guard = 0;
        while (data.nodes.some(o => Math.abs(o.x - n.x) < 40 && Math.abs(o.y - n.y) < 40) && guard++ < 20) n.x += snap(n.w + 40);
      } else {
        const c = visibleCenter();
        n.x = snap(c.x - n.w / 2);
        n.y = snap(c.y - n.h / 2);
        let guard = 0;
        while (data.nodes.some(o => Math.abs(o.x - n.x) < 30 && Math.abs(o.y - n.y) < 30) && guard++ < 20) { n.x += 30; n.y += 30; }
      }
      n.x = clamp(n.x, 0, STAGE_W - n.w); n.y = clamp(n.y, 0, STAGE_H - n.h);
      data.nodes.push(n);
      if (prev) addEdge(prev.id, n.id);
      sel = { kind: 'node', id: n.id };
      render();
      scrollIntoView(n);
      if (type !== 'circle') await editText(n, true);
    }

    async function editText(n, fresh = false) {
      const v = await promptText({ title: fresh ? 'Text for the new shape' : 'Edit text', value: n.text, multiline: true, okLabel: 'Save', hint: 'Ctrl+Enter also saves.' });
      if (v === null) return;
      if (!fresh) snapshot();
      n.text = v.trim();
      fitHeight(n);
      changed = true;
      render();
    }

    async function editLabel(e) {
      const v = await promptText({ title: 'Arrow label', label: 'For example "Yes" or "No"', value: e.label || '', okLabel: 'Save' });
      if (v === null) return;
      snapshot();
      e.label = v.trim();
      render();
    }

    function scrollIntoView(n) {
      const x = n.x * zoom, y = n.y * zoom;
      if (x < stage.scrollLeft || x + n.w * zoom > stage.scrollLeft + stage.clientWidth) stage.scrollLeft = x - stage.clientWidth / 2 + n.w * zoom / 2;
      if (y < stage.scrollTop || y + n.h * zoom > stage.scrollTop + stage.clientHeight) stage.scrollTop = y - stage.clientHeight / 2 + n.h * zoom / 2;
    }

    function deleteSelected() {
      if (!sel) return;
      snapshot();
      if (sel.kind === 'node') {
        data.nodes = data.nodes.filter(n => n.id !== sel.id);
        data.edges = data.edges.filter(e => e.from !== sel.id && e.to !== sel.id);
      } else {
        data.edges = data.edges.filter(e => e.id !== sel.id);
      }
      sel = null;
      render();
    }

    function fit() {
      if (!data.nodes.length) return;
      const b = contentBounds(data);
      const w = b.x1 - b.x0 + 80, ht = b.y1 - b.y0 + 80;
      zoom = clamp(Math.min(stage.clientWidth / w, stage.clientHeight / ht), 0.35, 1.5);
      render();
      stage.scrollLeft = (b.x0 - 40) * zoom;
      stage.scrollTop = (b.y0 - 40) * zoom;
    }
    function setZoom(z) {
      const c = visibleCenter();
      zoom = clamp(z, 0.35, 2);
      render();
      stage.scrollLeft = c.x * zoom - stage.clientWidth / 2;
      stage.scrollTop = c.y * zoom - stage.clientHeight / 2;
    }

    // ---- Pointer interaction ----
    let drag = null, dragLink = null, pan = null, lastTap = { t: 0, key: '' };

    // A box opened by a double-tap must not be closed again by the "click"
    // that a touch screen sends when the finger lifts (it lands on the box's backdrop).
    function swallowNextClick() {
      const stop = ev => { ev.preventDefault(); ev.stopPropagation(); cleanup(); };
      const cleanup = () => { document.removeEventListener('click', stop, true); clearTimeout(timer); };
      const timer = setTimeout(cleanup, 700);
      document.addEventListener('click', stop, true);
    }

    svg.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      const p = svgPoint(e);
      const t = e.target;
      const handle = t.closest?.('[data-handle]');
      const resize = t.closest?.('[data-resize]');
      const ng = t.closest?.('[data-node]');
      const eg = t.closest?.('[data-edge]');
      try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const key = ng ? 'n' + ng.dataset.node : eg ? 'e' + eg.dataset.edge : '';
      const now = Date.now();
      const dbl = key && lastTap.key === key && now - lastTap.t < 380;
      lastTap = { t: now, key };

      if (handle && sel?.kind === 'node') {
        const n = node(sel.id);
        dragLink = { from: n.id, x1: n.x + n.w / 2, y1: n.y + n.h / 2, x2: p.x, y2: p.y, id: e.pointerId };
        render();
        return;
      }
      if (resize && sel?.kind === 'node') {
        const n = node(sel.id);
        snapshot();
        drag = { mode: 'resize', id: n.id, sx: p.x, sy: p.y, w: n.w, h: n.h, pid: e.pointerId };
        return;
      }
      if (ng) {
        const id = ng.dataset.node;
        if (connectMode) {
          if (!connectFrom) connectFrom = id;
          else if (connectFrom !== id) {
            snapshot();
            const ne = addEdge(connectFrom, id);
            connectFrom = id;
            sel = { kind: 'node', id };
            afterNewEdge(ne);
            render();
            return;
          }
          sel = { kind: 'node', id };
          render();
          return;
        }
        if (dbl) { const n = node(id); if (n) { swallowNextClick(); editText(n); } return; }
        sel = { kind: 'node', id };
        const n = node(id);
        drag = { mode: 'move', id, dx: p.x - n.x, dy: p.y - n.y, moved: false, pid: e.pointerId, start: JSON.stringify(data) };
        render();
        return;
      }
      if (eg) {
        const ed = data.edges.find(x => x.id === eg.dataset.edge);
        sel = { kind: 'edge', id: eg.dataset.edge };
        render();
        if (dbl && ed) { swallowNextClick(); editLabel(ed); }
        return;
      }
      // empty space: deselect and pan
      sel = null; connectFrom = null;
      pan = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop, pid: e.pointerId };
      render();
    });

    svg.addEventListener('pointermove', e => {
      if (pan && e.pointerId === pan.pid) {
        stage.scrollLeft = pan.sl - (e.clientX - pan.x);
        stage.scrollTop = pan.st - (e.clientY - pan.y);
        return;
      }
      const p = svgPoint(e);
      if (dragLink && e.pointerId === dragLink.id) {
        dragLink.x2 = p.x; dragLink.y2 = p.y;
        render();
        return;
      }
      if (!drag || e.pointerId !== drag.pid) return;
      const n = node(drag.id);
      if (!n) return;
      if (drag.mode === 'move') {
        const nx = clamp(snap(p.x - drag.dx), 0, STAGE_W - n.w), ny = clamp(snap(p.y - drag.dy), 0, STAGE_H - n.h);
        if (nx !== n.x || ny !== n.y) { n.x = nx; n.y = ny; drag.moved = true; render(); }
      } else {
        n.w = clamp(snap(drag.w + p.x - drag.sx), 40, 800);
        n.h = clamp(snap(drag.h + p.y - drag.sy), 30, 600);
        render();
      }
    });

    function endDrag(e) {
      if (pan && e.pointerId === pan.pid) { pan = null; return; }
      if (dragLink && e.pointerId === dragLink.id) {
        const p = svgPoint(e);
        const target = nodeAt(p.x, p.y, dragLink.from);
        const from = dragLink.from;
        dragLink = null;
        if (target) { snapshot(); afterNewEdge(addEdge(from, target.id)); }
        render();
        return;
      }
      if (drag && e.pointerId === drag.pid) {
        if (drag.mode === 'move' && drag.moved) {
          history.push(drag.start); future.length = 0; changed = true;
        }
        drag = null;
        render();
      }
    }
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);

    // ---- Tool bar ----
    const tb = (ic, label, title, onclick) => {
      const b = h('button', { class: 'tool-btn', type: 'button', title, onclick });
      b.innerHTML = icon(ic, 20) + (label ? `<span>${label}</span>` : '');
      return b;
    };
    const shapeBtns = Object.entries(SHAPES).map(([k, d]) => tb(d.icon, d.label, `Add ${d.label.toLowerCase()}${'' }`, () => addShape(k)));
    const connectBtn = tb('arrow', 'Connect', 'Connect shapes: tap one shape, then another', () => {
      connectMode = !connectMode;
      connectFrom = connectMode && sel?.kind === 'node' ? sel.id : null;
      render();
    });
    const textBtn = tb('type', 'Edit text', 'Edit text of the selected shape or arrow', () => {
      if (!sel) return;
      if (sel.kind === 'node') editText(node(sel.id));
      else editLabel(data.edges.find(e => e.id === sel.id));
    });
    const colorBtn = tb('dot', 'Colour', 'Shape colour', () => {
      if (sel?.kind !== 'node') return;
      menu(colorBtn, FILLS.map(c => ({ label: c === '#ffffff' ? 'White' : c, swatch: c, onClick: () => { snapshot(); node(sel.id).fill = c; render(); } })));
    });
    const delBtn = tb('trash', 'Delete', 'Delete selected (Delete key)', deleteSelected);
    const undoBtn = tb('undo', '', 'Undo', () => { if (history.length) { future.push(JSON.stringify(data)); restore(history.pop()); } });
    const redoBtn = tb('redo', '', 'Redo', () => { if (future.length) { history.push(JSON.stringify(data)); restore(future.pop()); } });
    const zoomOut = tb('zoomOut', '', 'Zoom out', () => setZoom(zoom / 1.25));
    const zoomIn = tb('zoomIn', '', 'Zoom in', () => setZoom(zoom * 1.25));
    const fitBtn = tb('fit', '', 'Fit to screen', fit);
    tools.append(
      h('div', { class: 'tool-group' }, ...shapeBtns),
      h('div', { class: 'tool-group' }, connectBtn, textBtn, colorBtn, delBtn),
      h('div', { class: 'tool-group' }, undoBtn, redoBtn, zoomOut, zoomIn, fitBtn)
    );

    function updateTools() {
      connectBtn.classList.toggle('active', connectMode);
      textBtn.disabled = !sel;
      colorBtn.disabled = sel?.kind !== 'node';
      delBtn.disabled = !sel;
      undoBtn.disabled = !history.length;
      redoBtn.disabled = !future.length;
      textBtn.querySelector('span').textContent = sel?.kind === 'edge' ? 'Arrow label' : 'Edit text';
      hintText.textContent = connectMode
        ? (connectFrom ? 'Now tap the shape the arrow should point to. Tap Connect again when finished.' : 'Tap the shape the arrow should start from.')
        : sel?.kind === 'node'
          ? 'Drag the shape to move it (or use the arrow keys). Drag a blue dot onto another shape to draw an arrow. Double-tap to edit text.'
          : sel?.kind === 'edge' ? 'Arrow label:'
            : data.nodes.length ? 'Tap a shape to select it, then drag it to move it. Tap an arrow to give it a label.'
              : 'Add a shape to begin.';
      // Quick label buttons for the selected arrow.
      hintActs.replaceChildren();
      const ed = sel?.kind === 'edge' && !connectMode ? data.edges.find(x => x.id === sel.id) : null;
      if (ed) {
        const qb = (label, on, cls = '') => h('button', { class: `btn sm ${cls}`, type: 'button', text: label, onclick: on });
        for (const word of ['Yes', 'No']) {
          const b = qb(word, () => setLabel(ed, word), (ed.label || '') === word ? 'primary' : '');
          hintActs.append(b);
        }
        hintActs.append(qb('Other text…', () => editLabel(ed)));
        if (ed.label) hintActs.append(qb('Remove label', () => setLabel(ed, ''), 'ghost'));
      }
    }

    const onKey = e => {
      if (document.querySelector('dialog[open]')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteSelected(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? redoBtn : undoBtn).click(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redoBtn.click(); }
      else if (e.key === 'Enter' && sel) { e.preventDefault(); textBtn.click(); }
      else if (e.key.startsWith('Arrow') && sel?.kind === 'node') {
        // Move the selected shape: one grid step, or five with Shift.
        e.preventDefault();
        const n = node(sel.id);
        const d = GRID * (e.shiftKey ? 5 : 1);
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
        if (!e.repeat) snapshot(); else changed = true;
        n.x = clamp(n.x + dx, 0, STAGE_W - n.w);
        n.y = clamp(n.y + dy, 0, STAGE_H - n.h);
        render();
      }
      else if (e.key === 'Escape') { sel = null; connectMode = false; connectFrom = null; render(); }
    };
    document.addEventListener('keydown', onKey);

    function finish(result) {
      document.removeEventListener('keydown', onKey);
      ov.closeOverlay();
      resolve(result);
    }
    doneBtn.onclick = () => finish(changed || !initial ? { v: 1, nodes: data.nodes, edges: data.edges.filter(e => node(e.from) && node(e.to)) } : null);
    cancelBtn.onclick = async () => {
      if (changed && !(await confirmBox({ title: 'Discard changes?', message: 'Your changes to this flowchart will be lost.', okLabel: 'Discard', danger: true }))) return;
      finish(null);
    };

    render();
    requestAnimationFrame(() => {
      if (data.nodes.length) fit();
      else {
        stage.scrollLeft = (STAGE_W / 2) * zoom - stage.clientWidth / 2;
        stage.scrollTop = 200 * zoom;
        const c = visibleCenter();
        data.nodes.push({ id: uid('f'), type: 'terminal', x: snap(c.x - 75), y: snap(220), w: 150, h: 56, text: 'Start', fill: '#e0f2fe' });
        sel = { kind: 'node', id: data.nodes[0].id };
        render();
      }
    });
  });
}
