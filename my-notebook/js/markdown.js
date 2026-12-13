// Turn a note into Markdown.

import { state } from './store.js';
import { mapOpenUrl, driveFileUrl } from './blocks.js';
import { readReminder, fmtWhen } from './calendar.js';

const esc = s => s.replace(/([\\*_`[\]<>])/g, '\\$1');

function flowToMermaid(data) {
  const q = s => String(s || ' ').replace(/"/g, '#quot;').replace(/\n/g, '<br/>');
  const ids = new Map();
  (data.nodes || []).forEach((n, i) => ids.set(n.id, `n${i + 1}`));
  const lines = ['flowchart TD'];
  for (const n of data.nodes || []) {
    const id = ids.get(n.id), t = q(n.text);
    const shape = { terminal: `(["${t}"])`, decision: `{"${t}"}`, io: `[/"${t}"/]`, circle: `(("${t}"))` }[n.type] || `["${t}"]`;
    lines.push(`  ${id}${shape}`);
  }
  for (const e of data.edges || []) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    lines.push(`  ${ids.get(e.from)} -->${e.label ? `|${q(e.label)}|` : ''} ${ids.get(e.to)}`);
  }
  return lines.join('\n');
}

function inline(node) {
  let out = '';
  for (const c of node.childNodes) {
    if (c.nodeType === 3) { out += esc(c.data.replace(/\s+/g, ' ')); continue; }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName;
    const inner = () => inline(c);
    const wrap = (m, s = inner()) => (s.trim() ? `${m}${s.trim()}${m}${s.endsWith(' ') ? ' ' : ''}` : s);
    if (tag === 'B' || tag === 'STRONG') out += wrap('**');
    else if (tag === 'I' || tag === 'EM') out += wrap('*');
    else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') out += wrap('~~');
    else if (tag === 'CODE') out += '`' + c.textContent + '`';
    else if (tag === 'U') out += `<u>${inner()}</u>`;
    else if (tag === 'BR') out += '  \n';
    else if (tag === 'A') {
      if (c.classList.contains('nb-notelink')) {
        const n = state.notes.get(c.getAttribute('data-note'));
        out += `[[${(n && n.title) || c.textContent.replace(/^@/, '') || 'note'}]]`;
      } else {
        const href = c.getAttribute('href');
        out += href ? `[${inner() || href}](${href})` : inner();
      }
    } else if (tag === 'IMG') {
      const f = c.getAttribute('data-file');
      if (f) out += `![picture](${driveFileUrl(f)})`;
      else if (/^https:/.test(c.getAttribute('src') || '')) out += `![${c.getAttribute('alt') || 'picture'}](${c.getAttribute('src')})`;
      else out += '*(picture)*';
    } else if (tag === 'SPAN' && c.classList.contains('nb-icon')) out += `:${c.getAttribute('data-icon')}:`;
    else if (tag === 'SPAN' && c.classList.contains('nb-reminder')) {
      const r = readReminder(c);
      out += `⏰ ${r.done ? '~~' : ''}${esc(r.title)} (${fmtWhen(r)})${r.done ? '~~ ✓' : ''}`;
    } else out += inner();
  }
  return out;
}

function table(t) {
  const rows = [...t.rows].map(r => [...r.cells].map(c => inline(c).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim() || ' '));
  if (!rows.length) return '';
  const cols = Math.max(...rows.map(r => r.length));
  const norm = rows.map(r => [...r, ...Array(cols - r.length).fill(' ')]);
  const line = r => `| ${r.join(' | ')} |`;
  return [line(norm[0]), line(Array(cols).fill('---')), ...norm.slice(1).map(line)].join('\n');
}

function list(el, depth) {
  const lines = [];
  let i = Number(el.getAttribute('start')) || 1;
  const check = el.classList.contains('nb-check');
  for (const li of el.children) {
    if (li.tagName !== 'LI') continue;
    const marker = el.tagName === 'OL' ? `${i++}.` : '-';
    const box = check ? (li.getAttribute('data-checked') === 'true' ? '[x] ' : '[ ] ') : '';
    const clone = li.cloneNode(true);
    clone.querySelectorAll('ul, ol').forEach(x => x.remove());
    const text = inline(clone).trim();
    lines.push(`${'   '.repeat(depth)}${marker} ${box}${text}`);
    for (const sub of li.children) if (sub.tagName === 'UL' || sub.tagName === 'OL') lines.push(list(sub, depth + 1));
  }
  return lines.join('\n');
}

function blocks(root) {
  const out = [];
  for (const c of root.childNodes) {
    if (c.nodeType === 3) { if (c.data.trim()) out.push(esc(c.data.trim())); continue; }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName;
    if (/^H[1-6]$/.test(tag)) out.push('#'.repeat(Math.min(4, +tag[1])) + ' ' + inline(c).trim());
    else if (tag === 'P') { const t = inline(c).trim(); if (t) out.push(t); }
    else if (tag === 'UL' || tag === 'OL') out.push(list(c, 0));
    else if (tag === 'BLOCKQUOTE') out.push(blocks(c).split('\n').map(l => '> ' + l).join('\n'));
    else if (tag === 'PRE') out.push('```\n' + c.textContent.replace(/\n$/, '') + '\n```');
    else if (tag === 'HR') out.push('---');
    else if (tag === 'TABLE') out.push(table(c));
    else if (tag === 'DIV' && c.classList.contains('nb-table-wrap')) { const t = c.querySelector('table'); if (t) out.push(table(t)); }
    else if (tag === 'DIV' && c.classList.contains('nb-callout')) {
      const body = blocks(c).split('\n');
      body[0] = `${c.getAttribute('data-emoji') || '💡'} ${body[0] || ''}`;
      out.push(body.map(l => '> ' + l).join('\n'));
    } else if (tag === 'FIGURE') {
      if (c.classList.contains('nb-flow')) {
        try { out.push('```mermaid\n' + flowToMermaid(JSON.parse(c.getAttribute('data-flow') || '{}')) + '\n```'); } catch { out.push('*(flowchart)*'); }
      } else if (c.classList.contains('nb-ink')) out.push('*(handwriting – open the note in My Notebook to see it)*');
      else if (c.classList.contains('nb-video')) out.push(`[▶ YouTube video](https://youtu.be/${c.getAttribute('data-yt')})`);
      else if (c.classList.contains('nb-map')) {
        const q = c.getAttribute('data-map-q') || 'Map';
        out.push(`[📍 ${esc(q)}](${mapOpenUrl(q, c.getAttribute('data-map-url') || '')})`);
      } else if (c.classList.contains('nb-file')) {
        const name = c.getAttribute('data-name') || 'file';
        const f = c.getAttribute('data-file');
        out.push(f ? `[📎 ${esc(name)}](${driveFileUrl(f)})` : `📎 ${esc(name)}`);
      }
    } else { const t = blocks(c); if (t.trim()) out.push(t); }
  }
  return out.join('\n\n');
}

export function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  return blocks(doc.body).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function noteToMarkdown(note) {
  const title = (note.title || 'Untitled').trim();
  return `# ${esc(title)}\n\n${htmlToMarkdown(note.html)}`;
}
