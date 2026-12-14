// Share a note with other apps, and Markdown export.

import { h, download, slug } from './util.js';
import { icon } from './icons.js';
import { modal, toast } from './ui.js';

const copy = (text, what) => navigator.clipboard?.writeText(text)
  .then(() => toast(`${what} copied.`))
  .catch(() => toast('Could not copy. Select the text and copy it yourself.'));

function shareFile(name, text, title) {
  const file = new File([text], name, { type: 'text/plain' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    return navigator.share({ files: [file], title }).catch(e => { if (e.name !== 'AbortError') toast('Sharing did not work on this device.'); });
  }
  download(name, new Blob([text], { type: 'text/markdown' }));
  toast('This device cannot share files, so the file was downloaded instead.');
  return Promise.resolve();
}

export function openShareDialog({ title, text, markdown }) {
  const name = `${slug(title || 'note')}.md`;
  const canShare = !!navigator.share;
  const row = (ic, label, hint, fn) => h('button', { class: 'share-row', type: 'button', onclick: fn },
    h('span', { class: 'share-ic', html: icon(ic, 20) }),
    h('span', { class: 'share-txt' }, h('strong', { text: label }), h('span', { class: 'hint', text: hint })));
  let close = () => {};
  const done = fn => () => { fn(); close(); };
  const body = h('div', { class: 'share-list' },
    canShare ? row('share', 'Share to an app', 'Mail, messages, WhatsApp, OneNote… whatever this device offers', done(() => {
      navigator.share({ title: title || 'Note', text }).catch(e => { if (e.name !== 'AbortError') toast('Sharing did not work on this device.'); });
    })) : null,
    row('fileText', 'Share as a Markdown file', canShare ? 'Sends a .md file to another app' : 'Downloads a .md file', done(() => shareFile(name, markdown, title))),
    row('mail', 'Email', 'Opens your email app with the note text', done(() => {
      const body = text.length > 1800 ? text.slice(0, 1800) + '\n…' : text;
      location.href = `mailto:?subject=${encodeURIComponent(title || 'Note')}&body=${encodeURIComponent(body)}`;
    })),
    row('copy', 'Copy text', 'Paste it anywhere', done(() => copy(text, 'Note text'))),
    row('fileText', 'Copy as Markdown', 'For apps that understand Markdown', done(() => copy(markdown, 'Markdown'))));
  modal({
    title: 'Share note', body, actions: [],
    onOpen: (dlg, c) => { close = () => c(null); }
  });
}

export function openMarkdownDialog({ title, markdown }) {
  const name = `${slug(title || 'note')}.md`;
  const area = h('textarea', { class: 'input md-preview', readonly: true, rows: 14 });
  area.value = markdown;
  modal({
    title: 'Markdown', wide: true,
    body: h('div', null, h('p', { class: 'hint', text: 'Your note in Markdown format. Pictures and attachments are links to Google Drive; flowcharts become Mermaid diagrams.' }), area),
    actions: [
      { label: 'Close', value: null },
      { label: 'Download .md', value: () => { download(name, new Blob([markdown], { type: 'text/markdown' })); return null; } },
      ...(navigator.share ? [{ label: 'Share', value: () => { shareFile(name, markdown, title); return null; } }] : []),
      { label: 'Copy', primary: true, value: () => { copy(markdown, 'Markdown'); return null; } }
    ]
  });
}
