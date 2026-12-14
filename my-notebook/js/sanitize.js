// Cleans HTML before it goes into a note, so pasted web content can't run
// scripts or bring in odd styling.

import { FORMAT_CHECKS } from './format.js';

const ALLOWED = new Set(['P', 'DIV', 'BR', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'SUB', 'SUP',
  'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'A', 'IMG', 'TABLE', 'THEAD', 'TBODY',
  'TFOOT', 'TR', 'TH', 'TD', 'HR', 'FIGURE', 'FIGCAPTION', 'MARK', 'FONT', 'CAPTION']);

const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'HEAD',
  'TITLE', 'META', 'LINK', 'BUTTON', 'SELECT', 'TEXTAREA', 'INPUT', 'FORM', 'VIDEO', 'AUDIO', 'CANVAS', 'DIALOG', 'FRAME', 'FRAMESET']);

const OUR_DATA = new Set(['data-file', 'data-acct', 'data-local', 'data-yt', 'data-ink', 'data-flow', 'data-checked', 'data-size',
  'data-note', 'data-formula', 'data-hr-style', 'data-hr-width', 'data-hr-color', 'data-map-q', 'data-map-z', 'data-map-url',
  'data-name', 'data-mime', 'data-tone', 'data-emoji', 'data-icon', 'data-rid', 'data-at', 'data-allday', 'data-repeat',
  'data-done', 'data-title', ...Object.keys(FORMAT_CHECKS)]);
const BLOCK_TYPES = ['nb-ink', 'nb-flow', 'nb-video', 'nb-map', 'nb-file'];
const DATA_CHECK = {
  'data-hr-color': v => /^(#[0-9a-f]{3,8})?$/i.test(v),
  'data-hr-style': v => /^(solid|dashed|dotted|double)$/.test(v),
  'data-hr-width': v => /^\d{1,2}$/.test(v),
  'data-emoji': v => v.length <= 16,
  'data-tone': v => /^[a-z]{1,12}$/.test(v),
  'data-icon': v => /^[A-Za-z]{1,24}$/.test(v),
  'data-map-url': v => /^https:\/\//i.test(v),
  ...FORMAT_CHECKS
};
const dataOk = (n, v) => !DATA_CHECK[n] || DATA_CHECK[n](v);
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i;

function cleanStyle(value) {
  const out = [];
  for (const decl of value.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if ((prop === 'color' || prop === 'background-color') && COLOR_RE.test(val)) out.push(`${prop}: ${val}`);
    else if (prop === 'text-align' && /^(left|right|center|justify)$/i.test(val)) out.push(`${prop}: ${val}`);
  }
  return out.join('; ');
}

// When pasting from web pages / Word / Google Docs, keep bold/italic/underline
// that were expressed as CSS by wrapping in the matching tag.
function convertPastedStyle(el) {
  const st = el.getAttribute('style') || '';
  const doc = el.ownerDocument;
  let node = el;
  const wrap = tag => { const w = doc.createElement(tag); while (node.firstChild) w.append(node.firstChild); node.append(w); };
  if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(st) && !/^(B|STRONG|H\d|TH)$/.test(el.tagName)) wrap('b');
  if (/font-style\s*:\s*italic/i.test(st)) wrap('i');
  if (/text-decoration[^;]*underline/i.test(st)) wrap('u');
  if (/text-decoration[^;]*line-through/i.test(st)) wrap('s');
}

// Same content must always give the same text, whatever order the browser kept attributes in.
function sortAttributes(el) {
  if (el.attributes.length < 2) return;
  const attrs = [...el.attributes].map(a => [a.name, a.value]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (const [n] of attrs) el.removeAttribute(n);
  for (const [n, v] of attrs) el.setAttribute(n, v);
}

function cleanBlock(fig) {
  // Our own blocks (handwriting, flowchart, video): keep only the data, the
  // editor rebuilds the visible part when the note opens.
  const cls = [...fig.classList].filter(c => /^nb-[a-z0-9-]+$/.test(c));
  const keep = {};
  for (const a of OUR_DATA) if (fig.hasAttribute(a) && dataOk(a, fig.getAttribute(a))) keep[a] = fig.getAttribute(a);
  for (const a of [...fig.attributes]) fig.removeAttribute(a.name);
  fig.setAttribute('class', cls.join(' '));
  for (const [k, v] of Object.entries(keep)) fig.setAttribute(k, v);
  sortAttributes(fig);
  fig.innerHTML = '';
}

function clean(node, paste) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 8) { child.remove(); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toUpperCase();
    if (DROP.has(tag)) { child.remove(); continue; }
    if (tag === 'FIGURE' && BLOCK_TYPES.some(c => child.classList.contains(c))) { cleanBlock(child); continue; }
    if (!ALLOWED.has(tag)) {
      if (/^H[56]$/.test(tag)) {
        const h3 = child.ownerDocument.createElement('h3');
        while (child.firstChild) h3.append(child.firstChild);
        child.replaceWith(h3);
        clean(h3, paste);
        continue;
      }
      clean(child, paste);
      child.replaceWith(...child.childNodes);
      continue;
    }
    if (paste && child.hasAttribute('style')) convertPastedStyle(child);

    for (const attr of [...child.attributes]) {
      const n = attr.name.toLowerCase();
      const v = attr.value;
      let keep = false;
      if (n === 'href' && tag === 'A') keep = /^(https?:|mailto:|tel:)/i.test(v.trim());
      else if (n === 'src' && tag === 'IMG') keep = /^https:/i.test(v) || /^data:image\/(png|jpe?g|gif|webp|bmp)/i.test(v);
      else if (n === 'alt' || n === 'title') keep = true;
      else if ((n === 'colspan' || n === 'rowspan') && /^\d{1,2}$/.test(v)) keep = true;
      else if (n === 'start' && tag === 'OL') keep = /^\d{1,4}$/.test(v);
      else if (n === 'class') {
        const cls = v.split(/\s+/).filter(c => /^nb-[a-z0-9-]+$/.test(c));
        if (cls.length) { child.setAttribute('class', cls.join(' ')); continue; }
      } else if (OUR_DATA.has(n)) keep = dataOk(n, v);
      else if (n === 'style' && !paste) {
        const s = cleanStyle(v);
        if (s) { child.setAttribute('style', s); continue; }
      } else if (n === 'color' && tag === 'FONT' && !paste) keep = COLOR_RE.test(v);
      if (!keep) child.removeAttribute(attr.name);
    }
    if (tag === 'A') { child.setAttribute('target', '_blank'); child.setAttribute('rel', 'noopener noreferrer'); }
    if (tag === 'IMG') {
      // Our images (Drive / pending upload) get their picture filled in later.
      const ours = child.hasAttribute('data-file') || child.hasAttribute('data-local');
      if (ours) { child.removeAttribute('src'); child.classList.add('nb-img'); }
      else if (!child.hasAttribute('src')) { child.remove(); continue; }
    }
    if (paste && tag === 'FONT') {
      // Text copied inside the app keeps its size and font; anything else is unwrapped.
      if (child.hasAttribute('data-fs') || child.hasAttribute('data-ff')) {
        const span = child.ownerDocument.createElement('span');
        for (const a of ['data-ff', 'data-fs']) if (child.hasAttribute(a)) span.setAttribute(a, child.getAttribute(a));
        while (child.firstChild) span.append(child.firstChild);
        child.replaceWith(span);
        clean(span, paste);
        continue;
      }
      clean(child, paste); child.replaceWith(...child.childNodes); continue;
    }
    sortAttributes(child);
    clean(child, paste);
  }
}

export function sanitizeHtml(html, { paste = false } = {}) {
  const doc = new DOMParser().parseFromString(`<!DOCTYPE html><body>${html || ''}</body>`, 'text/html');
  clean(doc.body, paste);
  return doc.body.innerHTML;
}
