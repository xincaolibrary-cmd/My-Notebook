// Fonts, text sizes, bullet styles, list numbering and indents (added in 1.2).
// Everything is stored as small data-* attributes so notes stay clean HTML and
// sync the same way on every device.

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];

// [key, name shown, CSS font stack]. A device that lacks a font uses the next one in the stack.
export const FONTS = [
  ['arial', 'Arial', 'Arial, Helvetica, "Liberation Sans", Roboto, sans-serif'],
  ['calibri', 'Calibri', 'Calibri, Carlito, "Segoe UI", Roboto, sans-serif'],
  ['verdana', 'Verdana', 'Verdana, Geneva, "DejaVu Sans", sans-serif'],
  ['trebuchet', 'Trebuchet MS', '"Trebuchet MS", "Lucida Grande", "Lucida Sans", sans-serif'],
  ['impact', 'Impact', 'Impact, Haettenschweiler, "Arial Narrow Bold", "Arial Black", sans-serif'],
  ['times', 'Times New Roman', '"Times New Roman", Times, "Liberation Serif", "Noto Serif", serif'],
  ['georgia', 'Georgia', 'Georgia, "Noto Serif", "Droid Serif", serif'],
  ['garamond', 'Garamond', 'Garamond, "EB Garamond", "Palatino Linotype", Palatino, "Book Antiqua", serif'],
  ['courier', 'Courier New', '"Courier New", Courier, "Liberation Mono", monospace'],
  ['consolas', 'Consolas', 'Consolas, Menlo, "Roboto Mono", "Droid Sans Mono", monospace'],
  ['comic', 'Comic Sans MS', '"Comic Sans MS", "Comic Neue", "Chalkboard SE", "Comic Sans", cursive'],
  ['hand', 'Handwriting', '"Segoe Print", "Bradley Hand", "Ink Free", "Segoe Script", "Dancing Script", cursive'],
  ['yahei', 'Microsoft YaHei 微软雅黑', '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Noto Sans CJK SC", sans-serif'],
  ['song', 'SimSun 宋体', 'SimSun, "Songti SC", STSong, "Noto Serif SC", "Noto Serif CJK SC", serif'],
  ['kai', 'KaiTi 楷体', 'KaiTi, STKaiti, "Kaiti SC", "AR PL UKai CN", serif']
];
export const fontByKey = k => FONTS.find(f => f[0] === k) || null;

// [key, name, symbol shown in the menu, CSS list-style-type]
export const BULLETS = [
  ['disc', 'Dot', '●', 'disc'],
  ['circle', 'Circle', '○', 'circle'],
  ['square', 'Square', '■', 'square'],
  ['diamond', 'Diamond', '◆', '"\\25C6\\2002"'],
  ['dash', 'Dash', '–', '"\\2013\\2002"'],
  ['arrow', 'Arrow', '➤', '"\\27A4\\2002"'],
  ['arrow2', 'Thin arrow', '→', '"\\2192\\2002"'],
  ['chevron', 'Chevron', '›', '"\\203A\\2002"'],
  ['triangle', 'Triangle', '▸', '"\\25B8\\2002"'],
  ['tick', 'Tick', '✓', '"\\2713\\2002"'],
  ['check', 'Bold tick', '✔︎', '"\\2714\\FE0E\\2002"'],
  ['cross', 'Cross', '✗', '"\\2717\\2002"'],
  ['star', 'Star', '★', '"\\2605\\2002"'],
  ['star2', 'Outline star', '☆', '"\\2606\\2002"'],
  ['heart', 'Heart', '♥︎', '"\\2665\\FE0E\\2002"'],
  ['sparkle', 'Sparkle', '✦', '"\\2726\\2002"']
];

// [key, name, light theme colour, dark theme colour]; '' = same colour as the text
export const LIST_COLORS = [
  ['', 'Automatic', '', ''],
  ['red', 'Red', '#d93025', '#f28b82'],
  ['orange', 'Orange', '#e8710a', '#fcad70'],
  ['gold', 'Gold', '#d39e00', '#fdd663'],
  ['green', 'Green', '#188038', '#81c995'],
  ['teal', 'Teal', '#0b8a87', '#6fd3d0'],
  ['blue', 'Blue', '#1a73e8', '#8ab4f8'],
  ['purple', 'Purple', '#9334e6', '#c58af9'],
  ['pink', 'Pink', '#d01884', '#ff8bcb'],
  ['grey', 'Grey', '#5f6368', '#bdc1c6']
];

export const NUM_FORMATS = [
  ['decimal', '1, 2, 3'],
  ['lower-alpha', 'a, b, c'],
  ['upper-alpha', 'A, B, C'],
  ['lower-roman', 'i, ii, iii'],
  ['upper-roman', 'I, II, III']
];

export const MAX_INDENT = 8;

// Checks used by the sanitizer for the attributes above.
export const FORMAT_CHECKS = {
  'data-fs': v => v === '0' || FONT_SIZES.includes(Number(v)),
  'data-ff': v => v === '0' || !!fontByKey(v),
  'data-bullet': v => BULLETS.some(b => b[0] === v),
  'data-bcolor': v => LIST_COLORS.some(c => c[0] && c[0] === v),
  'data-num': v => NUM_FORMATS.some(n => n[0] === v),
  'data-cont': v => v === '1',
  'data-start': v => /^[1-9]\d{0,3}$/.test(v),
  'data-indent': v => /^[1-8]$/.test(v)
};

export function formatCss() {
  const lines = [];
  // --nb-base is the size of the paragraph/heading a piece of text is in, so
  // "Default size" inside a heading means the heading's own size.
  lines.push('@property --nb-base { syntax: "<length>"; inherits: true; initial-value: 16px; }');
  lines.push('.nb-content, .nb-content :is(p,li,td,th,h1,h2,h3,h4,blockquote,pre,div,figcaption) { --nb-base: 1em; }');
  lines.push(':is(span,font)[data-fs="0"] { font-size: var(--nb-base); }');
  for (const s of FONT_SIZES) lines.push(`:is(span,font)[data-fs="${s}"] { font-size: ${s}pt; }`);
  lines.push(':is(span,font)[data-ff="0"] { font-family: var(--nb-note-font, var(--app-font)); }');
  for (const [k, , stack] of FONTS) lines.push(`:is(span,font)[data-ff="${k}"] { font-family: ${stack}; }`);
  for (const [k, , , type] of BULLETS) lines.push(`.nb-content ul[data-bullet="${k}"] { list-style-type: ${type}; }`);
  for (const [k] of NUM_FORMATS) lines.push(`.nb-content ol[data-num="${k}"] { list-style-type: ${k}; }`);
  lines.push('.nb-content ol ol:not([data-num]) { list-style-type: lower-alpha; }');
  lines.push('.nb-content ol ol ol:not([data-num]) { list-style-type: lower-roman; }');
  const light = [], dark = [];
  for (const [k, , l, d] of LIST_COLORS) {
    if (!k) continue;
    light.push(`--nb-c-${k}: ${l};`);
    dark.push(`--nb-c-${k}: ${d};`);
    lines.push(`.nb-content :is(ul,ol)[data-bcolor="${k}"] > li::marker { color: var(--nb-c-${k}); }`);
  }
  lines.push(`:root { ${light.join(' ')} }`);
  lines.push(`:root[data-theme="dark"] { ${dark.join(' ')} }`);
  lines.push(`@media (prefers-color-scheme: dark) { :root[data-theme="auto"] { ${dark.join(' ')} } }`);
  for (let i = 1; i <= MAX_INDENT; i++) lines.push(`.nb-content [data-indent="${i}"] { margin-left: ${(i * 2.5).toFixed(1)}rem; }`);
  return lines.join('\n');
}

// ---------- Numbered lists ----------
// A list with data-cont carries on from the previous numbered list (same number
// format) in the same place; data-start sets its first number. Lists without
// either start at 1, which keeps notes written before 1.2 exactly as they were.
export function renumberLists(root) {
  const starts = new Map();
  for (const ol of root.querySelectorAll('ol')) {
    let start = 1;
    const ds = parseInt(ol.getAttribute('data-start'), 10);
    if (ds > 0) start = ds;
    else if (ol.hasAttribute('data-cont')) {
      const fmt = ol.getAttribute('data-num') || '';
      let p = ol.previousElementSibling;
      while (p && !(p.tagName === 'OL' && (p.getAttribute('data-num') || '') === fmt)) p = p.previousElementSibling;
      if (p && starts.has(p)) start = starts.get(p) + [...p.children].filter(c => c.tagName === 'LI').length;
    }
    starts.set(ol, start);
    if (start === 1) { if (ol.hasAttribute('start')) ol.removeAttribute('start'); }
    else if (ol.getAttribute('start') !== String(start)) ol.setAttribute('start', String(start));
  }
}

// Split a list so that `li` starts a new list. Returns the new list.
export function splitListAt(li) {
  const list = li.parentElement;
  if (!li.previousElementSibling) return list;
  const rest = list.cloneNode(false);
  for (const a of ['data-start', 'data-cont', 'start']) rest.removeAttribute(a);
  const moving = [];
  for (let x = li; x; x = x.nextElementSibling) moving.push(x);
  rest.append(...moving);
  list.after(rest);
  return rest;
}

// ---------- Indents ----------
const isList = el => !!el && (el.tagName === 'UL' || el.tagName === 'OL');

export function changeIndent(el, d) {
  const cur = parseInt(el.getAttribute('data-indent'), 10) || 0;
  const n = Math.max(0, Math.min(MAX_INDENT, cur + d));
  if (n === cur) return false;
  if (n) el.setAttribute('data-indent', String(n)); else el.removeAttribute('data-indent');
  return true;
}

function listLike(list) {
  const n = list.ownerDocument.createElement(list.tagName);
  if (list.classList.contains('nb-check')) n.className = 'nb-check';
  return n;
}

// Move a list item one level in (dir > 0) or out (dir < 0), like Word.
export function indentListItem(li, dir) {
  const list = li.parentElement;
  if (!isList(list)) return false;
  if (dir > 0) {
    const prev = li.previousElementSibling;
    if (!prev) return changeIndent(list, 1); // first item: indent the whole list
    if (isList(prev)) { prev.append(li); return true; } // older notes kept sub-lists directly in the list
    let sub = isList(prev.lastElementChild) ? prev.lastElementChild : null;
    if (!sub || sub.tagName !== list.tagName) { sub = listLike(list); prev.append(sub); }
    sub.append(li);
    return true;
  }
  const holder = list.parentElement;
  const parentLi = holder && holder.tagName === 'LI' ? holder : null;
  const parentList = parentLi ? parentLi.parentElement : (isList(holder) ? holder : null);
  if (!isList(parentList)) return changeIndent(list, -1);
  // The items after this one stay at their level, now underneath it.
  const after = [];
  for (let x = li.nextElementSibling; x; x = x.nextElementSibling) after.push(x);
  if (after.length) {
    const sub = listLike(list);
    sub.append(...after);
    li.append(sub);
  }
  (parentLi || list).after(li);
  if (!list.children.length) list.remove();
  return true;
}
