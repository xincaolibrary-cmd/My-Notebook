// Settings screen.

import { h, fmtBytes, debounce, uid } from './util.js';
import { icon } from './icons.js';
import { state, on, savePrefs, updateSettings, clientId, DEFAULT_AI } from './store.js';
import { db } from './db.js';
import { modal, confirmBox, toast } from './ui.js';
import { tokenValid, loadGoogleScript, appBaseUrl } from './auth.js';
import { registry, writeAccount, isFull, syncNow, refreshQuota, signOutDevice, NEARLY_FULL_BYTES, syncState } from './sync.js';
import { connectAccount } from './accounts.js';
import { clearImageCache, pendingImageCount } from './images.js';
import { exportBackup, importBackup } from './backup.js';
import { FONTS } from './format.js';

export const APP_VERSION = '1.2.0';

function section(id, title, ...children) {
  return h('section', { class: 'set-section', id: 'set-' + id }, h('h3', { text: title }), ...children);
}

function syncSection(refresh) {
  const box = h('div');
  if (!clientId()) {
    const input = h('input', { class: 'input', placeholder: '1234567890-abc….apps.googleusercontent.com', autocomplete: 'off' });
    box.append(
      h('p', { class: 'note-callout', text: 'Google Drive sync is not set up yet. Follow the setup guide to create your free Google Client ID. The easiest way is to paste it into config.js, so every device gets it. You can also paste it here for this device only.' }),
      h('div', { class: 'field' }, h('label', { text: 'Google Client ID' }), input),
      h('div', { class: 'btn-row' }, h('button', {
        class: 'btn primary', type: 'button', text: 'Save Client ID',
        onclick: async () => {
          const v = input.value.trim();
          if (!/\.apps\.googleusercontent\.com$/.test(v)) { toast('That does not look like a Google Client ID (it ends with .apps.googleusercontent.com).', { type: 'error' }); return; }
          await savePrefs({ clientId: v });
          loadGoogleScript().catch(() => {});
          refresh();
        }
      })),
      h('p', { class: 'hint', text: `Your app's address (needed in the setup guide): ${appBaseUrl()}` })
    );
    return box;
  }

  const reg = registry();
  const list = h('div', { class: 'acct-list' });
  const target = writeAccount();
  for (const email of reg) {
    const a = state.accounts[email];
    const signedIn = tokenValid(email);
    const q = a?.quota;
    const tags = [];
    if (email === reg[0]) tags.push(h('span', { class: 'tag', text: 'Main' }));
    if (email === target) tags.push(h('span', { class: 'tag accent', text: 'New records go here' }));
    if (isFull(email)) tags.push(h('span', { class: 'tag warn', text: 'Nearly full' }));
    let bar = null;
    if (q && q.limit) {
      const pct = Math.min(100, (q.usage / q.limit) * 100);
      bar = h('div', { class: 'quota' },
        h('div', { class: 'quota-bar' }, h('span', { style: { width: pct.toFixed(1) + '%' }, class: pct > 95 ? 'hot' : '' })),
        h('span', { class: 'hint', text: `${fmtBytes(q.usage)} used of ${fmtBytes(q.limit)} · ${fmtBytes(Math.max(0, q.limit - q.usage))} free` }));
    } else if (q && !q.limit) {
      bar = h('span', { class: 'hint', text: `${fmtBytes(q.usage)} used · no storage limit` });
    }
    const action = signedIn
      ? h('span', { class: 'status ok', html: icon('check', 16) + ' Signed in' })
      : h('button', {
        class: 'btn sm', type: 'button', text: a ? 'Sign in again' : 'Sign in on this device',
        onclick: () => connectAccount({ email, purpose: 'connect' })
      });
    list.append(h('div', { class: 'acct' },
      h('div', { class: 'acct-ic', html: icon('user', 20) }),
      h('div', { class: 'acct-main' },
        h('div', { class: 'acct-email' }, h('strong', { text: email }), ...tags),
        bar || h('span', { class: 'hint', text: a ? 'Sign in to see storage use' : 'Not signed in on this device yet' })),
      action));
  }

  box.append(
    reg.length ? list : h('p', { class: 'hint', text: 'No Google account connected yet.' }),
    h('div', { class: 'btn-row' },
      reg.length
        ? h('button', { class: 'btn', type: 'button', html: icon('plus', 16) + ' Add another Google account', onclick: () => connectAccount({ selectAccount: true, purpose: 'add' }) })
        : h('button', { class: 'btn primary', type: 'button', html: icon('cloud', 16) + ' Connect Google Drive', onclick: () => connectAccount({ selectAccount: true, purpose: 'connect' }) }),
      reg.length ? h('button', {
        class: 'btn', type: 'button', html: icon('refresh', 16) + ' Sync now',
        onclick: async () => {
          for (const e of reg) if (tokenValid(e)) await refreshQuota(e).catch(() => {});
          await syncNow();
          refresh();
          toast(syncState.lastError ? 'Sync problem: ' + syncState.lastError : 'Sync finished.', { type: syncState.lastError ? 'error' : '' });
        }
      }) : null),
    h('p', { class: 'hint', text: `Your notes are stored in a folder called "My Notebook" in Google Drive. New records and pictures go to the first account in this list that has more than ${fmtBytes(NEARLY_FULL_BYTES)} free. When it fills up, add another Google account and new records will go there. Older records stay where they are, so keep every account in the list.` })
  );

  const method = h('select', { class: 'input' },
    h('option', { value: 'auto', text: 'Automatic (recommended)' }),
    h('option', { value: 'popup', text: 'Pop-up window' }),
    h('option', { value: 'redirect', text: 'Go to Google and come back (for iPad home-screen app)' }));
  method.value = state.prefs.signIn || 'auto';
  method.onchange = () => savePrefs({ signIn: method.value });
  box.append(
    h('div', { class: 'field' }, h('label', { text: 'How to sign in to Google' }), method,
      h('p', { class: 'hint', text: 'Google sign-ins last about an hour. When it runs out, tap "Sign in to sync". Your notes keep saving on this device in the meantime.' })),
    h('div', { class: 'btn-row' },
      h('button', {
        class: 'btn ghost', type: 'button', text: 'Sign out on this device',
        onclick: async () => { await signOutDevice(); toast('Signed out on this device. Your notes stay here and in Google Drive.'); refresh(); }
      }),
      state.prefs.clientId ? h('button', {
        class: 'btn ghost', type: 'button', text: 'Forget Client ID on this device',
        onclick: async () => { await savePrefs({ clientId: '' }); refresh(); }
      }) : null)
  );
  return box;
}

function aiSection() {
  const box = h('div');
  let tools = (state.settings?.aiTools || []).map(t => ({ ...t }));
  const save = debounce(() => updateSettings({ aiTools: tools.filter(t => t.name.trim() && t.url.trim()) }), 600);
  const list = h('div', { class: 'ai-list' });
  const draw = () => {
    list.innerHTML = '';
    tools.forEach((t, i) => {
      const name = h('input', { class: 'input', value: t.name, placeholder: 'Name', 'aria-label': 'Button name' });
      const url = h('input', { class: 'input', value: t.url, placeholder: 'https://… or app link', 'aria-label': 'Address' });
      const copy = h('input', { type: 'checkbox', checked: !!t.copy });
      name.oninput = () => { t.name = name.value; save(); };
      url.oninput = () => { t.url = url.value; save(); };
      copy.onchange = () => { t.copy = copy.checked; save(); };
      const mv = (d) => { const j = i + d; if (j < 0 || j >= tools.length) return; [tools[i], tools[j]] = [tools[j], tools[i]]; draw(); save(); };
      list.append(h('div', { class: 'ai-row' },
        name, url,
        h('label', { class: 'check-row', title: 'Copy the note (or selected text) before opening' }, copy, h('span', { text: 'Copy note' })),
        h('div', { class: 'ai-row-btns' },
          h('button', { class: 'icon-btn sm', type: 'button', title: 'Move up', html: '↑', onclick: () => mv(-1) }),
          h('button', { class: 'icon-btn sm', type: 'button', title: 'Move down', html: '↓', onclick: () => mv(1) }),
          h('button', { class: 'icon-btn sm', type: 'button', title: 'Remove', html: icon('x', 16), onclick: () => { tools.splice(i, 1); draw(); save(); } }))));
    });
  };
  draw();
  box.append(
    h('p', { class: 'hint', text: 'These buttons appear under "AI" in every note. Each one opens a web page or app. With "Copy note" ticked, the note (or the text you selected) is copied first, so you can paste it straight in.' }),
    list,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', html: icon('plus', 16) + ' Add button', onclick: () => { tools.push({ id: uid('ai'), name: '', url: 'https://', copy: true }); draw(); } }),
      h('button', { class: 'btn ghost', type: 'button', text: 'Reset to defaults', onclick: () => { tools = DEFAULT_AI.map(t => ({ ...t })); draw(); save(); } })),
    h('p', { class: 'hint', text: 'Tip: put {text} in the address to send the text directly, for example https://www.perplexity.ai/search?q={text}. Installed apps open when their web link is set up to open the app.' })
  );
  return box;
}

async function picturesSection(refresh) {
  const pending = await pendingImageCount();
  const cache = h('input', { type: 'checkbox', checked: !!state.prefs.cacheImages });
  cache.onchange = () => savePrefs({ cacheImages: cache.checked });
  return h('div', null,
    h('label', { class: 'check-row' }, cache, h('span', { text: 'Keep a copy of pictures on this device so they show without internet' })),
    h('p', { class: 'hint', text: 'Off by default: pictures live in your Google Drive and load when you open a note.' }),
    pending ? h('p', { class: 'note-callout', text: `${pending} picture${pending > 1 ? 's are' : ' is'} waiting to upload to Google Drive.` }) : null,
    h('div', { class: 'btn-row' }, h('button', {
      class: 'btn ghost', type: 'button', text: 'Remove picture copies from this device',
      onclick: async () => { await clearImageCache(); toast('Picture copies removed from this device.'); refresh(); }
    })));
}

function backupSection() {
  const picker = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  picker.onchange = async () => {
    const f = picker.files[0];
    if (!f) return;
    try {
      const r = await importBackup(f);
      toast(`Backup restored: ${r.added} added, ${r.updated} updated.`);
    } catch (e) { toast(e.message, { type: 'error' }); }
  };
  return h('div', null,
    h('p', { class: 'hint', text: 'A backup file holds your sections and notes (text, tables, handwriting and flowcharts). Pictures stay in Google Drive and videos on YouTube.' }),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', type: 'button', html: icon('download', 16) + ' Save backup file', onclick: async () => { const r = await exportBackup(); toast(`Backup saved: ${r.notes} notes.`); } }),
      h('button', { class: 'btn', type: 'button', html: icon('upload', 16) + ' Restore from backup', onclick: () => picker.click() }),
      picker));
}

function appearanceSection() {
  const theme = h('select', { class: 'input' },
    h('option', { value: 'auto', text: 'Match device' }),
    h('option', { value: 'light', text: 'Light' }),
    h('option', { value: 'dark', text: 'Dark' }));
  theme.value = state.prefs.theme || 'auto';
  theme.onchange = () => { savePrefs({ theme: theme.value }); document.documentElement.dataset.theme = theme.value; };
  const width = h('select', { class: 'input' },
    h('option', { value: 'full', text: 'Full width of the page' }),
    h('option', { value: 'centered', text: 'Centred column (easier to read long text)' }));
  width.value = state.prefs.pageWidth || 'full';
  width.onchange = () => { savePrefs({ pageWidth: width.value }); document.documentElement.dataset.width = width.value; };
  const font = h('select', { class: 'input' }, h('option', { value: '', text: 'App default' }),
    ...FONTS.map(([k, name]) => h('option', { value: k, text: name })));
  font.value = state.prefs.noteFont || '';
  font.onchange = () => savePrefs({ noteFont: font.value });
  const size = h('select', { class: 'input' },
    ...[['10', '10'], ['11', '11'], ['', '12 (default)'], ['13', '13'], ['14', '14'], ['16', '16'], ['18', '18'], ['20', '20']]
      .map(([v, t]) => h('option', { value: v, text: t })));
  size.value = state.prefs.noteSize || '';
  size.onchange = () => savePrefs({ noteSize: size.value });
  const notif = h('div');
  const drawNotif = () => {
    notif.innerHTML = '';
    if (!('Notification' in window)) { notif.append(h('p', { class: 'hint', text: 'This browser cannot show reminder alerts. Use "Add to Google Calendar" on a reminder instead.' })); return; }
    const p = Notification.permission;
    notif.append(h('p', { class: 'hint', text: p === 'granted' ? 'Reminder alerts are on for this device (while the app is open).' : p === 'denied' ? 'Reminder alerts are blocked in this browser\'s settings for this site.' : 'Reminder alerts are off on this device.' }));
    if (p === 'default') notif.append(h('button', { class: 'btn sm', type: 'button', html: icon('bell', 16) + ' Allow reminder alerts', onclick: () => Notification.requestPermission().then(drawNotif) }));
  };
  drawNotif();
  return h('div', null,
    h('div', { class: 'field' }, h('label', { text: 'Theme' }), theme),
    h('div', { class: 'field' }, h('label', { text: 'Note width' }), width),
    h('div', { class: 'field' }, h('label', { text: 'Note font (this device)' }), font),
    h('div', { class: 'field' }, h('label', { text: 'Note text size (this device)' }), size,
      h('p', { class: 'hint', text: 'Sets the normal text size of every note on this device, for example bigger on a tablet. Sizes you choose for selected text in a note stay as they are.' })),
    h('div', { class: 'field' }, h('label', { text: 'Reminder alerts' }), notif));
}

function deviceSection() {
  return h('div', null,
    h('p', { class: 'hint', text: 'Removes all notes, settings and sign-ins from this device only. Anything already synced stays in Google Drive and comes back when you sign in again.' }),
    h('button', {
      class: 'btn danger', type: 'button', text: 'Remove everything from this device',
      onclick: async () => {
        const unsynced = [...state.notes.values()].filter(n => n.dirty && !n.deleted).length;
        const msg = unsynced
          ? `${unsynced} note${unsynced > 1 ? 's have' : ' has'} changes that are NOT in Google Drive yet and will be lost. Remove everything from this device?`
          : 'Remove all notes and sign-ins from this device?';
        if (!(await confirmBox({ title: 'Remove everything?', message: msg, okLabel: 'Remove', danger: true }))) return;
        for (const s of ['notes', 'sections', 'blobs', 'imgcache', 'kv']) await db.clear(s);
        Object.keys(localStorage).filter(k => k.startsWith('nb-')).forEach(k => localStorage.removeItem(k));
        location.reload();
      }
    }));
}

export async function openSettings(focus = '') {
  const body = h('div', { class: 'settings' });
  let syncBox, picBox;
  const refresh = async () => {
    const s = syncSection(refresh);
    syncBox.replaceWith(s); syncBox = s;
    const p = await picturesSection(refresh);
    picBox.replaceWith(p); picBox = p;
  };
  syncBox = syncSection(refresh);
  picBox = await picturesSection(refresh);
  body.append(
    section('sync', 'Google Drive sync', syncBox),
    section('ai', 'AI buttons', aiSection()),
    section('pictures', 'Pictures', picBox),
    section('backup', 'Backup', backupSection()),
    section('appearance', 'Appearance', appearanceSection()),
    section('device', 'This device', deviceSection()),
    h('p', { class: 'hint about', text: `My Notebook ${APP_VERSION} · device ${state.deviceId?.slice(-6) || ''}` })
  );
  let off = () => {};
  modal({
    title: 'Settings', body, wide: true, actions: [{ label: 'Done', primary: true, value: true }],
    onOpen: (dlg) => {
      if (focus) setTimeout(() => dlg.querySelector('#set-' + focus)?.scrollIntoView({ block: 'start' }), 50);
      off = on('accounts', () => { if (dlg.open) refresh(); });
    }
  }).then(() => off());
}
