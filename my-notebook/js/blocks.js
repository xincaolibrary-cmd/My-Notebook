// Helpers for map, file attachment, callout and divider blocks.

import { escapeHtml, fmtBytes } from './util.js';
import { icon } from './icons.js';

// ---------- Google Maps ----------
// Accepts a place name, an address, "lat,lng" or a Google Maps link.
export function parseMapInput(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    let url;
    try { url = new URL(s); } catch { return null; }
    const hostPath = url.host + url.pathname;
    if (/maps\.app\.goo\.gl|goo\.gl\/maps/.test(hostPath)) return { q: '', z: 15, url: s, short: true };
    if (!/google\.[a-z.]+$/.test(url.host) && !/^maps\./.test(url.host)) return null;
    let q = '';
    let z = 15;
    const place = url.pathname.match(/\/maps\/place\/([^/]+)/);
    if (place) q = decodeURIComponent(place[1].replace(/\+/g, ' '));
    const at = url.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)(?:,(\d+(?:\.\d+)?)z)?/);
    if (at) { if (!q) q = `${at[1]},${at[2]}`; if (at[3]) z = Math.round(+at[3]); }
    q = q || url.searchParams.get('q') || url.searchParams.get('query') || url.searchParams.get('destination') || '';
    if (!q) return null;
    return { q, z, url: s };
  }
  return { q: s, z: 15, url: '' };
}

export const mapEmbedUrl = (q, z = 15) => `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=${z}&output=embed`;
export const mapOpenUrl = (q, url = '') => url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

export function mapBlockHtml(fig) {
  const q = fig.getAttribute('data-map-q') || '';
  const z = Math.max(1, Math.min(21, parseInt(fig.getAttribute('data-map-z'), 10) || 15));
  const url = fig.getAttribute('data-map-url') || '';
  const open = mapOpenUrl(q, url);
  const frame = q
    ? `<div class="nb-map-frame"><iframe src="${escapeHtml(mapEmbedUrl(q, z))}" title="Map of ${escapeHtml(q)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe></div>`
    : '<div class="nb-empty-block">Map preview not available for this link – use “Open in Google Maps”.</div>';
  return `${frame}<figcaption>📍 ${escapeHtml(q || 'Map')} · <a href="${escapeHtml(open)}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a></figcaption>`;
}

// ---------- File attachments ----------
export function fileKind(mime = '', name = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (/word|opendocument\.text|rtf/.test(mime) || ['doc', 'docx', 'odt', 'rtf', 'pages'].includes(ext)) return 'doc';
  if (/sheet|excel|csv/.test(mime) || ['xls', 'xlsx', 'ods', 'csv', 'numbers'].includes(ext)) return 'sheet';
  if (/presentation|powerpoint/.test(mime) || ['ppt', 'pptx', 'odp', 'key'].includes(ext)) return 'slides';
  if (/zip|compressed|tar|rar|7z/.test(mime) || ['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return 'zip';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('text/') || ['txt', 'md', 'json', 'xml', 'html', 'log'].includes(ext)) return 'text';
  return 'file';
}
const KIND_EMOJI = { pdf: '📕', doc: '📘', sheet: '📗', slides: '📙', zip: '🗜️', image: '🖼️', audio: '🎵', video: '🎞️', text: '📄', file: '📎' };
export const canPreview = kind => ['pdf', 'image', 'audio', 'video', 'text'].includes(kind);

export function fileBlockHtml(fig) {
  const name = fig.getAttribute('data-name') || 'File';
  const size = Number(fig.getAttribute('data-size')) || 0;
  const mime = fig.getAttribute('data-mime') || '';
  const kind = fileKind(mime, name);
  const uploaded = fig.hasAttribute('data-file');
  const status = uploaded ? 'Stored in Google Drive' : 'Saved on this device · uploads when you sync';
  return `<div class="nb-file-card">
    <span class="nb-file-ic" aria-hidden="true">${KIND_EMOJI[kind]}</span>
    <span class="nb-file-main"><span class="nb-file-name">${escapeHtml(name)}</span><span class="nb-file-meta">${fmtBytes(size)} · ${status}</span></span>
    <span class="nb-file-acts">
      <button type="button" class="fb-btn" data-act="open">${icon(canPreview(kind) ? 'expand' : 'download', 16)}<span>${canPreview(kind) ? 'Open' : 'Download'}</span></button>
      ${uploaded ? `<button type="button" class="fb-btn" data-act="drive">${icon('external', 16)}<span>Drive</span></button>` : ''}
    </span>
  </div>`;
}

export const driveFileUrl = id => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;

// ---------- Callouts ----------
export const CALLOUTS = [
  { tone: 'yellow', label: 'Key takeaway', emoji: '💡' },
  { tone: 'blue', label: 'Note', emoji: 'ℹ️' },
  { tone: 'orange', label: 'Warning', emoji: '⚠️' },
  { tone: 'red', label: 'Important', emoji: '❗' },
  { tone: 'green', label: 'Tip', emoji: '✅' },
  { tone: 'purple', label: 'Links / navigation', emoji: '🔗' },
  { tone: 'grey', label: 'Plain', emoji: '📌' }
];
export const TONE_COLORS = { yellow: '#eab308', blue: '#3b82f6', orange: '#f97316', red: '#ef4444', green: '#22c55e', purple: '#8b5cf6', grey: '#64748b' };

// ---------- Dividers ----------
export const HR_STYLES = [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']];
export const HR_WIDTHS = [1, 2, 4, 6];
export const HR_COLORS = [['', 'Default'], ['#94a3b8', 'Grey'], ['#1f2937', 'Black'], ['#5b5bd6', 'Purple'], ['#2563eb', 'Blue'], ['#16a34a', 'Green'], ['#ea580c', 'Orange'], ['#dc2626', 'Red']];

export function applyHrStyle(hr) {
  const style = hr.getAttribute('data-hr-style') || 'solid';
  let w = parseInt(hr.getAttribute('data-hr-width'), 10) || 1;
  if (style === 'double') w = Math.max(w, 3);
  const color = hr.getAttribute('data-hr-color') || '';
  hr.style.borderTop = `${w}px ${style} ${color || 'var(--hr)'}`;
}
